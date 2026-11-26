import './components/bookmarks-bar';
import './components/omnibox';
import './components/ram-gauge';
import './components/tab-strip';
import './components/utility-drawer';

import type {
  AdblockStatsSnapshot,
  BookmarkEntry,
  DownloadItemSnapshot,
  RamTelemetrySnapshot,
  WindowStateSnapshot,
} from '../main/types';
import type { OvenBookmarksBar } from './components/bookmarks-bar';
import type { OvenOmnibox } from './components/omnibox';
import type { OvenRamGauge } from './components/ram-gauge';
import type { OvenTabStrip } from './components/tab-strip';
import type { OvenUtilityDrawer } from './components/utility-drawer';

class OvenBrowserChromeApp {
  private readonly shellEl = document.getElementById('oven-shell') as HTMLDivElement;
  private readonly topHeaderEl = document.getElementById('chrome-top') as HTMLElement;
  private readonly sidebarEl = document.getElementById('vertical-sidebar') as HTMLElement;
  private readonly topTabStrip = document.getElementById('top-tab-strip') as OvenTabStrip;
  private readonly sidebarTabStrip = document.getElementById('sidebar-tab-strip') as OvenTabStrip;
  private readonly omnibox = document.getElementById('main-omnibox') as OvenOmnibox;
  private readonly ramGauge = document.getElementById('live-ram-gauge') as OvenRamGauge;
  private readonly bookmarksBar = document.getElementById('bookmarks-bar') as OvenBookmarksBar;
  private readonly drawer = document.getElementById('utility-drawer-host') as OvenUtilityDrawer;
  private readonly actionListEl = document.getElementById('chrome-extension-actions') as HTMLElement;
  private readonly toastEl = document.getElementById('toast-banner') as HTMLDivElement;

  private readonly backBtn = document.getElementById('nav-back-btn') as HTMLButtonElement;
  private readonly fwdBtn = document.getElementById('nav-forward-btn') as HTMLButtonElement;
  private readonly reloadBtn = document.getElementById('nav-reload-btn') as HTMLButtonElement;
  private readonly sidebarToggleBtn = document.getElementById('sidebar-toggle-btn') as HTMLButtonElement;
  private readonly adblockBtn = document.getElementById('adblock-shield-btn') as HTMLButtonElement;
  private readonly adblockBadge = document.getElementById('adblock-badge') as HTMLSpanElement;
  private readonly downloadsBtn = document.getElementById('downloads-btn') as HTMLButtonElement;
  private readonly downloadsBadge = document.getElementById('downloads-badge') as HTMLSpanElement;

  private windowState: WindowStateSnapshot | null = null;
  private bookmarks: BookmarkEntry[] = [];
  private toastTimer: number | null = null;

  public async init(): Promise<void> {
    this.bindToolbarActions();
    this.bindKeyboardShortcuts();
    this.observeLayoutInsets();

    const [initialState, bookmarks, telemetry, adblock, downloads] = await Promise.all([
      window.oven.getInitialState(),
      window.oven.getBookmarks(),
      window.oven.getRamTelemetry(),
      window.oven.getAdblockStats(),
      window.oven.getDownloads(),
    ]);

    this.bookmarks = bookmarks;
    this.applyWindowState(initialState);
    this.applyRamTelemetry(telemetry);
    this.applyAdblockStats(adblock);
    this.applyDownloads(downloads);

    window.oven.onWindowState((state) => this.applyWindowState(state));
    window.oven.onRamTelemetry((ram) => this.applyRamTelemetry(ram));
    window.oven.onAdblockStats((stats) => this.applyAdblockStats(stats));
    window.oven.onDownloadsUpdated((items) => this.applyDownloads(items));
    window.oven.onFocusOmnibox(() => this.omnibox.focusAndSelect());

    this.syncInsetsToMain();
  }

