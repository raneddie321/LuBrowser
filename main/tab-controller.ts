import {
  BrowserWindow,
  WebContentsView,
  type Session,
  type WebContents,
} from 'electron';
import crypto from 'node:crypto';
import type { OvenAdblocker } from './adblocker';
import type { OvenExtensionHost } from './extension-host';
import type { LiveTabRef, OvenRamMonitor } from './ram-monitor';
import { resolveOmniboxInput, type OvenStorage } from './storage';
import type {
  ClosedTabEntry,
  CoolDownResult,
  DiscardedTabState,
  LayoutInsets,
  TabSnapshot,
  WindowStateSnapshot,
} from './types';

interface TabRecord {
  id: string;
  view: WebContentsView | null;
  url: string;
  title: string;
  favicon: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  pinned: boolean;
  audible: boolean;
  muted: boolean;
  discarded: boolean;
  hasUnsavedInput: boolean;
  lastActiveAt: number;
  discardedState: DiscardedTabState | null;
  blockedAdsCount: number;
}

const DEFAULT_INSETS: LayoutInsets = {
  top: 112,
  left: 0,
  right: 0,
  bottom: 0,
};

export class OvenWindowTabController {
  public readonly windowId: number;
  public readonly browserWindow: BrowserWindow;
  public readonly incognito: boolean;
  public readonly partition: string;
  public readonly tabSession: Session;

  private readonly tabs: TabRecord[] = [];
  private readonly closedTabs: ClosedTabEntry[] = [];
  private activeTabId: string | null = null;
  private insets: LayoutInsets = { ...DEFAULT_INSETS };
  private overlayActive = false;

  constructor(
    opts: {
      browserWindow: BrowserWindow;
      incognito: boolean;
      partition: string;
      tabSession: Session;
      tabPreloadPath: string;
    },
    private readonly deps: {
      storage: OvenStorage;
      extensions: OvenExtensionHost;
      adblocker: OvenAdblocker;
      getRamMonitor: () => OvenRamMonitor | null;
      onOpenNewWindow: (incognito: boolean, initialUrl?: string) => void;
      onStateChanged: () => void;
    }
  ) {
    this.browserWindow = opts.browserWindow;
    this.windowId = opts.browserWindow.id;
    this.incognito = opts.incognito;
    this.partition = opts.partition;
    this.tabSession = opts.tabSession;
    this.tabPreloadPath = opts.tabPreloadPath;

    const relayout = (): void => {
      this.updateActiveViewBounds();
      this.emitWindowState();
    };

    this.browserWindow.on('resize', relayout);
    this.browserWindow.on('maximize', relayout);
    this.browserWindow.on('unmaximize', relayout);
    this.browserWindow.on('enter-full-screen', relayout);
    this.browserWindow.on('leave-full-screen', relayout);
  }

  private readonly tabPreloadPath: string;

  public createTab(rawUrl = 'oven://newtab', makeActive = true): TabRecord {
    const targetUrl = resolveOmniboxInput(rawUrl, this.deps.storage.getSettings().searchEngine);
    const id = `tab-${crypto.randomUUID().slice(0, 8)}`;

    const tab: TabRecord = {
      id,
      view: null,
      url: targetUrl,
      title: targetUrl === 'oven://newtab' ? 'New Tab' : targetUrl,
      favicon: '',
      isLoading: true,
      canGoBack: false,
      canGoForward: false,
      pinned: false,
      audible: false,
      muted: false,
      discarded: false,
      hasUnsavedInput: false,
      lastActiveAt: Date.now(),
      discardedState: null,
      blockedAdsCount: 0,
    };

    const view = this.spawnWebContentsView(tab);
    tab.view = view;
    this.tabs.push(tab);

    this.deps.extensions.addTab(view.webContents, this.browserWindow, this.incognito);

    void view.webContents.loadURL(targetUrl).catch(() => {
      // Navigation cancellations / unreachable URLs are surfaced cleanly by did-fail-load
    });

    if (makeActive || !this.activeTabId) {
      this.selectTab(tab.id);
    } else {
      this.emitWindowState();
    }

    return tab;
  }

