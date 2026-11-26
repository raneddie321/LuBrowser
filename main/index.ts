import { app, BrowserWindow, ipcMain, Menu, session } from 'electron';
import path from 'node:path';
import { OvenAdblocker } from './adblocker';
import { OvenCoolingScheduler } from './cooling-scheduler';
import { OvenDownloadManager } from './download-manager';
import { startE2ETestHarness } from './e2e-harness';
import { OvenExtensionHost } from './extension-host';
import { applyOvenCoolingFlags } from './flags';
import { registerOvenProtocolForSession, registerOvenSchemePrivileges } from './protocol';
import { OvenRamMonitor } from './ram-monitor';
import { OvenStorage } from './storage';
import type { BrowserSettings, LayoutInsets } from './types';
import { OvenWindowManager } from './window-manager';

// Allow isolated userData path during automated E2E runs
if (process.env.OVEN_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.OVEN_USER_DATA_DIR));
}

// 1. Apply "The Oven Cooling System" Chromium CLI switches before app ready
const appliedFlags = applyOvenCoolingFlags();

// 2. Register `oven://` custom scheme privileges before app ready
registerOvenSchemePrivileges();

const distRoot = path.resolve(__dirname, '..');
const distRendererDir = path.join(distRoot, 'renderer');
const chromePreloadPath = path.join(distRoot, 'preload', 'chrome-preload.js');
const tabPreloadPath = path.join(distRoot, 'preload', 'tab-preload.js');
const bundledExtensionsDir = path.resolve(distRoot, '..', 'extensions');

let storage!: OvenStorage;
let adblocker!: OvenAdblocker;
let downloads!: OvenDownloadManager;
let extensions!: OvenExtensionHost;
let windowManager!: OvenWindowManager;
let ramMonitor!: OvenRamMonitor;
let coolingScheduler!: OvenCoolingScheduler;

function assertInternalPageSender(event: Electron.IpcMainInvokeEvent): void {
  const frameUrl = event.senderFrame?.url ?? event.sender.getURL() ?? '';
  if (!frameUrl.startsWith('oven://')) {
    throw new Error(`Unauthorized internal IPC call from ${frameUrl}`);
  }
}

