import { app } from 'electron';
import fs from 'node:fs';
import { V8_MAX_OLD_SPACE_MB } from './flags';
import type {
  ProcessMetricSummary,
  RamTelemetrySnapshot,
  TabMemorySummary,
} from './types';

export interface LiveTabRef {
  tabId: string;
  title: string;
  url: string;
  osPid: number | null;
  discarded: boolean;
  pinned: boolean;
  audible: boolean;
  hasUnsavedInput: boolean;
  freedMemoryMB: number;
}

const DEFAULT_ESTIMATED_TAB_SAVE_MB = 48;

function roundMB(kib: number): number {
  return Math.round((kib / 1024) * 10) / 10;
}

/**
 * Resolves the true private resident memory footprint (in KiB) for a Chromium process
 * reported by `app.getAppMetrics()`.
 *
 * - On Windows: uses `metric.memory.privateBytes`.
 * - On Linux: reads `RssAnon` from `/proc/<pid>/status` so shared read-only `electron`
 *   executable pages (`RssFile`) are not multiplied across every child process
 *   (matching Chromium's own Browser Task Manager "Memory footprint" metric).
 * - Fallback: `metric.memory.workingSetSize`.
 */
function readPrivateFootprintKiB(metric: Electron.ProcessMetric): number {
  if (typeof metric.memory.privateBytes === 'number' && metric.memory.privateBytes > 0) {
    return metric.memory.privateBytes;
  }

  if (process.platform === 'linux' && metric.pid > 0) {
    try {
      const status = fs.readFileSync(`/proc/${metric.pid}/status`, 'utf-8');
      const anonMatch = status.match(/^RssAnon:\s+(\d+)\s+kB/m);
      if (anonMatch) {
        const rssAnonKiB = Number(anonMatch[1]);
        if (rssAnonKiB > 0) {
          return rssAnonKiB;
        }
      }
    } catch {
      // Process may have exited between getAppMetrics() and /proc read
    }
  }

  return metric.memory.workingSetSize;
}

/**
 * Real-time memory telemetry engine backed by `app.getAppMetrics()`.
 *
 * Accurately reconciles shared renderer PIDs created by `--process-per-site`
 * so shared same-origin tabs are never double-counted in total RAM while still
 * reporting per-tab proportional and raw renderer process usage.
 */
export class OvenRamMonitor {
  private timer: NodeJS.Timeout | null = null;
  private readonly listeners = new Set<(snapshot: RamTelemetrySnapshot) => void>();

  constructor(
    private readonly getChromeUiPids: () => Set<number>,
    private readonly getAllTabRefs: () => LiveTabRef[]
  ) {}

  public start(intervalMs = 2000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      const snapshot = this.sample();
      for (const listener of this.listeners) {
        listener(snapshot);
      }
    }, intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public onSnapshot(cb: (snapshot: RamTelemetrySnapshot) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  public broadcastNow(): RamTelemetrySnapshot {
    const snapshot = this.sample();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
    return snapshot;
  }

  public getProcessMemoryMB(osPid: number | null): number {
    if (!osPid) return 0;
    const metric = app.getAppMetrics().find((m) => m.pid === osPid);
    return metric ? roundMB(readPrivateFootprintKiB(metric)) : 0;
  }

  public sample(): RamTelemetrySnapshot {
    const rawMetrics = app.getAppMetrics();
    const chromeUiPids = this.getChromeUiPids();
    const tabRefs = this.getAllTabRefs();

    const pidToKiB = new Map<number, number>();
    for (const m of rawMetrics) {
      pidToKiB.set(m.pid, readPrivateFootprintKiB(m));
    }

    // Count how many live tabs share each OS renderer PID (`--process-per-site`)
    const pidTabCount = new Map<number, number>();
    for (const tab of tabRefs) {
      if (!tab.discarded && tab.osPid) {
        pidTabCount.set(tab.osPid, (pidTabCount.get(tab.osPid) ?? 0) + 1);
      }
    }

    let totalKiB = 0;
    let mainProcessKiB = 0;
    let chromeUiKiB = 0;
    let gpuAndUtilityKiB = 0;
    let tabsTotalKiB = 0;

    const processes: ProcessMetricSummary[] = [];

    for (const m of rawMetrics) {
      const footprintKiB = pidToKiB.get(m.pid) ?? m.memory.workingSetSize;
      totalKiB += footprintKiB;

      if (m.type === 'Browser') {
        mainProcessKiB += footprintKiB;
      } else if (chromeUiPids.has(m.pid)) {
        chromeUiKiB += footprintKiB;
      } else if (pidTabCount.has(m.pid)) {
        tabsTotalKiB += footprintKiB;
      } else {
        gpuAndUtilityKiB += footprintKiB;
      }

      processes.push({
        pid: m.pid,
        type: chromeUiPids.has(m.pid) ? 'Chrome UI' : m.type,
        name: m.name || m.serviceName || m.type,
        memoryMB: roundMB(footprintKiB),
        peakMemoryMB: roundMB(m.memory.peakWorkingSetSize),
        cpuPercent: Math.round(m.cpu.percentCPUUsage * 10) / 10,
      });
    }

    const tabs: TabMemorySummary[] = tabRefs.map((tab) => {
      if (tab.discarded || !tab.osPid) {
        return {
          tabId: tab.tabId,
          title: tab.title,
          url: tab.url,
          osPid: null,
          rawProcessMB: 0,
          proportionalMB: 0,
          sharedTabsCount: 0,
          discarded: tab.discarded,
          pinned: tab.pinned,
          audible: tab.audible,
          hasUnsavedInput: tab.hasUnsavedInput,
          freedMemoryMB: tab.freedMemoryMB,
        };
      }

      const rawMB = roundMB(pidToKiB.get(tab.osPid) ?? 0);
      const sharedCount = pidTabCount.get(tab.osPid) ?? 1;
      const proportionalMB = Math.round((rawMB / sharedCount) * 10) / 10;

      return {
        tabId: tab.tabId,
        title: tab.title,
        url: tab.url,
        osPid: tab.osPid,
        rawProcessMB: rawMB,
        proportionalMB,
        sharedTabsCount: sharedCount,
        discarded: false,
        pinned: tab.pinned,
        audible: tab.audible,
        hasUnsavedInput: tab.hasUnsavedInput,
        freedMemoryMB: 0,
      };
    });

    const liveTabCount = tabRefs.filter((t) => !t.discarded).length;
    const cooledTabs = tabRefs.filter((t) => t.discarded);
    const estimatedSavedMB =
      Math.round(
        cooledTabs.reduce(
          (acc, t) => acc + (t.freedMemoryMB > 0 ? t.freedMemoryMB : DEFAULT_ESTIMATED_TAB_SAVE_MB),
          0
        ) * 10
      ) / 10;

    return {
      timestamp: Date.now(),
      totalMB: roundMB(totalKiB),
      chromeUiMB: roundMB(chromeUiKiB),
      mainProcessMB: roundMB(mainProcessKiB),
      gpuAndUtilityMB: roundMB(gpuAndUtilityKiB),
      tabsTotalMB: roundMB(tabsTotalKiB),
      activeProcessCount: rawMetrics.length,
      uniqueTabProcessCount: pidTabCount.size,
      liveTabCount,
      cooledTabCount: cooledTabs.length,
      estimatedSavedMB,
      v8MaxOldSpaceMB: V8_MAX_OLD_SPACE_MB,
      processPerSiteEnabled: true,
      processes: processes.sort((a, b) => b.memoryMB - a.memoryMB),
      tabs,
    };
  }
}