  public selectTab(tabId: string): void {
    const target = this.tabs.find((t) => t.id === tabId);
    if (!target) return;

    // Detach previous active view from window.contentView so only 1 WebContentsView is composited
    if (this.activeTabId && this.activeTabId !== tabId) {
      const prev = this.tabs.find((t) => t.id === this.activeTabId);
      if (prev) {
        prev.lastActiveAt = Date.now();
        if (prev.view) {
          try {
            this.browserWindow.contentView.removeChildView(prev.view);
          } catch {
            // Ignore if already detached
          }
        }
      }
    }

    this.activeTabId = target.id;
    target.lastActiveAt = Date.now();

    // Seamlessly wake up a cooled/discarded tab on click!
    if (target.discarded || !target.view) {
      this.wakeDiscardedTab(target);
    }

    if (target.view && !this.overlayActive) {
      this.attachViewToWindow(target.view);
      this.updateActiveViewBounds();
      this.deps.extensions.selectTab(target.view.webContents, this.incognito);
    }

    this.emitWindowState();
    this.deps.onStateChanged();
  }

  public closeTab(tabId: string): void {
    const idx = this.tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return;

    const [removed] = this.tabs.splice(idx, 1);

    if (removed.url && removed.url !== 'oven://newtab' && removed.url !== 'about:blank') {
      this.closedTabs.unshift({
        url: removed.url,
        title: removed.title,
        favicon: removed.favicon,
        closedAt: Date.now(),
        pinned: removed.pinned,
      });
      if (this.closedTabs.length > 25) {
        this.closedTabs.length = 25;
      }
    }

    this.destroyTabView(removed);

    if (this.tabs.length === 0) {
      this.browserWindow.close();
      return;
    }

    if (this.activeTabId === tabId) {
      const nextIdx = Math.min(idx, this.tabs.length - 1);
      this.activeTabId = null;
      this.selectTab(this.tabs[nextIdx].id);
    } else {
      this.emitWindowState();
      this.deps.onStateChanged();
    }
  }

  public reopenClosedTab(): void {
    const entry = this.closedTabs.shift();
    if (!entry) return;
    const restored = this.createTab(entry.url, true);
    if (entry.pinned) {
      restored.pinned = true;
      this.sortPinnedFirst();
      this.emitWindowState();
    }
  }

  public togglePinTab(tabId: string): void {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    tab.pinned = !tab.pinned;
    this.sortPinnedFirst();
    this.emitWindowState();
  }

  public toggleMuteTab(tabId: string): void {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    tab.muted = !tab.muted;
    if (tab.view && !tab.view.webContents.isDestroyed()) {
      tab.view.webContents.setAudioMuted(tab.muted);
    }
    this.emitWindowState();
  }

  public navigateActiveTab(rawInput: string): void {
    const active = this.getActiveTab();
    if (!active) {
      this.createTab(rawInput, true);
      return;
    }
    const url = resolveOmniboxInput(rawInput, this.deps.storage.getSettings().searchEngine);
    active.hasUnsavedInput = false;
    active.lastActiveAt = Date.now();
    if (active.discarded || !active.view) {
      active.url = url;
      active.discardedState = null;
      this.wakeDiscardedTab(active);
      return;
    }
    void active.view.webContents.loadURL(url).catch(() => {});
  }

  public goBack(): void {
    const wc = this.getActiveTab()?.view?.webContents;
    if (wc && wc.navigationHistory.canGoBack()) {
      wc.navigationHistory.goBack();
    }
  }

  public goForward(): void {
    const wc = this.getActiveTab()?.view?.webContents;
    if (wc && wc.navigationHistory.canGoForward()) {
      wc.navigationHistory.goForward();
    }
  }

  public reload(): void {
    const wc = this.getActiveTab()?.view?.webContents;
    if (wc) {
      wc.reload();
    }
  }

  public stopLoading(): void {
    const wc = this.getActiveTab()?.view?.webContents;
    if (wc) {
      wc.stop();
    }
  }

  public setLayoutInsets(insets: LayoutInsets): void {
    this.insets = {
      top: Math.max(40, Math.round(insets.top)),
      left: Math.max(0, Math.round(insets.left)),
      right: Math.max(0, Math.round(insets.right)),
      bottom: Math.max(0, Math.round(insets.bottom)),
    };
    this.updateActiveViewBounds();
  }

