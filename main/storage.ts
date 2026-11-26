import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BookmarkEntry,
  BrowserSettings,
  HistoryEntry,
  SearchEngineId,
} from './types';

export interface PersistedExtensionRecord {
  id: string;
  path: string;
  enabled: boolean;
  source: 'bundled' | 'unpacked' | 'crx' | 'webstore';
  installedAt: number;
}

const DEFAULT_SETTINGS: BrowserSettings = {
  idleCoolDownMinutes: 5,
  searchEngine: 'duckduckgo',
  adblockEnabled: true,
  sidebarMode: false,
  bookmarksBarVisible: false,
};

const SEED_BOOKMARKS: BookmarkEntry[] = [
  {
    id: 'bm-github',
    title: 'GitHub',
    url: 'https://github.com/',
    favicon: 'https://github.githubassets.com/favicons/favicon-dark.svg',
    createdAt: 1,
  },
  {
    id: 'bm-youtube',
    title: 'YouTube',
    url: 'https://www.youtube.com/',
    favicon: 'https://www.youtube.com/favicon.ico',
    createdAt: 2,
  },
  {
    id: 'bm-wikipedia',
    title: 'Wikipedia',
    url: 'https://www.wikipedia.org/',
    favicon: 'https://www.wikipedia.org/static/favicon/wikipedia.ico',
    createdAt: 3,
  },
  {
    id: 'bm-mdn',
    title: 'MDN Docs',
    url: 'https://developer.mozilla.org/',
    favicon: 'https://developer.mozilla.org/favicon-48x48.png',
    createdAt: 4,
  },
  {
    id: 'bm-hn',
    title: 'Hacker News',
    url: 'https://news.ycombinator.com/',
    favicon: 'https://news.ycombinator.com/y18.svg',
    createdAt: 5,
  },
];

const MAX_HISTORY_ENTRIES = 2000;

export const SEARCH_ENGINES: Record<SearchEngineId, { name: string; buildUrl: (q: string) => string }> = {
  duckduckgo: {
    name: 'DuckDuckGo',
    buildUrl: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
  },
  google: {
    name: 'Google',
    buildUrl: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  },
  brave: {
    name: 'Brave Search',
    buildUrl: (q) => `https://search.brave.com/search?q=${encodeURIComponent(q)}`,
  },
  startpage: {
    name: 'Startpage',
    buildUrl: (q) => `https://www.startpage.com/do/dsearch?query=${encodeURIComponent(q)}`,
  },
};

export function resolveOmniboxInput(rawInput: string, engine: SearchEngineId): string {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return 'oven://newtab';
  }

  if (/^(oven|https?|file|data|about|chrome-extension):\/\//i.test(trimmed) || /^about:/i.test(trimmed)) {
    if (trimmed === 'oven://extensions/') return 'oven://extensions';
    if (trimmed === 'oven://newtab/') return 'oven://newtab';
    if (trimmed === 'oven://history/') return 'oven://history';
    return trimmed;
  }

  if (trimmed === 'oven:extensions') return 'oven://extensions';
  if (trimmed === 'oven:newtab') return 'oven://newtab';
  if (trimmed === 'oven:history') return 'oven://history';

  // Localhost or IPv4 with optional port
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/.*)?$/i.test(trimmed)) {
    return `http://${trimmed}`;
  }

  // Domain-like single token without spaces
  if (!/\s/.test(trimmed) && /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }

  return SEARCH_ENGINES[engine].buildUrl(trimmed);
}

export class OvenStorage {
  private readonly baseDir: string;
  private settings: BrowserSettings;
  private bookmarks: BookmarkEntry[];
  private history: HistoryEntry[];
  private extensions: PersistedExtensionRecord[];

  constructor(customDir?: string) {
    this.baseDir = customDir ?? path.join(app.getPath('userData'), 'oven-store');
    fs.mkdirSync(this.baseDir, { recursive: true });

    this.settings = this.readJson<BrowserSettings>('settings.json', DEFAULT_SETTINGS);
    this.bookmarks = this.readJson<BookmarkEntry[]>('bookmarks.json', SEED_BOOKMARKS);
    this.history = this.readJson<HistoryEntry[]>('history.json', []);
    this.extensions = this.readJson<PersistedExtensionRecord[]>('extensions-registry.json', []);
  }

  public getBaseDir(): string {
    return this.baseDir;
  }

  public getSettings(): BrowserSettings {
    return { ...this.settings };
  }

  public updateSettings(partial: Partial<BrowserSettings>): BrowserSettings {
    if (typeof partial.idleCoolDownMinutes === 'number' && Number.isFinite(partial.idleCoolDownMinutes)) {
      // Allow fractional minutes (e.g. 0.05 min = 3s for automated verification or power users) up to 240 min
      this.settings.idleCoolDownMinutes = Math.max(0.02, Math.min(240, partial.idleCoolDownMinutes));
    }
    if (partial.searchEngine && partial.searchEngine in SEARCH_ENGINES) {
      this.settings.searchEngine = partial.searchEngine;
    }
    if (typeof partial.adblockEnabled === 'boolean') {
      this.settings.adblockEnabled = partial.adblockEnabled;
    }
    if (typeof partial.sidebarMode === 'boolean') {
      this.settings.sidebarMode = partial.sidebarMode;
    }
    if (typeof partial.bookmarksBarVisible === 'boolean') {
      this.settings.bookmarksBarVisible = partial.bookmarksBarVisible;
    }
    this.writeJson('settings.json', this.settings);
    return this.getSettings();
  }

