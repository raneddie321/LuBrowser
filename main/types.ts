export type SearchEngineId = 'duckduckgo' | 'google' | 'brave' | 'startpage';

export interface BrowserSettings {
  idleCoolDownMinutes: number;
  searchEngine: SearchEngineId;
  adblockEnabled: boolean;
  sidebarMode: boolean;
  bookmarksBarVisible: boolean;
}

export interface SerializedNavEntry {
  url: string;
  title: string;
}

export interface DiscardedTabState {
  url: string;
  title: string;
  favicon: string;
  scrollX: number;
  scrollY: number;
  navigationEntries: SerializedNavEntry[];
  navigationActiveIndex: number;
  discardedAt: number;
  freedMemoryMB: number;
}

export interface TabSnapshot {
  id: string;
  webContentsId: number | null;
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
  discardedAt: number | null;
  freedMemoryMB: number;
  blockedAdsCount: number;
  osPid: number | null;
  memoryMB: number;
  sharedProcessCount: number;
}

export interface ClosedTabEntry {
  url: string;
  title: string;
  favicon: string;
  closedAt: number;
  pinned: boolean;
}

export interface LayoutInsets {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

export interface WindowStateSnapshot {
  windowId: number;
  incognito: boolean;
  partition: string;
  activeTabId: string | null;
  isMaximized: boolean;
  tabs: TabSnapshot[];
  closedTabsCount: number;
  settings: BrowserSettings;
}

export interface ProcessMetricSummary {
  pid: number;
  type: string;
  name: string;
  memoryMB: number;
  peakMemoryMB: number;
  cpuPercent: number;
}

export interface TabMemorySummary {
  tabId: string;
  title: string;
  url: string;
  osPid: number | null;
  rawProcessMB: number;
  proportionalMB: number;
  sharedTabsCount: number;
  discarded: boolean;
  pinned: boolean;
  audible: boolean;
  hasUnsavedInput: boolean;
  freedMemoryMB: number;
}

export interface RamTelemetrySnapshot {
  timestamp: number;
  totalMB: number;
  chromeUiMB: number;
  mainProcessMB: number;
  gpuAndUtilityMB: number;
  tabsTotalMB: number;
  activeProcessCount: number;
  uniqueTabProcessCount: number;
  liveTabCount: number;
  cooledTabCount: number;
  estimatedSavedMB: number;
  v8MaxOldSpaceMB: number;
  processPerSiteEnabled: boolean;
  processes: ProcessMetricSummary[];
  tabs: TabMemorySummary[];
}

export interface CoolDownResult {
  cooledCount: number;
  freedMemoryMB: number;
  skippedPinned: number;
  skippedAudible: number;
  skippedDirtyForm: number;
}

export interface BookmarkEntry {
  id: string;
  title: string;
  url: string;
  favicon: string;
  createdAt: number;
}

export interface HistoryEntry {
  id: string;
  title: string;
  url: string;
  favicon: string;
  visitedAt: number;
}

export interface DownloadItemSnapshot {
  id: string;
  filename: string;
  url: string;
  savePath: string;
  receivedBytes: number;
  totalBytes: number;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  paused: boolean;
  startedAt: number;
  completedAt: number | null;
}

export interface ExtensionInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  manifestVersion: number;
  enabled: boolean;
  path: string;
  source: 'bundled' | 'unpacked' | 'crx' | 'webstore';
  permissions: string[];
  hostPermissions: string[];
  optionalPermissions: string[];
  hasBackgroundWorker: boolean;
  hasPopup: boolean;
  iconDataUrl: string | null;
}

export interface AdblockStatsSnapshot {
  enabled: boolean;
  totalBlocked: number;
  recentBlockedDomains: string[];
  filterRulesLoaded: boolean;
  engineSource: 'prebuilt-cached' | 'prebuilt-network' | 'builtin-rules';
}

