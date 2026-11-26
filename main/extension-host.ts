import AdmZip from 'adm-zip';
import {
  dialog,
  session,
  type BaseWindow,
  type Extension,
  type Session,
  type WebContents,
} from 'electron';
import { ElectronChromeExtensions } from 'electron-chrome-extensions';
import { installChromeWebStore, installExtension } from 'electron-chrome-web-store';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OvenStorage, PersistedExtensionRecord } from './storage';
import type { ExtensionInfo } from './types';

interface ExtensionHostCallbacks {
  createTab: (details: chrome.tabs.CreateProperties) => Promise<[WebContents, BaseWindow]>;
  selectTab: (tab: WebContents, win: BaseWindow) => void;
  removeTab: (tab: WebContents, win: BaseWindow) => void;
  getTabExtraDetails: (tab: WebContents) => { discarded: boolean; pinned: boolean; audible: boolean; muted: boolean } | null;
}

interface RawManifest {
  name?: string;
  version?: string;
  description?: string;
  manifest_version?: number;
  default_locale?: string;
  permissions?: string[];
  host_permissions?: string[];
  optional_permissions?: string[];
  background?: {
    service_worker?: string;
    scripts?: string[];
  };
  action?: {
    default_popup?: string;
    default_icon?: string | Record<string, string>;
  };
  browser_action?: {
    default_popup?: string;
    default_icon?: string | Record<string, string>;
  };
  icons?: Record<string, string>;
}

/**
 * Strips CRX2 or CRX3 binary headers (`Cr24` magic bytes) to locate the embedded ZIP payload,
 * or accepts raw ZIP bytes directly, and extracts the extension into `destDir`.
 */
export function extractCrxBufferToDir(buffer: Buffer, destDir: string): string {
  let zipOffset = 0;

  if (buffer.length < 16) {
    throw new Error('Invalid .crx archive: file is too small.');
  }

  const magic = buffer.subarray(0, 4).toString('ascii');
  if (magic === 'Cr24') {
    const version = buffer.readUInt32LE(4);
    if (version === 3) {
      const headerLength = buffer.readUInt32LE(8);
      zipOffset = 12 + headerLength;
    } else if (version === 2) {
      const pubKeyLength = buffer.readUInt32LE(8);
      const sigLength = buffer.readUInt32LE(12);
      zipOffset = 16 + pubKeyLength + sigLength;
    } else {
      throw new Error(`Unsupported CRX header version: ${version}`);
    }
  } else if (buffer[0] === 0x50 && buffer[1] === 0x4b) {
    // Standard PKZIP archive
    zipOffset = 0;
  } else {
    throw new Error('Unrecognized extension package format (expected CRX2, CRX3, or ZIP).');
  }

  if (zipOffset >= buffer.length) {
    throw new Error('Corrupted .crx header: payload offset exceeds file size.');
  }

  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });

  const zipPayload = buffer.subarray(zipOffset);
  const zip = new AdmZip(zipPayload);
  zip.extractAllTo(destDir, true);

  // Locate manifest.json either at root or single nested directory
  if (fs.existsSync(path.join(destDir, 'manifest.json'))) {
    return destDir;
  }

  const entries = fs.readdirSync(destDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  if (entries.length === 1) {
    const nested = path.join(destDir, entries[0].name);
    if (fs.existsSync(path.join(nested, 'manifest.json'))) {
      return nested;
    }
  }

  throw new Error('Extracted .crx archive does not contain a valid manifest.json.');
}

export class OvenExtensionHost {
  private readonly targetSession: Session;
  private readonly storage: OvenStorage;
  private readonly unpackedCrxRoot: string;
  private readonly bundledExtensionsDir: string;
  private chromeExtensions!: ElectronChromeExtensions;