  public getBookmarks(): BookmarkEntry[] {
    return [...this.bookmarks];
  }

  public toggleBookmark(entry: { title: string; url: string; favicon?: string }): {
    added: boolean;
    bookmarks: BookmarkEntry[];
  } {
    const normalizedUrl = entry.url.trim();
    const existingIdx = this.bookmarks.findIndex((b) => b.url === normalizedUrl);
    if (existingIdx >= 0) {
      this.bookmarks.splice(existingIdx, 1);
      this.writeJson('bookmarks.json', this.bookmarks);
      return { added: false, bookmarks: this.getBookmarks() };
    }

    const newBookmark: BookmarkEntry = {
      id: `bm-${crypto.randomUUID().slice(0, 8)}`,
      title: entry.title.trim() || normalizedUrl,
      url: normalizedUrl,
      favicon: entry.favicon ?? '',
      createdAt: Date.now(),
    };
    this.bookmarks.push(newBookmark);
    this.writeJson('bookmarks.json', this.bookmarks);
    return { added: true, bookmarks: this.getBookmarks() };
  }

  public removeBookmark(id: string): BookmarkEntry[] {
    this.bookmarks = this.bookmarks.filter((b) => b.id !== id);
    this.writeJson('bookmarks.json', this.bookmarks);
    return this.getBookmarks();
  }

  public recordHistory(entry: { title: string; url: string; favicon?: string }): void {
    const url = entry.url.trim();
    if (!url || url === 'about:blank' || url.startsWith('oven://newtab')) {
      return;
    }
    // Deduplicate immediate repeat visits to the exact same URL within 15 seconds
    const latest = this.history[0];
    if (latest && latest.url === url && Date.now() - latest.visitedAt < 15_000) {
      if (entry.title && entry.title !== url) {
        latest.title = entry.title;
      }
      if (entry.favicon) {
        latest.favicon = entry.favicon;
      }
      this.writeJson('history.json', this.history);
      return;
    }

    const record: HistoryEntry = {
      id: `hist-${crypto.randomUUID().slice(0, 8)}`,
      title: entry.title.trim() || url,
      url,
      favicon: entry.favicon ?? '',
      visitedAt: Date.now(),
    };
    this.history.unshift(record);
    if (this.history.length > MAX_HISTORY_ENTRIES) {
      this.history.length = MAX_HISTORY_ENTRIES;
    }
    this.writeJson('history.json', this.history);
  }

  public getHistory(query?: string): HistoryEntry[] {
    const q = query?.trim().toLowerCase();
    if (!q) {
      return this.history.slice(0, 300);
    }
    return this.history
      .filter((h) => h.title.toLowerCase().includes(q) || h.url.toLowerCase().includes(q))
      .slice(0, 300);
  }

  public deleteHistoryItem(id: string): HistoryEntry[] {
    this.history = this.history.filter((h) => h.id !== id);
    this.writeJson('history.json', this.history);
    return this.getHistory();
  }

  public clearHistory(): void {
    this.history = [];
    this.writeJson('history.json', this.history);
  }

  public getExtensionRecords(): PersistedExtensionRecord[] {
    return [...this.extensions];
  }

  public upsertExtensionRecord(record: PersistedExtensionRecord): void {
    const idx = this.extensions.findIndex((e) => e.id === record.id || e.path === record.path);
    if (idx >= 0) {
      this.extensions[idx] = record;
    } else {
      this.extensions.push(record);
    }
    this.writeJson('extensions-registry.json', this.extensions);
  }

  public removeExtensionRecord(idOrPath: string): void {
    this.extensions = this.extensions.filter((e) => e.id !== idOrPath && e.path !== idOrPath);
    this.writeJson('extensions-registry.json', this.extensions);
  }

  private readJson<T>(filename: string, fallback: T): T {
    const fullPath = path.join(this.baseDir, filename);
    try {
      if (!fs.existsSync(fullPath)) {
        this.writeJson(filename, fallback);
        return structuredClone(fallback);
      }
      const raw = fs.readFileSync(fullPath, 'utf-8');
      return JSON.parse(raw) as T;
    } catch {
      return structuredClone(fallback);
    }
  }

  private writeJson<T>(filename: string, data: T): void {
    const fullPath = path.join(this.baseDir, filename);
    const tmpPath = `${fullPath}.tmp`;
    try {
      fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
      fs.renameSync(tmpPath, fullPath);
    } catch {
      // Ignore transient disk write failures
    }
  }
}
