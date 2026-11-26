import { contextBridge, ipcRenderer } from 'electron';
import { injectBrowserAction } from 'electron-chrome-extensions/browser-action';
import type {
  AdblockStatsSnapshot,
  DownloadItemSnapshot,
  OvenChromeBridge,
  RamTelemetrySnapshot,
  WindowStateSnapshot,
} from '../main/types';

// Inject `<browser-action-list>` Web Component for Chrome Extension toolbar actions
try {
  injectBrowserAction();
} catch (err) {
  console.warn('[oven-preload] injectBrowserAction warning:', err);
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => {
    cb(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const bridge: OvenChromeBridge = {
  getInitialState: () => ipcRenderer.invoke('oven:get-initial-state'),
  createTab: (url, active) => ipcRenderer.invoke('oven:create-tab', url, active),
  selectTab: (tabId) => ipcRenderer.invoke('oven:select-tab', tabId),
  closeTab: (tabId) => ipcRenderer.invoke('oven:close-tab', tabId),
  reopenClosedTab: () => ipcRenderer.invoke('oven:reopen-closed-tab'),
  togglePinTab: (tabId) => ipcRenderer.invoke('oven:toggle-pin-tab', tabId),
  toggleMuteTab: (tabId) => ipcRenderer.invoke('oven:toggle-mute-tab', tabId),
  coolDownTab: (tabId) => ipcRenderer.invoke('oven:cool-down-tab', tabId),
  coolDownAllBackground: () => ipcRenderer.invoke('oven:cool-down-all-background'),
  navigate: (input) => ipcRenderer.invoke('oven:navigate', input),
  goBack: () => ipcRenderer.invoke('oven:go-back'),
  goForward: () => ipcRenderer.invoke('oven:go-forward'),
  reload: () => ipcRenderer.invoke('oven:reload'),
  stopLoading: () => ipcRenderer.invoke('oven:stop-loading'),
  setLayoutInsets: (insets) => ipcRenderer.invoke('oven:set-layout-insets', insets),
  setOverlayActive: (active) => ipcRenderer.invoke('oven:set-overlay-active', active),
  getRamTelemetry: () => ipcRenderer.invoke('oven:get-ram-telemetry'),
  updateSettings: (partial) => ipcRenderer.invoke('oven:update-settings', partial),
  getBookmarks: () => ipcRenderer.invoke('oven:get-bookmarks'),
  toggleBookmark: (entry) => ipcRenderer.invoke('oven:toggle-bookmark', entry),
  removeBookmark: (id) => ipcRenderer.invoke('oven:remove-bookmark', id),
  getHistory: (query) => ipcRenderer.invoke('oven:get-history', query),
  clearHistory: () => ipcRenderer.invoke('oven:clear-history'),
  getDownloads: () => ipcRenderer.invoke('oven:get-downloads'),
  controlDownload: (id, action) => ipcRenderer.invoke('oven:control-download', id, action),
  getAdblockStats: () => ipcRenderer.invoke('oven:get-adblock-stats'),
  toggleAdblock: (enabled) => ipcRenderer.invoke('oven:toggle-adblock', enabled),
  getExtensions: () => ipcRenderer.invoke('oven:get-extensions'),
  openNewWindow: (incognito) => ipcRenderer.invoke('oven:open-new-window', incognito),
  showBrowserMenu: (x, y) => ipcRenderer.invoke('oven:show-browser-menu', x, y),
  showTabContextMenu: (tabId) => ipcRenderer.invoke('oven:show-tab-context-menu', tabId),
  windowControl: (action) => ipcRenderer.invoke('oven:window-control', action),
  onWindowState: (cb) => subscribe<WindowStateSnapshot>('oven:window-state', cb),
  onRamTelemetry: (cb) => subscribe<RamTelemetrySnapshot>('oven:ram-telemetry', cb),
  onDownloadsUpdated: (cb) => subscribe<DownloadItemSnapshot[]>('oven:downloads-updated', cb),
  onAdblockStats: (cb) => subscribe<AdblockStatsSnapshot>('oven:adblock-stats', cb),
  onFocusOmnibox: (cb) => {
    const listener = (): void => cb();
    ipcRenderer.on('oven:focus-omnibox', listener);
    return () => ipcRenderer.removeListener('oven:focus-omnibox', listener);
  },
  onOpenDrawer: (cb) => subscribe<'ram' | 'downloads'>('oven:open-drawer', cb),
};

contextBridge.exposeInMainWorld('oven', bridge);