export interface OvenChromeBridge {
  getInitialState: () => Promise<WindowStateSnapshot>;
  createTab: (url?: string, active?: boolean) => Promise<string>;
  selectTab: (tabId: string) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  reopenClosedTab: () => Promise<void>;
  togglePinTab: (tabId: string) => Promise<void>;
  toggleMuteTab: (tabId: string) => Promise<void>;
  coolDownTab: (tabId: string) => Promise<boolean>;
  coolDownAllBackground: () => Promise<CoolDownResult>;
  navigate: (input: string) => Promise<void>;
  goBack: () => Promise<void>;
  goForward: () => Promise<void>;
  reload: () => Promise<void>;
  stopLoading: () => Promise<void>;
  setLayoutInsets: (insets: LayoutInsets) => Promise<void>;
  setOverlayActive: (active: boolean) => Promise<void>;
  getRamTelemetry: () => Promise<RamTelemetrySnapshot>;
  updateSettings: (partial: Partial<BrowserSettings>) => Promise<BrowserSettings>;
  getBookmarks: () => Promise<BookmarkEntry[]>;
  toggleBookmark: (entry: { title: string; url: string; favicon?: string }) => Promise<{ added: boolean; bookmarks: BookmarkEntry[] }>;
  removeBookmark: (id: string) => Promise<BookmarkEntry[]>;
  getHistory: (query?: string) => Promise<HistoryEntry[]>;
  clearHistory: () => Promise<void>;
  getDownloads: () => Promise<DownloadItemSnapshot[]>;
  controlDownload: (id: string, action: 'pause' | 'resume' | 'cancel' | 'show' | 'clear-completed') => Promise<DownloadItemSnapshot[]>;
  getAdblockStats: () => Promise<AdblockStatsSnapshot>;
  toggleAdblock: (enabled: boolean) => Promise<AdblockStatsSnapshot>;
  getExtensions: () => Promise<ExtensionInfo[]>;
  openNewWindow: (incognito?: boolean) => Promise<void>;
  showBrowserMenu: (x?: number, y?: number) => Promise<void>;
  showTabContextMenu: (tabId: string) => Promise<void>;
  windowControl: (action: 'minimize' | 'maximize' | 'close') => Promise<void>;
  onWindowState: (cb: (state: WindowStateSnapshot) => void) => () => void;
  onRamTelemetry: (cb: (telemetry: RamTelemetrySnapshot) => void) => () => void;
  onDownloadsUpdated: (cb: (downloads: DownloadItemSnapshot[]) => void) => () => void;
  onAdblockStats: (cb: (stats: AdblockStatsSnapshot) => void) => () => void;
  onFocusOmnibox: (cb: () => void) => () => void;
  onOpenDrawer: (cb: (panel: 'ram' | 'downloads') => void) => () => void;
}

export interface OvenInternalBridge {
  getOverview: () => Promise<{
    settings: BrowserSettings;
    adblock: AdblockStatsSnapshot;
    ram: RamTelemetrySnapshot;
    bookmarks: BookmarkEntry[];
    recentHistory: HistoryEntry[];
  }>;
  navigateCurrentTab: (input: string) => Promise<void>;
  openTab: (url: string) => Promise<void>;
  getExtensions: () => Promise<ExtensionInfo[]>;
  loadUnpackedExtension: (dirPath?: string) => Promise<{ ok: boolean; error?: string; extension?: ExtensionInfo }>;
  installCrxExtension: (crxPath?: string) => Promise<{ ok: boolean; error?: string; extension?: ExtensionInfo }>;
  installWebStoreExtension: (idOrUrl: string) => Promise<{ ok: boolean; error?: string; extension?: ExtensionInfo }>;
  toggleExtension: (id: string, enabled: boolean) => Promise<{ ok: boolean; error?: string; extensions: ExtensionInfo[] }>;
  removeExtension: (id: string) => Promise<{ ok: boolean; extensions: ExtensionInfo[] }>;
  getHistory: (query?: string) => Promise<HistoryEntry[]>;
  deleteHistoryItem: (id: string) => Promise<HistoryEntry[]>;
  clearHistory: () => Promise<void>;
  updateSettings: (partial: Partial<BrowserSettings>) => Promise<BrowserSettings>;
}
