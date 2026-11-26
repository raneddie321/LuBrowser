import type {
  AdblockStatsSnapshot,
  BrowserSettings,
  DownloadItemSnapshot,
  RamTelemetrySnapshot,
} from '../../main/types';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export class OvenUtilityDrawer extends HTMLElement {
  private isOpen = false;
  private activePanel: 'ram' | 'downloads' = 'ram';
  private telemetry: RamTelemetrySnapshot | null = null;
  private downloads: DownloadItemSnapshot[] = [];
  private settings: BrowserSettings | null = null;
  private adblock: AdblockStatsSnapshot | null = null;

  public connectedCallback(): void {
    this.render();
  }

  public isDrawerOpen(): boolean {
    return this.isOpen;
  }

  public togglePanel(panel: 'ram' | 'downloads'): void {
    if (this.isOpen && this.activePanel === panel) {
      this.isOpen = false;
    } else {
      this.isOpen = true;
      this.activePanel = panel;
    }
    this.render();
    this.dispatchEvent(new CustomEvent('oven-drawer-resized', { bubbles: true }));
  }

  public close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.render();
    this.dispatchEvent(new CustomEvent('oven-drawer-resized', { bubbles: true }));
  }

  public updateData(data: {
    telemetry?: RamTelemetrySnapshot;
    downloads?: DownloadItemSnapshot[];
    settings?: BrowserSettings;
    adblock?: AdblockStatsSnapshot;
  }): void {
    if (data.telemetry) this.telemetry = data.telemetry;
    if (data.downloads) this.downloads = data.downloads;
    if (data.settings) this.settings = data.settings;
    if (data.adblock) this.adblock = data.adblock;
    if (this.isOpen) {
      this.render();
    }
  }

  private render(): void {
    if (!this.isOpen) {
      this.innerHTML = `<aside class="utility-drawer" id="utility-drawer"></aside>`;
      return;
    }

    const bodyContent =
      this.activePanel === 'ram' ? this.renderRamPanel() : this.renderDownloadsPanel();

    this.innerHTML = `
      <aside class="utility-drawer is-open" id="utility-drawer">
        <div class="drawer-header">
          <div class="drawer-tabs">
            <button class="drawer-tab-btn ${this.activePanel === 'ram' ? 'is-active' : ''}" data-panel="ram">
              Cooling &amp; RAM
            </button>
            <button class="drawer-tab-btn ${this.activePanel === 'downloads' ? 'is-active' : ''}" data-panel="downloads">
              Downloads (${this.downloads.length})
            </button>
          </div>
          <button class="icon-btn" id="drawer-close-btn" title="Close Drawer">✕</button>
        </div>
        <div class="drawer-body">
          ${bodyContent}
        </div>
      </aside>
    `;

    this.bindEvents();
  }

  private renderRamPanel(): string {
    const t = this.telemetry;
    const idleMin = this.settings?.idleCoolDownMinutes ?? 5;
    const adblockEnabled = this.adblock?.enabled ?? true;
    const totalBlocked = this.adblock?.totalBlocked ?? 0;

    const tabsHtml = (t?.tabs ?? [])
      .map((tab) => {
        const statusTags: string[] = [];
        if (tab.discarded) {
          statusTags.push(`Cooled · ${tab.freedMemoryMB} MB saved`);
        } else {
          if (tab.osPid) statusTags.push(`PID ${tab.osPid}`);
          if (tab.sharedTabsCount > 1) {
            statusTags.push(`<span class="shared-pid-tag">Shared ×${tab.sharedTabsCount}</span>`);
          }
          if (tab.pinned) statusTags.push('Pinned');
          if (tab.audible) statusTags.push('Audio');
          if (tab.hasUnsavedInput) statusTags.push('Dirty Form');
        }

        const rightLabel = tab.discarded
          ? `<span class="tabular" style="color: var(--cool-frost); font-size: 11px; font-weight: 600;">0 MB</span>`
          : `<span class="tabular" style="font-size: 11.5px; font-weight: 600;">${tab.proportionalMB} MB</span>`;

        return `
          <div class="tab-mem-row">
            <div class="tab-mem-info">
              <div class="tab-mem-title">${escapeHtml(tab.title || tab.url)}</div>
              <div class="tab-mem-sub">${statusTags.join(' · ')}</div>
            </div>
            ${rightLabel}
          </div>
        `;
      })
      .join('');

    return `
      <div class="panel-card">
        <div class="metric-grid" style="margin-bottom: 10px;">
          <div class="metric-tile">
            <div class="metric-label">Total Browser RAM</div>
            <div class="metric-value amber tabular">${t ? Math.round(t.totalMB) : '--'} MB</div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">Saved by Cool Down</div>
            <div class="metric-value frost tabular">${t ? Math.round(t.estimatedSavedMB) : 0} MB</div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">Chrome UI Shell</div>
            <div class="metric-value tabular">${t ? t.chromeUiMB : '--'} MB</div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">Tab Processes</div>
            <div class="metric-value tabular">${t ? t.uniqueTabProcessCount : 0} PIDs / ${t ? t.liveTabCount : 0} Live</div>
          </div>
        </div>

        <button class="primary-action-btn" id="drawer-cool-all-btn">
          ❄ Cool Down All Background Tabs
        </button>
      </div>

      <div class="panel-card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 8px;">
          <span style="font-size:11.5px; font-weight:600;">Auto Cool-Down Idle Timer</span>
          <select id="idle-timer-select" class="engine-select">
            <option value="1" ${idleMin === 1 ? 'selected' : ''}>1 minute</option>
            <option value="5" ${idleMin === 5 ? 'selected' : ''}>5 minutes</option>
            <option value="15" ${idleMin === 15 ? 'selected' : ''}>15 minutes</option>
            <option value="30" ${idleMin === 30 ? 'selected' : ''}>30 minutes</option>
          </select>
        </div>
        <div style="font-size:10.5px; color:var(--text-muted);">
          Flags active: <code class="tabular">--process-per-site</code> · <code class="tabular">V8 &le; ${
            t?.v8MaxOldSpaceMB ?? 512
          }MB</code>. Never discards pinned, audio, or active form tabs.
        </div>
      </div>

      <div class="panel-card">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <div>
            <div style="font-size:11.5px; font-weight:600;">Network Ad &amp; Tracker Shield</div>
            <div style="font-size:10.5px; color:var(--text-muted);">
              <span class="tabular" style="color:var(--accent-amber-bright); font-weight:600;">${totalBlocked}</span> heavy requests blocked pre-renderer
            </div>
          </div>
          <button class="drawer-tab-btn ${adblockEnabled ? 'is-active' : ''}" id="drawer-adblock-toggle">
            ${adblockEnabled ? 'Active' : 'Paused'}
          </button>
        </div>
      </div>

      <div>
        <div style="font-size: 11px; font-weight: 600; color: var(--text-secondary); margin-bottom: 6px;">
          Per-Tab Memory Allocation
        </div>
        <div class="tab-mem-list">
          ${tabsHtml || '<div style="color:var(--text-muted); font-size:11.5px;">No open tabs</div>'}
        </div>
      </div>
    `;
  }

  private renderDownloadsPanel(): string {
    if (this.downloads.length === 0) {
      return `
        <div class="panel-card" style="text-align:center; padding: 24px 12px; color: var(--text-muted);">
          No downloads in this session yet.
        </div>
      `;
    }

    const rows = this.downloads
      .map((dl) => {
        const pct =
          dl.totalBytes > 0 ? Math.min(100, Math.round((dl.receivedBytes / dl.totalBytes) * 100)) : 0;
        return `
          <div class="panel-card" style="padding: 9px 10px;">
            <div style="display:flex; justify-content:space-between; gap:8px; margin-bottom:4px;">
              <strong style="font-size:11.5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(
                dl.filename
              )}</strong>
              <span class="tabular" style="font-size:10.5px; color:var(--text-secondary);">${dl.state}</span>
            </div>
            <div style="font-size:10.5px; color:var(--text-muted); margin-bottom:6px;" class="tabular">
              ${formatBytes(dl.receivedBytes)} / ${dl.totalBytes > 0 ? formatBytes(dl.totalBytes) : 'Unknown'} (${pct}%)
            </div>
            <div style="display:flex; gap:6px;">
              ${
                dl.state === 'progressing'
                  ? `<button class="drawer-tab-btn" data-dl-action="${
                      dl.paused ? 'resume' : 'pause'
                    }" data-dl-id="${escapeHtml(dl.id)}">${dl.paused ? 'Resume' : 'Pause'}</button>
                     <button class="drawer-tab-btn" data-dl-action="cancel" data-dl-id="${escapeHtml(dl.id)}">Cancel</button>`
                  : `<button class="drawer-tab-btn" data-dl-action="show" data-dl-id="${escapeHtml(
                      dl.id
                    )}">Show in Folder</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <div style="display:flex; justify-content:flex-end;">
        <button class="drawer-tab-btn" data-dl-action="clear-completed" data-dl-id="all">Clear Completed</button>
      </div>
      ${rows}
    `;
  }

  private bindEvents(): void {
    this.querySelector('#drawer-close-btn')?.addEventListener('click', () => this.close());

    this.querySelectorAll<HTMLButtonElement>('[data-panel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activePanel = (btn.dataset.panel as 'ram' | 'downloads') ?? 'ram';
        this.render();
      });
    });

    this.querySelector('#drawer-cool-all-btn')?.addEventListener('click', () => {
      this.dispatchEvent(new CustomEvent('oven-cool-all', { bubbles: true }));
    });

    const idleSelect = this.querySelector('#idle-timer-select') as HTMLSelectElement | null;
    idleSelect?.addEventListener('change', () => {
      const minutes = Number(idleSelect.value);
      if (minutes > 0) {
        void window.oven.updateSettings({ idleCoolDownMinutes: minutes });
      }
    });

    this.querySelector('#drawer-adblock-toggle')?.addEventListener('click', () => {
      const next = !(this.adblock?.enabled ?? true);
      void window.oven.toggleAdblock(next);
    });

    this.querySelectorAll<HTMLButtonElement>('[data-dl-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.dlAction as 'pause' | 'resume' | 'cancel' | 'show' | 'clear-completed';
        const id = btn.dataset.dlId ?? '';
        void window.oven.controlDownload(id, action);
      });
    });
  }
}

if (!customElements.get('oven-utility-drawer')) {
  customElements.define('oven-utility-drawer', OvenUtilityDrawer);
}