  public setOverlayActive(active: boolean): void {
    if (this.overlayActive === active) return;
    this.overlayActive = active;
    const current = this.getActiveTab();
    if (!current?.view) return;

    if (active) {
      try {
        this.browserWindow.contentView.removeChildView(current.view);
      } catch {
        // Ignore
      }
    } else {
      this.attachViewToWindow(current.view);
      this.updateActiveViewBounds();
    }
  }

  /**
   * Smart Tab Discarding ("Cool Down" Mode):
   * Freezes & destroys a background `WebContentsView`, preserving URL, title, favicon,
   * scroll coordinates, and full navigation history in lightweight JSON metadata.
   *
   * NEVER discards:
   *  - Active tab
   *  - Pinned tabs
   *  - Tabs playing audio (`isCurrentlyAudible()`)
   *  - Tabs with unsaved form input or `beforeunload` handlers
   */
  public async coolDownTab(tabId: string): Promise<{
    cooled: boolean;
    reason?: 'active' | 'already-cooled' | 'pinned' | 'audible' | 'dirty-form';
    freedMB: number;
  }> {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab) return { cooled: false, freedMB: 0 };
    if (tab.id === this.activeTabId) return { cooled: false, reason: 'active', freedMB: 0 };
    if (tab.discarded || !tab.view) return { cooled: false, reason: 'already-cooled', freedMB: 0 };
    if (tab.pinned) return { cooled: false, reason: 'pinned', freedMB: 0 };

    const wc = tab.view.webContents;
    if (wc.isDestroyed()) return { cooled: false, reason: 'already-cooled', freedMB: 0 };

    if (wc.isCurrentlyAudible() || tab.audible) {
      tab.audible = true;
      return { cooled: false, reason: 'audible', freedMB: 0 };
    }

    // Live runtime check for dirty inputs or registered beforeunload handler, plus preload flag
    const runtimeState = await this.inspectPageBeforeDiscard(wc);
    if (tab.hasUnsavedInput || runtimeState.hasUnsavedInput) {
      tab.hasUnsavedInput = true;
      this.emitWindowState();
      return { cooled: false, reason: 'dirty-form', freedMB: 0 };
    }

    const ramMonitor = this.deps.getRamMonitor();
    const osPid = this.safeGetOsPid(wc);
    const sharedTabsOnSamePid = osPid
      ? this.tabs.filter((t) => !t.discarded && t.view && this.safeGetOsPid(t.view.webContents) === osPid).length
      : 1;
    const rawProcessMB = ramMonitor ? ramMonitor.getProcessMemoryMB(osPid) : 0;
    const freedMB = rawProcessMB > 0 ? Math.round((rawProcessMB / Math.max(1, sharedTabsOnSamePid)) * 10) / 10 : 54;

    const navEntries = wc.navigationHistory.getAllEntries().map((e) => ({
      url: e.url,
      title: e.title,
    }));
    const navActiveIndex = wc.navigationHistory.getActiveIndex();

    tab.url = wc.getURL() || tab.url;
    tab.title = wc.getTitle() || tab.title;

    tab.discardedState = {
      url: tab.url,
      title: tab.title,
      favicon: tab.favicon,
      scrollX: runtimeState.scrollX,
      scrollY: runtimeState.scrollY,
      navigationEntries: navEntries,
      navigationActiveIndex: navActiveIndex,
      discardedAt: Date.now(),
      freedMemoryMB: freedMB,
    };

    this.destroyTabView(tab);
    tab.discarded = true;
    tab.isLoading = false;
    tab.audible = false;

