import {
  BrowserWindow,
  session,
  type BaseWindow,
  type WebContents,
} from 'electron';
import crypto from 'node:crypto';
import path from 'node:path';
import type { OvenAdblocker } from './adblocker';
import type { OvenDownloadManager } from './download-manager';
import type { OvenExtensionHost } from './extension-host';
import { registerOvenProtocolForSession } from './protocol';
import type { LiveTabRef, OvenRamMonitor } from './ram-monitor';
import type { OvenStorage } from './storage';
import { OvenWindowTabController } from './tab-controller';

export class OvenWindowManager {
  private readonly controllers = new Map<number, OvenWindowTabController>();
  private ramMonitor: OvenRamMonitor | null = null;

  constructor(
    private readonly paths: {
      distRendererDir: string;
      chromePreloadPath: string;
      tabPreloadPath: string;
    },
    private readonly deps: {
      storage: OvenStorage;
      extensions: OvenExtensionHost;
      adblocker: OvenAdblocker;
      downloads: OvenDownloadManager;
    }
  ) {}

  public attachRamMonitor(monitor: OvenRamMonitor): void {
    this.ramMonitor = monitor;
  }

  public createBrowserWindow(opts?: {
    incognito?: boolean;
    initialUrl?: string;
  }): OvenWindowTabController {
    const incognito = Boolean(opts?.incognito);
    const partition = incognito
      ? `temp:oven-incognito-${crypto.randomUUID().slice(0, 8)}`
      : 'default';

    // Non-persistent in-memory session for Temp / Incognito windows!
    const tabSession = incognito
      ? session.fromPartition(partition, { cache: false })
      : session.defaultSession;

    registerOvenProtocolForSession(tabSession, this.paths.distRendererDir);
    this.deps.adblocker.attachToSession(tabSession);
    this.deps.downloads.attachToSession(tabSession);

    const browserWindow = new BrowserWindow({
      width: 1340,
      height: 860,
      minWidth: 820,
      minHeight: 540,
      frame: false,
      titleBarStyle: 'hidden',
      backgroundColor: '#0d0e11',
      title: incognito ? 'Oven Browser — Temp Session' : 'Oven Browser',
      show: false,
      webPreferences: {
        // Chrome UI uses defaultSession so <browser-action-list> crx:// icons resolve cleanly
        session: session.defaultSession,
        preload: this.paths.chromePreloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });

    const controller = new OvenWindowTabController(
      {
        browserWindow,
        incognito,
        partition,
        tabSession,
        tabPreloadPath: this.paths.tabPreloadPath,
      },
      {
        storage: this.deps.storage,
        extensions: this.deps.extensions,
        adblocker: this.deps.adblocker,
        getRamMonitor: () => this.ramMonitor,
        onOpenNewWindow: (incog, url) => {
          this.createBrowserWindow({ incognito: incog, initialUrl: url });
        },
        onStateChanged: () => {
          this.ramMonitor?.broadcastNow();
        },
      }
    );

    this.controllers.set(browserWindow.id, controller);

    const chromeHtmlPath = path.join(this.paths.distRendererDir, 'index.html');
    void browserWindow.loadFile(chromeHtmlPath, {
      query: {
        windowId: String(browserWindow.id),
        incognito: incognito ? '1' : '0',
      },
    });

    browserWindow.once('ready-to-show', () => {
      browserWindow.show();
      controller.updateActiveViewBounds();
      controller.emitWindowState();
    });

    browserWindow.on('closed', () => {
      controller.disposeAll();
      this.controllers.delete(browserWindow.id);
      if (incognito) {
        void tabSession.clearStorageData().catch(() => {});
      }
    });

    controller.createTab(opts?.initialUrl ?? 'oven://newtab', true);
    return controller;
  }

  public getControllerByWindowId(windowId: number): OvenWindowTabController | undefined {
    return this.controllers.get(windowId);
  }

  public getControllerForChromeSender(sender: WebContents): OvenWindowTabController | undefined {
    const win = BrowserWindow.fromWebContents(sender);
    if (win && this.controllers.has(win.id)) {
      return this.controllers.get(win.id);
    }
    // Also check if sender is a tab WebContents inside one of our controllers
    for (const ctrl of this.controllers.values()) {
      if (ctrl.findTabByWebContents(sender)) {
        return ctrl;
      }
    }
    return this.getPrimaryController();
  }

  public getControllerByBaseWindow(win: BaseWindow): OvenWindowTabController | undefined {
    return this.controllers.get(win.id) ?? this.getPrimaryController();
  }

  public getPrimaryController(): OvenWindowTabController | undefined {
    const focused = BrowserWindow.getFocusedWindow();
    if (focused && this.controllers.has(focused.id)) {
      return this.controllers.get(focused.id);
    }
    return this.controllers.values().next().value;
  }

  public getAllControllers(): OvenWindowTabController[] {
    return Array.from(this.controllers.values());
  }

  public getChromeUiPids(): Set<number> {
    const pids = new Set<number>();
    for (const ctrl of this.controllers.values()) {
      if (!ctrl.browserWindow.isDestroyed() && !ctrl.browserWindow.webContents.isDestroyed()) {
        try {
          const pid = ctrl.browserWindow.webContents.getOSProcessId();
          if (pid > 0) pids.add(pid);
        } catch {
          // Ignore
        }
      }
    }
    return pids;
  }

  public getAllLiveTabRefs(): LiveTabRef[] {
    const refs: LiveTabRef[] = [];
    for (const ctrl of this.controllers.values()) {
      refs.push(...ctrl.getLiveTabRefs());
    }
    return refs;
  }

  public broadcastToAllChromeWindows(channel: string, payload: unknown): void {
    for (const ctrl of this.controllers.values()) {
      if (!ctrl.browserWindow.isDestroyed() && !ctrl.browserWindow.webContents.isDestroyed()) {
        ctrl.browserWindow.webContents.send(channel, payload);
      }
    }
  }
}