  private applyWindowState(state: WindowStateSnapshot): void {
    this.windowState = state;
    this.shellEl.classList.toggle('is-incognito', state.incognito);
    this.shellEl.classList.toggle('sidebar-mode', state.settings.sidebarMode);
    this.sidebarToggleBtn.classList.toggle('is-active', state.settings.sidebarMode);

    this.topTabStrip.update(state.tabs, state.activeTabId);
    this.sidebarTabStrip.update(state.tabs, state.activeTabId);

    const activeTab = state.tabs.find((t) => t.id === state.activeTabId) ?? null;

    this.backBtn.disabled = !activeTab?.canGoBack;
    this.fwdBtn.disabled = !activeTab?.canGoForward;
    this.reloadBtn.title = activeTab?.isLoading ? 'Stop loading' : 'Reload (Ctrl+R)';

    // Point `<browser-action-list>` to the active tab's WebContents ID
    if (this.actionListEl) {
      if (state.incognito) {
        this.actionListEl.style.display = 'none';
      } else {
        this.actionListEl.style.display = 'inline-flex';
        if (activeTab?.webContentsId) {
          this.actionListEl.setAttribute('tab', String(activeTab.webContentsId));
        }
      }
    }

    this.omnibox.updateState(activeTab, state.settings.searchEngine, this.bookmarks);
    this.bookmarksBar.update(this.bookmarks, state.settings.bookmarksBarVisible);
    this.drawer.updateData({ settings: state.settings });

    // Show per-tab blocked ad count on shield badge
    const tabBlocked = activeTab?.blockedAdsCount ?? 0;
    if (tabBlocked > 0) {
      this.adblockBadge.style.display = 'inline-flex';
      this.adblockBadge.textContent = tabBlocked > 99 ? '99+' : String(tabBlocked);
    } else {
      this.adblockBadge.style.display = 'none';
    }

    this.syncInsetsToMain();
  }

  private applyRamTelemetry(telemetry: RamTelemetrySnapshot): void {
    this.ramGauge.update(telemetry);
    this.drawer.updateData({ telemetry });
  }

  private applyAdblockStats(stats: AdblockStatsSnapshot): void {
    this.adblockBtn.classList.toggle('is-active', stats.enabled);
    this.adblockBtn.title = stats.enabled
      ? `Network Ad & Tracker Shield Active — ${stats.totalBlocked} blocked total`
      : 'Network Ad & Tracker Shield Paused';
    this.drawer.updateData({ adblock: stats });
  }

  private applyDownloads(items: DownloadItemSnapshot[]): void {
    const activeCount = items.filter((d) => d.state === 'progressing').length;
    if (activeCount > 0) {
      this.downloadsBadge.style.display = 'inline-flex';
      this.downloadsBadge.textContent = String(activeCount);
    } else {
      this.downloadsBadge.style.display = 'none';
    }
    this.drawer.updateData({ downloads: items });
  }

  private bindToolbarActions(): void {
    document.getElementById('win-min-btn')?.addEventListener('click', () => {
      void window.oven.windowControl('minimize');
    });
    document.getElementById('win-max-btn')?.addEventListener('click', () => {
      void window.oven.windowControl('maximize');
    });
    document.getElementById('win-close-btn')?.addEventListener('click', () => {
      void window.oven.windowControl('close');
    });

    this.sidebarToggleBtn.addEventListener('click', () => {
      const next = !(this.windowState?.settings.sidebarMode ?? false);
      void window.oven.updateSettings({ sidebarMode: next });
    });

    this.backBtn.addEventListener('click', () => void window.oven.goBack());
    this.fwdBtn.addEventListener('click', () => void window.oven.goForward());
    this.reloadBtn.addEventListener('click', () => {
      const activeTab = this.windowState?.tabs.find((t) => t.id === this.windowState?.activeTabId);
      if (activeTab?.isLoading) void window.oven.stopLoading();
      else void window.oven.reload();
    });

    this.adblockBtn.addEventListener('click', () => {
      this.drawer.togglePanel('ram');
      this.syncInsetsToMain();
    });

    document.getElementById('extensions-page-btn')?.addEventListener('click', () => {
      void window.oven.createTab('oven://extensions', true);
    });

    this.downloadsBtn.addEventListener('click', () => {
      this.drawer.togglePanel('downloads');
      this.syncInsetsToMain();
    });

    document.getElementById('incognito-win-btn')?.addEventListener('click', () => {
      void window.oven.openNewWindow(true);
    });

    document.addEventListener('oven-open-drawer', ((ev: CustomEvent<{ panel: 'ram' | 'downloads' }>) => {
      this.drawer.togglePanel(ev.detail.panel);
      this.syncInsetsToMain();
    }) as EventListener);

    document.addEventListener('oven-drawer-resized', () => {
      this.syncInsetsToMain();
    });

    document.addEventListener('oven-cool-all', () => {
      void this.handleCoolDownAll();
    });

    document.addEventListener('oven-toggle-bookmark', ((
      ev: CustomEvent<{ title: string; url: string; favicon?: string }>
    ) => {
      void window.oven.toggleBookmark(ev.detail).then(({ added, bookmarks }) => {
        this.bookmarks = bookmarks;
        if (this.windowState) {
          this.applyWindowState(this.windowState);
        }
        this.showToast(added ? 'Saved to Bookmarks Bar' : 'Removed from Bookmarks');
      });
    }) as EventListener);

    document.addEventListener('oven-remove-bookmark', ((ev: CustomEvent<{ id: string }>) => {
      void window.oven.removeBookmark(ev.detail.id).then((bookmarks) => {
        this.bookmarks = bookmarks;
        if (this.windowState) {
          this.applyWindowState(this.windowState);
        }
      });
    }) as EventListener);
  }