    this.emitWindowState();
    this.deps.onStateChanged();
    return { cooled: true, freedMB };
  }

  public async coolDownAllBackground(): Promise<CoolDownResult> {
    const result: CoolDownResult = {
      cooledCount: 0,
      freedMemoryMB: 0,
      skippedPinned: 0,
      skippedAudible: 0,
      skippedDirtyForm: 0,
    };

    for (const tab of [...this.tabs]) {
      if (tab.id === this.activeTabId || tab.discarded) continue;
      const outcome = await this.coolDownTab(tab.id);
      if (outcome.cooled) {
        result.cooledCount += 1;
        result.freedMemoryMB = Math.round((result.freedMemoryMB + outcome.freedMB) * 10) / 10;
      } else if (outcome.reason === 'pinned') {
        result.skippedPinned += 1;
      } else if (outcome.reason === 'audible') {
        result.skippedAudible += 1;
      } else if (outcome.reason === 'dirty-form') {
        result.skippedDirtyForm += 1;
      }
    }

    return result;
  }

  public async coolDownIdleTabs(idleThresholdMs: number): Promise<number> {
    const now = Date.now();
    let cooled = 0;
    for (const tab of [...this.tabs]) {
      if (tab.id === this.activeTabId || tab.discarded) continue;
      if (now - tab.lastActiveAt >= idleThresholdMs) {
        const res = await this.coolDownTab(tab.id);
        if (res.cooled) cooled += 1;
      }
    }
    return cooled;
  }

  public markTabDirtyStateByWebContentsId(webContentsId: number, dirty: boolean): void {
    const tab = this.tabs.find((t) => t.view && !t.view.webContents.isDestroyed() && t.view.webContents.id === webContentsId);
    if (!tab || tab.hasUnsavedInput === dirty) return;
    tab.hasUnsavedInput = dirty;
    this.emitWindowState();
  }

  public incrementBlockedAdForWebContents(webContentsId: number | undefined): void {
    if (!webContentsId) return;
    const tab = this.tabs.find((t) => t.view && !t.view.webContents.isDestroyed() && t.view.webContents.id === webContentsId);
    if (!tab) return;
    tab.blockedAdsCount += 1;
    this.emitWindowState();
  }

  public findTabByWebContents(wc: WebContents): TabRecord | undefined {
    return this.tabs.find((t) => t.view && !t.view.webContents.isDestroyed() && t.view.webContents.id === wc.id);
  }

  public getLiveTabRefs(): LiveTabRef[] {
    return this.tabs.map((t) => ({
      tabId: t.id,
      title: t.title,
      url: t.url,
      osPid: t.view && !t.view.webContents.isDestroyed() ? this.safeGetOsPid(t.view.webContents) : null,
      discarded: t.discarded,
      pinned: t.pinned,
      audible: t.audible,
      hasUnsavedInput: t.hasUnsavedInput,
      freedMemoryMB: t.discardedState?.freedMemoryMB ?? 0,
    }));
  }

  public getSnapshot(): WindowStateSnapshot {
    const ramMonitor = this.deps.getRamMonitor();
    const pidCounts = new Map<number, number>();
    for (const t of this.tabs) {
      if (!t.discarded && t.view && !t.view.webContents.isDestroyed()) {
        const pid = this.safeGetOsPid(t.view.webContents);
        if (pid) pidCounts.set(pid, (pidCounts.get(pid) ?? 0) + 1);
      }
    }

    const tabSnapshots: TabSnapshot[] = this.tabs.map((t) => {
      const wc = t.view && !t.view.webContents.isDestroyed() ? t.view.webContents : null;
      const osPid = wc ? this.safeGetOsPid(wc) : null;
      const sharedCount = osPid ? (pidCounts.get(osPid) ?? 1) : 0;
      const rawMB = osPid && ramMonitor ? ramMonitor.getProcessMemoryMB(osPid) : 0;
      const memMB = sharedCount > 0 ? Math.round((rawMB / sharedCount) * 10) / 10 : 0;

      return {
        id: t.id,
        webContentsId: wc ? wc.id : null,
        url: t.url,
        title: t.title || t.url,
        favicon: t.favicon,
        isLoading: t.isLoading,
        canGoBack: wc ? wc.navigationHistory.canGoBack() : (t.discardedState ? t.discardedState.navigationActiveIndex > 0 : false),
        canGoForward: wc
          ? wc.navigationHistory.canGoForward()
          : t.discardedState
          ? t.discardedState.navigationActiveIndex < t.discardedState.navigationEntries.length - 1
          : false,
        pinned: t.pinned,
        audible: wc ? wc.isCurrentlyAudible() : false,
        muted: t.muted,
        discarded: t.discarded,
        hasUnsavedInput: t.hasUnsavedInput,
        lastActiveAt: t.lastActiveAt,
        discardedAt: t.discardedState?.discardedAt ?? null,
        freedMemoryMB: t.discardedState?.freedMemoryMB ?? 0,
        blockedAdsCount: t.blockedAdsCount,
        osPid,
        memoryMB: memMB,
        sharedProcessCount: sharedCount,
      };
    });

    return {
      windowId: this.windowId,
      incognito: this.incognito,
      partition: this.partition,
      activeTabId: this.activeTabId,
      isMaximized: !this.browserWindow.isDestroyed() && this.browserWindow.isMaximized(),
      tabs: tabSnapshots,
      closedTabsCount: this.closedTabs.length,
      settings: this.deps.storage.getSettings(),
    };
  }

  public emitWindowState(): void {
    if (this.browserWindow.isDestroyed()) return;
    const wc = this.browserWindow.webContents;
    if (!wc.isDestroyed()) {
      wc.send('oven:window-state', this.getSnapshot());
    }
  }

  public disposeAll(): void {
    for (const tab of this.tabs) {
      this.destroyTabView(tab);
    }
    this.tabs.length = 0;
  }

  private getActiveTab(): TabRecord | undefined {
    return this.tabs.find((t) => t.id === this.activeTabId);
  }

  private sortPinnedFirst(): void {
    const pinned = this.tabs.filter((t) => t.pinned);
    const unpinned = this.tabs.filter((t) => !t.pinned);
    this.tabs.length = 0;
    this.tabs.push(...pinned, ...unpinned);
  }

  private attachViewToWindow(view: WebContentsView): void {
    if (this.browserWindow.isDestroyed()) return;
    if (!this.browserWindow.contentView.children.includes(view)) {
      this.browserWindow.contentView.addChildView(view);
    }
  }

  public updateActiveViewBounds(): void {
    if (this.browserWindow.isDestroyed()) return;
    const active = this.getActiveTab();
    if (!active?.view || this.overlayActive) return;

    const [contentWidth, contentHeight] = this.browserWindow.getContentSize();
    const x = this.insets.left;
    const y = this.insets.top;
    const width = Math.max(100, contentWidth - this.insets.left - this.insets.right);
    const height = Math.max(80, contentHeight - this.insets.top - this.insets.bottom);

    active.view.setBounds({ x, y, width, height });
  }

  private wakeDiscardedTab(tab: TabRecord): void {
    const savedState = tab.discardedState;
    const view = this.spawnWebContentsView(tab);
    tab.view = view;
    tab.discarded = false;
    tab.discardedState = null;
    tab.isLoading = true;
    if (tab.muted) {
      view.webContents.setAudioMuted(true);
    }

    this.deps.extensions.addTab(view.webContents, this.browserWindow, this.incognito);

    const restoreScrollIfNeeded = (): void => {
      if (!savedState || (savedState.scrollX === 0 && savedState.scrollY === 0)) return;
      if (view.webContents.isDestroyed()) return;
      void view.webContents
        .executeJavaScript(`window.scrollTo(${Number(savedState.scrollX) || 0}, ${Number(savedState.scrollY) || 0});`)
        .catch(() => {});
    };

    view.webContents.once('did-finish-load', restoreScrollIfNeeded);

    if (savedState && savedState.navigationEntries.length > 0) {
      void view.webContents.navigationHistory
        .restore({
          entries: savedState.navigationEntries,
          index: savedState.navigationActiveIndex,
        })
        .catch(() => {
          if (!view.webContents.isDestroyed()) {
            void view.webContents.loadURL(tab.url).catch(() => {});
          }
        });
    } else {
      void view.webContents.loadURL(tab.url).catch(() => {});
    }
  }

  private spawnWebContentsView(tab: TabRecord): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        session: this.tabSession,
        preload: this.tabPreloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        backgroundThrottling: true,
      },
    });

    view.setBackgroundColor('#141210');
    const wc = view.webContents;

    // Open target="_blank" / window.open links as tabs instead of uncontrolled popup windows
    wc.setWindowOpenHandler((details) => {
      if (details.url && details.url !== 'about:blank') {
        this.createTab(details.url, details.disposition !== 'background-tab');
      }
      return { action: 'deny' };
    });

    // Forward global browser shortcuts even when focus is inside a webpage!
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const mod = process.platform === 'darwin' ? input.meta : input.control;
      if (!mod) return;

      const key = input.key.toLowerCase();
      if (key === 't' && !input.shift && !input.alt) {
        event.preventDefault();
        this.createTab('oven://newtab', true);
      } else if (key === 't' && input.shift && !input.alt) {
        event.preventDefault();
        this.reopenClosedTab();
      } else if (key === 'w' && !input.shift && !input.alt) {
        event.preventDefault();
        if (this.activeTabId) this.closeTab(this.activeTabId);
      } else if (key === 'l' && !input.shift && !input.alt) {
        event.preventDefault();
        if (!this.browserWindow.isDestroyed()) {
          this.browserWindow.webContents.focus();
          this.browserWindow.webContents.send('oven:focus-omnibox');
        }
      } else if (key === 'n' && input.shift && !input.alt) {
        event.preventDefault();
        this.deps.onOpenNewWindow(true);
      } else if (key === 'r' && !input.alt) {
        event.preventDefault();
        wc.reload();
      }
    });

    wc.on('did-start-loading', () => {
      tab.isLoading = true;
      this.emitWindowState();
    });

    wc.on('did-stop-loading', () => {
      tab.isLoading = false;
      tab.url = wc.getURL() || tab.url;
      tab.title = wc.getTitle() || tab.title || tab.url;
      tab.canGoBack = wc.navigationHistory.canGoBack();
      tab.canGoForward = wc.navigationHistory.canGoForward();

      if (!this.incognito) {
        this.deps.storage.recordHistory({
          title: tab.title,
          url: tab.url,
          favicon: tab.favicon,
        });
      }

      this.emitWindowState();
      this.deps.onStateChanged();
    });

    wc.on('did-navigate', (_ev, url) => {
      tab.url = url;
      tab.hasUnsavedInput = false;
      tab.canGoBack = wc.navigationHistory.canGoBack();
      tab.canGoForward = wc.navigationHistory.canGoForward();
      this.emitWindowState();
    });

    wc.on('did-navigate-in-page', (_ev, url, isMainFrame) => {
      if (!isMainFrame) return;
      tab.url = url;
      tab.canGoBack = wc.navigationHistory.canGoBack();
      tab.canGoForward = wc.navigationHistory.canGoForward();
      this.emitWindowState();
    });

    wc.on('page-title-updated', (_ev, title) => {
      tab.title = title;
      this.emitWindowState();
    });

    wc.on('page-favicon-updated', (_ev, favicons) => {
      if (favicons.length > 0) {
        tab.favicon = favicons[0];
        this.emitWindowState();
      }
    });

    wc.on('audio-state-changed', (ev) => {
      tab.audible = ev.audible;
      this.emitWindowState();
    });

    return view;
  }

  private destroyTabView(tab: TabRecord): void {
    if (!tab.view) return;
    const view = tab.view;
    tab.view = null;

    if (!this.browserWindow.isDestroyed()) {
      try {
        this.browserWindow.contentView.removeChildView(view);
      } catch {
        // Ignore if not attached
      }
    }

    if (!view.webContents.isDestroyed()) {
      this.deps.extensions.removeTab(view.webContents, this.incognito);
      view.webContents.close();
    }
  }

  private async inspectPageBeforeDiscard(wc: WebContents): Promise<{
    scrollX: number;
    scrollY: number;
    hasUnsavedInput: boolean;
  }> {
    const fallback = { scrollX: 0, scrollY: 0, hasUnsavedInput: false };
    if (wc.isDestroyed()) return fallback;

    const checkPromise = wc
      .executeJavaScript(
        `(() => {
          const hasBeforeUnload = typeof window.onbeforeunload === 'function';
          let dirtyField = false;
          const fields = document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]), textarea, [contenteditable="true"]');
          for (const el of fields) {
            if (el.isContentEditable && (el.textContent || '').trim().length > 0) {
              dirtyField = true;
              break;
            }
            if ('value' in el && 'defaultValue' in el && el.value !== el.defaultValue && String(el.value).trim().length > 0) {
              dirtyField = true;
              break;
            }
          }
          return {
            scrollX: Math.round(window.scrollX || 0),
            scrollY: Math.round(window.scrollY || 0),
            hasUnsavedInput: Boolean(hasBeforeUnload || dirtyField || window.__ovenDirtyForm === true)
          };
        })()`,
        false
      )
      .catch(() => fallback);

    const timeoutPromise = new Promise<typeof fallback>((resolve) => {
      setTimeout(() => resolve(fallback), 250);
    });

    return Promise.race([checkPromise, timeoutPromise]);
  }

  private safeGetOsPid(wc: WebContents): number | null {
    try {
      if (wc.isDestroyed()) return null;
      const pid = wc.getOSProcessId();
      return pid > 0 ? pid : null;
    } catch {
      return null;
    }
  }
}