function registerIpcHandlers(): void {
  // Tab dirty-form tracking from tab-preload
  ipcMain.on('tab:dirty-state', (event, dirty: boolean) => {
    const ctrl = windowManager.getControllerForChromeSender(event.sender);
    ctrl?.markTabDirtyStateByWebContentsId(event.sender.id, Boolean(dirty));
  });

  // Chrome Shell IPCs
  ipcMain.handle('oven:get-initial-state', (event) => {
    const ctrl = windowManager.getControllerForChromeSender(event.sender);
    if (!ctrl) throw new Error('Window controller not found');
    return ctrl.getSnapshot();
  });

  ipcMain.handle('oven:create-tab', (event, url?: string, active = true) => {
    const ctrl = windowManager.getControllerForChromeSender(event.sender);
    if (!ctrl) throw new Error('Window controller not found');
    return ctrl.createTab(url ?? 'oven://newtab', active).id;
  });

  ipcMain.handle('oven:select-tab', (event, tabId: string) => {
    windowManager.getControllerForChromeSender(event.sender)?.selectTab(tabId);
  });

  ipcMain.handle('oven:close-tab', (event, tabId: string) => {
    windowManager.getControllerForChromeSender(event.sender)?.closeTab(tabId);
  });

  ipcMain.handle('oven:reopen-closed-tab', (event) => {
    windowManager.getControllerForChromeSender(event.sender)?.reopenClosedTab();
  });

  ipcMain.handle('oven:toggle-pin-tab', (event, tabId: string) => {
    windowManager.getControllerForChromeSender(event.sender)?.togglePinTab(tabId);
  });

  ipcMain.handle('oven:toggle-mute-tab', (event, tabId: string) => {
    windowManager.getControllerForChromeSender(event.sender)?.toggleMuteTab(tabId);
  });

  ipcMain.handle('oven:cool-down-tab', async (event, tabId: string) => {
    const ctrl = windowManager.getControllerForChromeSender(event.sender);
    if (!ctrl) return false;
    const res = await ctrl.coolDownTab(tabId);
    ramMonitor.broadcastNow();
    return res.cooled;
  });

  ipcMain.handle('oven:cool-down-all-background', async (event) => {
    const ctrl = windowManager.getControllerForChromeSender(event.sender);
    if (!ctrl) {
      return { cooledCount: 0, freedMemoryMB: 0, skippedPinned: 0, skippedAudible: 0, skippedDirtyForm: 0 };
    }
    const res = await ctrl.coolDownAllBackground();
    ramMonitor.broadcastNow();
    return res;
  });

  ipcMain.handle('oven:navigate', (event, input: string) => {
    windowManager.getControllerForChromeSender(event.sender)?.navigateActiveTab(input);
  });

  ipcMain.handle('oven:go-back', (event) => {
    windowManager.getControllerForChromeSender(event.sender)?.goBack();
  });

  ipcMain.handle('oven:go-forward', (event) => {
    windowManager.getControllerForChromeSender(event.sender)?.goForward();
  });

  ipcMain.handle('oven:reload', (event) => {
    windowManager.getControllerForChromeSender(event.sender)?.reload();
  });

  ipcMain.handle('oven:stop-loading', (event) => {
    windowManager.getControllerForChromeSender(event.sender)?.stopLoading();
  });

  ipcMain.handle('oven:set-layout-insets', (event, insets: LayoutInsets) => {
    windowManager.getControllerForChromeSender(event.sender)?.setLayoutInsets(insets);
  });

  ipcMain.handle('oven:set-overlay-active', (event, active: boolean) => {
    windowManager.getControllerForChromeSender(event.sender)?.setOverlayActive(Boolean(active));
  });

  ipcMain.handle('oven:get-ram-telemetry', () => {
    return ramMonitor.sample();
  });

  ipcMain.handle('oven:update-settings', (_event, partial: Partial<BrowserSettings>) => {
    const updated = storage.updateSettings(partial);
    if (typeof partial.adblockEnabled === 'boolean') {
      const stats = adblocker.setEnabled(partial.adblockEnabled);
      windowManager.broadcastToAllChromeWindows('oven:adblock-stats', stats);
    }
    for (const ctrl of windowManager.getAllControllers()) {
      ctrl.emitWindowState();
    }
    return updated;
  });

  ipcMain.handle('oven:get-bookmarks', () => storage.getBookmarks());

  ipcMain.handle('oven:toggle-bookmark', (_event, entry: { title: string; url: string; favicon?: string }) => {
    return storage.toggleBookmark(entry);
  });

  ipcMain.handle('oven:remove-bookmark', (_event, id: string) => {
    return storage.removeBookmark(id);
  });

  ipcMain.handle('oven:get-history', (_event, query?: string) => storage.getHistory(query));

  ipcMain.handle('oven:clear-history', () => {
    storage.clearHistory();
  });

  ipcMain.handle('oven:get-downloads', () => downloads.getSnapshots());

  ipcMain.handle(
    'oven:control-download',
    (_event, id: string, action: 'pause' | 'resume' | 'cancel' | 'show' | 'clear-completed') => {
      return downloads.control(id, action);
    }
  );

  ipcMain.handle('oven:get-adblock-stats', () => adblocker.getStats());

  ipcMain.handle('oven:toggle-adblock', (_event, enabled: boolean) => {
    storage.updateSettings({ adblockEnabled: Boolean(enabled) });
    const stats = adblocker.setEnabled(Boolean(enabled));
    windowManager.broadcastToAllChromeWindows('oven:adblock-stats', stats);
    for (const ctrl of windowManager.getAllControllers()) {
      ctrl.emitWindowState();
    }
    return stats;
  });

  ipcMain.handle('oven:get-extensions', () => extensions.getLoadedExtensionList());

  ipcMain.handle('oven:open-new-window', (_event, incognito = false) => {
    windowManager.createBrowserWindow({ incognito: Boolean(incognito) });
  });

  ipcMain.handle('oven:show-browser-menu', (event, x?: number, y?: number) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const ctrl = windowManager.getControllerForChromeSender(event.sender);
    if (!win || !ctrl || win.isDestroyed()) return;

    const settings = storage.getSettings();
    const adStats = adblocker.getStats();

    const setEngine = (engine: BrowserSettings['searchEngine']): void => {
      storage.updateSettings({ searchEngine: engine });
      for (const c of windowManager.getAllControllers()) c.emitWindowState();
    };

    const menu = Menu.buildFromTemplate([
      {
        label: 'New Tab',
        accelerator: 'CmdOrCtrl+T',
        click: () => ctrl.createTab('oven://newtab', true),
      },
      {
        label: 'New Temp / Incognito Window',
        accelerator: 'CmdOrCtrl+Shift+N',
        click: () => windowManager.createBrowserWindow({ incognito: true }),
      },
      {
        label: 'Reopen Closed Tab',
        accelerator: 'CmdOrCtrl+Shift+T',
        enabled: ctrl.getSnapshot().closedTabsCount > 0,
        click: () => ctrl.reopenClosedTab(),
      },
      { type: 'separator' },
      {
        label: 'Extensions',
        click: () => ctrl.createTab('oven://extensions', true),
      },
      {
        label: 'History',
        click: () => ctrl.createTab('oven://history', true),
      },
      {
        label: 'Downloads',
        click: () => win.webContents.send('oven:open-drawer', 'downloads'),
      },
      { type: 'separator' },
      {
        label: 'Memory & Cooling Inspector',
        click: () => win.webContents.send('oven:open-drawer', 'ram'),
      },
      {
        label: 'Cool Down All Background Tabs',
        click: () => {
          void ctrl.coolDownAllBackground().then(() => ramMonitor.broadcastNow());
        },
      },
      {
        label: `Ad & Tracker Shield (${adStats.totalBlocked} blocked)`,
        type: 'checkbox',
        checked: adStats.enabled,
        click: (item) => {
          storage.updateSettings({ adblockEnabled: item.checked });
          const next = adblocker.setEnabled(item.checked);
          windowManager.broadcastToAllChromeWindows('oven:adblock-stats', next);
          for (const c of windowManager.getAllControllers()) c.emitWindowState();
        },
      },
      { type: 'separator' },
      {
        label: 'Vertical Tab Sidebar',
        type: 'checkbox',
        checked: settings.sidebarMode,
        click: (item) => {
          storage.updateSettings({ sidebarMode: item.checked });
          for (const c of windowManager.getAllControllers()) c.emitWindowState();
        },
      },
      {
        label: 'Show Bookmarks Bar',
        accelerator: 'CmdOrCtrl+Shift+B',
        type: 'checkbox',
        checked: settings.bookmarksBarVisible,
        click: (item) => {
          storage.updateSettings({ bookmarksBarVisible: item.checked });
          for (const c of windowManager.getAllControllers()) c.emitWindowState();
        },
      },
      {
        label: 'Search Engine',
        submenu: [
          { label: 'DuckDuckGo', type: 'radio', checked: settings.searchEngine === 'duckduckgo', click: () => setEngine('duckduckgo') },
          { label: 'Google', type: 'radio', checked: settings.searchEngine === 'google', click: () => setEngine('google') },
          { label: 'Brave Search', type: 'radio', checked: settings.searchEngine === 'brave', click: () => setEngine('brave') },
          { label: 'Startpage', type: 'radio', checked: settings.searchEngine === 'startpage', click: () => setEngine('startpage') },
        ],
      },
    ]);

    menu.popup({
      window: win,
      x: typeof x === 'number' ? Math.round(x) : undefined,
      y: typeof y === 'number' ? Math.round(y) : undefined,
    });
  });

  ipcMain.handle('oven:show-tab-context-menu', (event, tabId: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const ctrl = windowManager.getControllerForChromeSender(event.sender);
    if (!win || !ctrl || win.isDestroyed()) return;

    const snap = ctrl.getSnapshot();
    const tab = snap.tabs.find((t) => t.id === tabId);
    if (!tab) return;

    const isActive = snap.activeTabId === tabId;
    const menu = Menu.buildFromTemplate([
      {
        label: tab.pinned ? 'Unpin Tab' : 'Pin Tab',
        click: () => ctrl.togglePinTab(tabId),
      },
      {
        label: tab.muted ? 'Unmute Tab' : 'Mute Tab',
        click: () => ctrl.toggleMuteTab(tabId),
      },
      {
        label: 'Cool Down Tab (Sleep)',
        enabled: !isActive && !tab.discarded && !tab.pinned,
        click: () => {
          void ctrl.coolDownTab(tabId).then(() => ramMonitor.broadcastNow());
        },
      },
      { type: 'separator' },
      {
        label: 'Close Tab',
        click: () => ctrl.closeTab(tabId),
      },
    ]);
    menu.popup({ window: win });
  });

  ipcMain.handle('oven:window-control', (event, action: 'minimize' | 'maximize' | 'close') => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    if (action === 'minimize') win.minimize();
    else if (action === 'maximize') {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    } else if (action === 'close') win.close();
  });

  // Privileged `oven://` Internal Page IPCs (strictly origin-checked)
  ipcMain.handle('internal:get-overview', (event) => {
    assertInternalPageSender(event);
    return {
      settings: storage.getSettings(),
      adblock: adblocker.getStats(),
      ram: ramMonitor.sample(),
      bookmarks: storage.getBookmarks(),
      recentHistory: storage.getHistory().slice(0, 8),
    };
  });

  ipcMain.handle('internal:navigate-current-tab', (event, input: string) => {
    assertInternalPageSender(event);
    const ctrl = windowManager.getControllerForChromeSender(event.sender);
    ctrl?.navigateActiveTab(input);
  });

  ipcMain.handle('internal:open-tab', (event, url: string) => {
    assertInternalPageSender(event);
    const ctrl = windowManager.getControllerForChromeSender(event.sender);
    ctrl?.createTab(url, true);
  });

  ipcMain.handle('internal:get-extensions', (event) => {
    assertInternalPageSender(event);
    return extensions.getLoadedExtensionList();
  });

  ipcMain.handle('internal:load-unpacked', async (event, dirPath?: string) => {
    assertInternalPageSender(event);
    const ctrl = windowManager.getControllerForChromeSender(event.sender);
    return extensions.loadUnpacked(dirPath, ctrl?.browserWindow);
  });

  ipcMain.handle('internal:install-crx', async (event, crxPath?: string) => {
    assertInternalPageSender(event);
    const ctrl = windowManager.getControllerForChromeSender(event.sender);
    return extensions.installCrx(crxPath, ctrl?.browserWindow);
  });

  ipcMain.handle('internal:install-webstore', async (event, idOrUrl: string) => {
    assertInternalPageSender(event);
    return extensions.installFromWebStore(idOrUrl);
  });

  ipcMain.handle('internal:toggle-extension', async (event, id: string, enabled: boolean) => {
    assertInternalPageSender(event);
    return extensions.toggleExtension(id, Boolean(enabled));
  });

  ipcMain.handle('internal:remove-extension', (event, id: string) => {
    assertInternalPageSender(event);
    return extensions.removeExtension(id);
  });

  ipcMain.handle('internal:get-history', (event, query?: string) => {
    assertInternalPageSender(event);
    return storage.getHistory(query);
  });

  ipcMain.handle('internal:delete-history-item', (event, id: string) => {
    assertInternalPageSender(event);
    return storage.deleteHistoryItem(id);
  });

  ipcMain.handle('internal:clear-history', (event) => {
    assertInternalPageSender(event);
    storage.clearHistory();
  });

  ipcMain.handle('internal:update-settings', (event, partial: Partial<BrowserSettings>) => {
    assertInternalPageSender(event);
    const updated = storage.updateSettings(partial);
    if (typeof partial.adblockEnabled === 'boolean') {
      const stats = adblocker.setEnabled(partial.adblockEnabled);
      windowManager.broadcastToAllChromeWindows('oven:adblock-stats', stats);
    }
    for (const ctrl of windowManager.getAllControllers()) {
      ctrl.emitWindowState();
    }
    return updated;
  });
}