  constructor(storage: OvenStorage, bundledExtensionsDir: string) {
    this.targetSession = session.defaultSession;
    this.storage = storage;
    this.bundledExtensionsDir = bundledExtensionsDir;
    this.unpackedCrxRoot = path.join(storage.getBaseDir(), 'crx-extensions');
    fs.mkdirSync(this.unpackedCrxRoot, { recursive: true });
  }

  public async initialize(callbacks: ExtensionHostCallbacks): Promise<void> {
    ElectronChromeExtensions.handleCRXProtocol(this.targetSession);

    this.chromeExtensions = new ElectronChromeExtensions({
      session: this.targetSession,
      createTab: async (details) => callbacks.createTab(details),
      selectTab: (tab, win) => callbacks.selectTab(tab, win),
      removeTab: (tab, win) => callbacks.removeTab(tab, win),
      assignTabDetails: (details, tab) => {
        const extra = callbacks.getTabExtraDetails(tab);
        if (extra) {
          details.discarded = extra.discarded;
          details.pinned = extra.pinned;
          details.audible = extra.audible;
          if (details.mutedInfo) {
            details.mutedInfo.muted = extra.muted;
          }
        }
      },
    });

    // Enable Chrome Web Store integration (non-fatal if offline)
    try {
      await installChromeWebStore({
        session: this.targetSession,
        autoUpdate: false,
        loadExtensions: true,
      });
    } catch {
      // Non-fatal in offline/sandboxed runs
    }

    await this.restorePersistedAndBundledExtensions();
  }

  public addTab(webContents: WebContents, win: BaseWindow, incognito: boolean): void {
    // Chrome extensions in Electron operate on persistent sessions only
    if (incognito) return;
    try {
      this.chromeExtensions.addTab(webContents, win);
    } catch {
      // Ignore if already tracked or closing
    }
  }

  public selectTab(webContents: WebContents, incognito: boolean): void {
    if (incognito) return;
    try {
      this.chromeExtensions.selectTab(webContents);
    } catch {
      // Ignore transient errors during tab switches
    }
  }

  public removeTab(webContents: WebContents, incognito: boolean): void {
    if (incognito) return;
    try {
      this.chromeExtensions.removeTab(webContents);
    } catch {
      // Ignore if already removed
    }
  }

  public getLoadedExtensionList(): ExtensionInfo[] {
    const loadedById = new Map<string, Extension>();
    const loadedByPath = new Map<string, Extension>();

    for (const ext of this.targetSession.extensions.getAllExtensions()) {
      loadedById.set(ext.id, ext);
      loadedByPath.set(path.resolve(ext.path), ext);
    }

    const records = this.storage.getExtensionRecords();
    const results: ExtensionInfo[] = [];
    const seenPaths = new Set<string>();

    for (const rec of records) {
      const resolvedPath = path.resolve(rec.path);
      if (!fs.existsSync(path.join(resolvedPath, 'manifest.json'))) {
        continue;
      }
      seenPaths.add(resolvedPath);
      const activeExt = loadedById.get(rec.id) ?? loadedByPath.get(resolvedPath);
      results.push(this.buildExtensionInfo(resolvedPath, rec.id, Boolean(activeExt), rec.source, activeExt));
    }

    // Include any extensions loaded via Chrome Web Store that aren't in storage yet
    for (const ext of loadedById.values()) {
      const resolvedPath = path.resolve(ext.path);
      if (!seenPaths.has(resolvedPath)) {
        seenPaths.add(resolvedPath);
        results.push(this.buildExtensionInfo(resolvedPath, ext.id, true, 'webstore', ext));
      }
    }

    return results;
  }

