import type { IpcRenderer } from 'electron';
import type { OvenInternalBridge } from '../main/types';

export function createOvenInternalBridge(ipcRenderer: IpcRenderer): OvenInternalBridge {
  return {
    getOverview: () => ipcRenderer.invoke('internal:get-overview'),
    navigateCurrentTab: (input) => ipcRenderer.invoke('internal:navigate-current-tab', input),
    openTab: (url) => ipcRenderer.invoke('internal:open-tab', url),
    getExtensions: () => ipcRenderer.invoke('internal:get-extensions'),
    loadUnpackedExtension: (dirPath) => ipcRenderer.invoke('internal:load-unpacked', dirPath),
    installCrxExtension: (crxPath) => ipcRenderer.invoke('internal:install-crx', crxPath),
    installWebStoreExtension: (idOrUrl) => ipcRenderer.invoke('internal:install-webstore', idOrUrl),
    toggleExtension: (id, enabled) => ipcRenderer.invoke('internal:toggle-extension', id, enabled),
    removeExtension: (id) => ipcRenderer.invoke('internal:remove-extension', id),
    getHistory: (query) => ipcRenderer.invoke('internal:get-history', query),
    deleteHistoryItem: (id) => ipcRenderer.invoke('internal:delete-history-item', id),
    clearHistory: () => ipcRenderer.invoke('internal:clear-history'),
    updateSettings: (partial) => ipcRenderer.invoke('internal:update-settings', partial),
  };
}