  private async handleCoolDownAll(): Promise<void> {
    const res = await window.oven.coolDownAllBackground();
    const guardNotes: string[] = [];
    if (res.skippedPinned > 0) guardNotes.push(`${res.skippedPinned} pinned`);
    if (res.skippedAudible > 0) guardNotes.push(`${res.skippedAudible} playing audio`);
    if (res.skippedDirtyForm > 0) guardNotes.push(`${res.skippedDirtyForm} with unsaved form`);

    const suffix = guardNotes.length > 0 ? ` (kept ${guardNotes.join(', ')})` : '';
    if (res.cooledCount > 0) {
      this.showToast(`Cooled ${res.cooledCount} background tab${res.cooledCount > 1 ? 's' : ''} · ~${res.freedMemoryMB} MB freed${suffix}`);
    } else {
      this.showToast(`All eligible background tabs are already cool${suffix}`);
    }
  }

  private bindKeyboardShortcuts(): void {
    window.addEventListener('keydown', (ev) => {
      const mod = navigator.platform.includes('Mac') ? ev.metaKey : ev.ctrlKey;
      if (!mod) return;

      const key = ev.key.toLowerCase();
      if (key === 't' && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        void window.oven.createTab('oven://newtab', true);
      } else if (key === 't' && ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        void window.oven.reopenClosedTab();
      } else if (key === 'w' && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        if (this.windowState?.activeTabId) {
          void window.oven.closeTab(this.windowState.activeTabId);
        }
      } else if (key === 'l' && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        this.omnibox.focusAndSelect();
      } else if (key === 'n' && ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        void window.oven.openNewWindow(true);
      } else if (key === 'b' && ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        const next = !(this.windowState?.settings.bookmarksBarVisible ?? true);
        void window.oven.updateSettings({ bookmarksBarVisible: next });
      }
    });
  }

  private observeLayoutInsets(): void {
    const ro = new ResizeObserver(() => {
      this.syncInsetsToMain();
    });
    ro.observe(this.topHeaderEl);
    ro.observe(this.sidebarEl);
    ro.observe(this.drawer);
  }

  private syncInsetsToMain(): void {
    const top = Math.round(this.topHeaderEl.getBoundingClientRect().height);
    const left =
      this.windowState?.settings.sidebarMode
        ? Math.round(this.sidebarEl.getBoundingClientRect().width)
        : 0;
    const right = this.drawer.isDrawerOpen()
      ? Math.round(this.drawer.getBoundingClientRect().width)
      : 0;

    void window.oven.setLayoutInsets({
      top,
      left,
      right,
      bottom: 0,
    });
  }

  private showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('is-visible');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('is-visible');
    }, 2800);
  }
}

const chromeApp = new OvenBrowserChromeApp();
void chromeApp.init();