  public async loadUnpacked(dirPath?: string, parentWindow?: BaseWindow): Promise<{
    ok: boolean;
    error?: string;
    extension?: ExtensionInfo;
  }> {
    let targetDir = dirPath?.trim();
    if (!targetDir) {
      const dialogOpts: Electron.OpenDialogOptions = {
        title: 'Load Unpacked Chrome Extension (Select Folder with manifest.json)',
        properties: ['openDirectory'],
      };
      const picked = parentWindow
        ? await dialog.showOpenDialog(parentWindow as Electron.BrowserWindow, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);
      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: false, error: 'Selection cancelled.' };
      }
      targetDir = picked.filePaths[0];
    }

    const resolvedDir = path.resolve(targetDir);
    const manifestPath = path.join(resolvedDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      return { ok: false, error: `No manifest.json found in ${resolvedDir}` };
    }

    try {
      const loaded = await this.targetSession.extensions.loadExtension(resolvedDir, {
        allowFileAccess: true,
      });
      await this.ensureServiceWorkerStarted(loaded);
      const record: PersistedExtensionRecord = {
        id: loaded.id,
        path: resolvedDir,
        enabled: true,
        source: 'unpacked',
        installedAt: Date.now(),
      };
      this.storage.upsertExtensionRecord(record);
      return {
        ok: true,
        extension: this.buildExtensionInfo(resolvedDir, loaded.id, true, 'unpacked', loaded),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async installCrx(crxPath?: string, parentWindow?: BaseWindow): Promise<{
    ok: boolean;
    error?: string;
    extension?: ExtensionInfo;
  }> {
    let selectedFile = crxPath?.trim();
    if (!selectedFile) {
      const dialogOpts: Electron.OpenDialogOptions = {
        title: 'Install Chrome Extension Package (.crx or .zip)',
        filters: [
          { name: 'Chrome Extension Package', extensions: ['crx', 'zip'] },
        ],
        properties: ['openFile'],
      };
      const picked = parentWindow
        ? await dialog.showOpenDialog(parentWindow as Electron.BrowserWindow, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);
      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: false, error: 'Selection cancelled.' };
      }
      selectedFile = picked.filePaths[0];
    }

    try {
      const rawBytes = fs.readFileSync(selectedFile);
      const slug = `${path.basename(selectedFile, path.extname(selectedFile))}-${crypto
        .createHash('sha1')
        .update(rawBytes)
        .digest('hex')
        .slice(0, 8)}`;
      const destDir = path.join(this.unpackedCrxRoot, slug);
      const manifestRoot = extractCrxBufferToDir(rawBytes, destDir);

      const loaded = await this.targetSession.extensions.loadExtension(manifestRoot, {
        allowFileAccess: true,
      });
      await this.ensureServiceWorkerStarted(loaded);

      const record: PersistedExtensionRecord = {
        id: loaded.id,
        path: manifestRoot,
        enabled: true,
        source: 'crx',
        installedAt: Date.now(),
      };
      this.storage.upsertExtensionRecord(record);

      return {
        ok: true,
        extension: this.buildExtensionInfo(manifestRoot, loaded.id, true, 'crx', loaded),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async installFromWebStore(idOrUrl: string): Promise<{
    ok: boolean;
    error?: string;
    extension?: ExtensionInfo;
  }> {
    const trimmed = idOrUrl.trim();
    const idMatch = trimmed.match(/([a-p]{32})/i);
    if (!idMatch) {
      return {
        ok: false,
        error: 'Provide a valid 32-character Chrome Web Store extension ID or Web Store URL.',
      };
    }
    const extId = idMatch[1].toLowerCase();
    try {
      const ext = await installExtension(extId, {
        session: this.targetSession,
        loadExtensionOptions: { allowFileAccess: true },
      });
      if (!ext) {
        return { ok: false, error: 'Chrome Web Store returned no extension package.' };
      }
      await this.ensureServiceWorkerStarted(ext);
      this.storage.upsertExtensionRecord({
        id: ext.id,
        path: path.resolve(ext.path),
        enabled: true,
        source: 'webstore',
        installedAt: Date.now(),
      });
      return {
        ok: true,
        extension: this.buildExtensionInfo(path.resolve(ext.path), ext.id, true, 'webstore', ext),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async toggleExtension(id: string, enabled: boolean): Promise<{
    ok: boolean;
    error?: string;
    extensions: ExtensionInfo[];
  }> {
    const records = this.storage.getExtensionRecords();
    const record = records.find((r) => r.id === id);

    try {
      if (enabled) {
        if (!record) {
          return { ok: false, error: 'Extension record not found.', extensions: this.getLoadedExtensionList() };
        }
        const loaded = await this.targetSession.extensions.loadExtension(record.path, {
          allowFileAccess: true,
        });
        await this.ensureServiceWorkerStarted(loaded);
        this.storage.upsertExtensionRecord({
          ...record,
          id: loaded.id,
          enabled: true,
        });
      } else {
        const active = this.targetSession.extensions.getExtension(id);
        if (active) {
          if (!record) {
            this.storage.upsertExtensionRecord({
              id: active.id,
              path: path.resolve(active.path),
              enabled: false,
              source: 'webstore',
              installedAt: Date.now(),
            });
          }
          this.targetSession.extensions.removeExtension(id);
        }
        if (record) {
          this.storage.upsertExtensionRecord({
            ...record,
            enabled: false,
          });
        }
      }
      return { ok: true, extensions: this.getLoadedExtensionList() };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        extensions: this.getLoadedExtensionList(),
      };
    }
  }

  public removeExtension(id: string): { ok: boolean; extensions: ExtensionInfo[] } {
    const records = this.storage.getExtensionRecords();
    const record = records.find((r) => r.id === id);
    const active = this.targetSession.extensions.getExtension(id);
    if (active) {
      try {
        this.targetSession.extensions.removeExtension(id);
      } catch {
        // Ignore if already unloaded
      }
    }
    if (record) {
      this.storage.removeExtensionRecord(id);
      if (record.source === 'crx' && record.path.startsWith(this.unpackedCrxRoot)) {
        fs.rmSync(record.path, { recursive: true, force: true });
      }
    }
    return { ok: true, extensions: this.getLoadedExtensionList() };
  }

  private async ensureServiceWorkerStarted(ext: Extension): Promise<void> {
    const manifest = ext.manifest as RawManifest | undefined;
    if (!manifest?.background?.service_worker) {
      return;
    }
    try {
      await this.targetSession.serviceWorkers.startWorkerForScope(ext.url);
    } catch (err) {
      console.warn(`[oven-extensions] Failed starting MV3 service worker for ${ext.name}:`, err);
    }
  }

  private async restorePersistedAndBundledExtensions(): Promise<void> {
    const existingRecords = this.storage.getExtensionRecords();
    const knownPaths = new Set(existingRecords.map((r) => path.resolve(r.path)));

    // Auto-discover unpacked extensions placed in `<repo>/extensions/*` on first run
    if (fs.existsSync(this.bundledExtensionsDir)) {
      const entries = fs.readdirSync(this.bundledExtensionsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const candidateDir = path.resolve(this.bundledExtensionsDir, entry.name);
        if (fs.existsSync(path.join(candidateDir, 'manifest.json')) && !knownPaths.has(candidateDir)) {
          try {
            const loaded = await this.targetSession.extensions.loadExtension(candidateDir, {
              allowFileAccess: true,
            });
            await this.ensureServiceWorkerStarted(loaded);
            this.storage.upsertExtensionRecord({
              id: loaded.id,
              path: candidateDir,
              enabled: true,
              source: 'bundled',
              installedAt: Date.now(),
            });
            knownPaths.add(candidateDir);
          } catch (err) {
            console.warn(`[oven-extensions] Failed loading bundled extension ${candidateDir}:`, err);
          }
        }
      }
    }

    // Reload persisted enabled extensions
    for (const rec of this.storage.getExtensionRecords()) {
      if (!rec.enabled) continue;
      if (!fs.existsSync(path.join(rec.path, 'manifest.json'))) continue;
      const alreadyLoaded = this.targetSession.extensions
        .getAllExtensions()
        .some((e) => path.resolve(e.path) === path.resolve(rec.path));
      if (alreadyLoaded) continue;

      try {
        const loaded = await this.targetSession.extensions.loadExtension(rec.path, {
          allowFileAccess: true,
        });
        await this.ensureServiceWorkerStarted(loaded);
        if (loaded.id !== rec.id) {
          this.storage.upsertExtensionRecord({ ...rec, id: loaded.id });
        }
      } catch (err) {
        console.warn(`[oven-extensions] Failed restoring extension ${rec.path}:`, err);
      }
    }
  }

  private buildExtensionInfo(
    extDir: string,
    id: string,
    enabled: boolean,
    source: ExtensionInfo['source'],
    activeExt?: Extension
  ): ExtensionInfo {
    let manifest: RawManifest = {};
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf-8')) as RawManifest;
    } catch {
      // Fallback to activeExt.manifest if available
      manifest = (activeExt?.manifest as RawManifest | undefined) ?? {};
    }

    const localizedName = this.resolveI18nPlaceholder(extDir, manifest.name ?? activeExt?.name ?? path.basename(extDir), manifest.default_locale);
    const localizedDesc = this.resolveI18nPlaceholder(extDir, manifest.description ?? '', manifest.default_locale);

    return {
      id,
      name: localizedName,
      version: manifest.version ?? activeExt?.version ?? '0.0.0',
      description: localizedDesc,
      manifestVersion: manifest.manifest_version ?? 3,
      enabled,
      path: extDir,
      source,
      permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
      hostPermissions: Array.isArray(manifest.host_permissions) ? manifest.host_permissions : [],
      optionalPermissions: Array.isArray(manifest.optional_permissions) ? manifest.optional_permissions : [],
      hasBackgroundWorker: Boolean(manifest.background?.service_worker || manifest.background?.scripts?.length),
      hasPopup: Boolean(manifest.action?.default_popup || manifest.browser_action?.default_popup),
      iconDataUrl: this.readExtensionIconDataUrl(extDir, manifest),
    };
  }

  private resolveI18nPlaceholder(extDir: string, rawValue: string, defaultLocale?: string): string {
    const match = rawValue.match(/^__MSG_([A-Za-z0-9_@\-.]+)__$/);
    if (!match) return rawValue;
    const key = match[1];
    const localesToTry = ['en', 'en_US', defaultLocale].filter((v): v is string => Boolean(v));
    for (const locale of localesToTry) {
      const msgPath = path.join(extDir, '_locales', locale, 'messages.json');
      if (fs.existsSync(msgPath)) {
        try {
          const messages = JSON.parse(fs.readFileSync(msgPath, 'utf-8')) as Record<string, { message?: string }>;
          const found = messages[key]?.message ?? messages[key.toLowerCase()]?.message;
          if (found) return found;
        } catch {
          // Continue
        }
      }
    }
    return rawValue;
  }

  private readExtensionIconDataUrl(extDir: string, manifest: RawManifest): string | null {
    const candidates: string[] = [];
    if (manifest.icons) {
      for (const size of ['128', '64', '48', '32', '16']) {
        if (manifest.icons[size]) candidates.push(manifest.icons[size]);
      }
      candidates.push(...Object.values(manifest.icons));
    }
    const actionIcon = manifest.action?.default_icon ?? manifest.browser_action?.default_icon;
    if (typeof actionIcon === 'string') {
      candidates.push(actionIcon);
    } else if (actionIcon && typeof actionIcon === 'object') {
      candidates.push(...Object.values(actionIcon));
    }

    for (const rel of candidates) {
      const iconPath = path.join(extDir, rel);
      if (fs.existsSync(iconPath)) {
        try {
          const bytes = fs.readFileSync(iconPath);
          const ext = path.extname(iconPath).toLowerCase();
          const mime = ext === '.svg' ? 'image/svg+xml' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
          return `data:${mime};base64,${bytes.toString('base64')}`;
        } catch {
          // Try next icon
        }
      }
    }
    return null;
  }
}