async function bootstrap(): Promise<void> {
  storage = new OvenStorage();
  const initialSettings = storage.getSettings();

  adblocker = new OvenAdblocker(storage.getBaseDir(), initialSettings.adblockEnabled);
  downloads = new OvenDownloadManager();
  extensions = new OvenExtensionHost(storage, bundledExtensionsDir);

  registerOvenProtocolForSession(session.defaultSession, distRendererDir);
  adblocker.attachToSession(session.defaultSession);
  downloads.attachToSession(session.defaultSession);

  windowManager = new OvenWindowManager(
    {
      distRendererDir,
      chromePreloadPath,
      tabPreloadPath,
    },
    {
      storage,
      extensions,
      adblocker,
      downloads,
    }
  );

  await extensions.initialize({
    createTab: async (details) => {
      const ctrl = windowManager.getPrimaryController() ?? windowManager.createBrowserWindow();
      const tab = ctrl.createTab(details.url ?? 'oven://newtab', details.active !== false);
      if (!tab.view) {
        throw new Error('Failed to create WebContentsView for extension tab');
      }
      return [tab.view.webContents, ctrl.browserWindow];
    },
    selectTab: (tabWc, win) => {
      const ctrl = windowManager.getControllerByBaseWindow(win);
      const found = ctrl?.findTabByWebContents(tabWc);
      if (ctrl && found) {
        ctrl.selectTab(found.id);
      }
    },
    removeTab: (tabWc, win) => {
      const ctrl = windowManager.getControllerByBaseWindow(win);
      const found = ctrl?.findTabByWebContents(tabWc);
      if (ctrl && found) {
        ctrl.closeTab(found.id);
      }
    },
    getTabExtraDetails: (tabWc) => {
      for (const ctrl of windowManager.getAllControllers()) {
        const found = ctrl.findTabByWebContents(tabWc);
        if (found) {
          return {
            discarded: found.discarded,
            pinned: found.pinned,
            audible: found.audible,
            muted: found.muted,
          };
        }
      }
      return null;
    },
  });

  ramMonitor = new OvenRamMonitor(
    () => windowManager.getChromeUiPids(),
    () => windowManager.getAllLiveTabRefs()
  );
  windowManager.attachRamMonitor(ramMonitor);

  coolingScheduler = new OvenCoolingScheduler(storage, windowManager, () => {
    ramMonitor.broadcastNow();
  });

  adblocker.onRequestBlocked((webContentsId) => {
    for (const ctrl of windowManager.getAllControllers()) {
      ctrl.incrementBlockedAdForWebContents(webContentsId);
    }
    windowManager.broadcastToAllChromeWindows('oven:adblock-stats', adblocker.getStats());
  });

  downloads.onUpdated((items) => {
    windowManager.broadcastToAllChromeWindows('oven:downloads-updated', items);
  });

  ramMonitor.onSnapshot((snapshot) => {
    windowManager.broadcastToAllChromeWindows('oven:ram-telemetry', snapshot);
  });

  registerIpcHandlers();

  // Kick off async prebuilt EasyList/EasyPrivacy update in the background without blocking window show
  void adblocker.initialize().then(() => {
    windowManager.broadcastToAllChromeWindows('oven:adblock-stats', adblocker.getStats());
  });

  windowManager.createBrowserWindow({
    initialUrl: process.env.OVEN_INITIAL_URL ?? 'oven://newtab',
  });

  ramMonitor.start(2000);
  coolingScheduler.start(2500);

  if (process.env.OVEN_TEST_PORT) {
    startE2ETestHarness(Number(process.env.OVEN_TEST_PORT), {
      flags: appliedFlags,
      storage,
      adblocker,
      extensions,
      ramMonitor,
      coolingScheduler,
      windowManager,
    });
  }
}

void app.whenReady().then(bootstrap);

app.on('window-all-closed', () => {
  ramMonitor?.stop();
  coolingScheduler?.stop();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && windowManager) {
    windowManager.createBrowserWindow();
  }
});
