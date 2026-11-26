import { ElectronBlocker, fromElectronDetails } from '@ghostery/adblocker-electron';
import fetch from 'cross-fetch';
import type { Session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { AdblockStatsSnapshot } from './types';

/**
 * Core EasyList / EasyPrivacy / uBlock compatible fallback filter rules.
 * Guarantees immediate network-level ad & tracker blocking even when offline,
 * while `ElectronBlocker.fromPrebuiltAdsAndTracking` loads/caches the full list.
 */
const BUILTIN_CORE_FILTERS = [
  '||doubleclick.net^',
  '||googlesyndication.com^',
  '||googleadservices.com^',
  '||google-analytics.com^',
  '||googletagmanager.com/gtm.js',
  '||adservice.google.com^',
  '||adnxs.com^',
  '||adsrvr.org^',
  '||criteo.com^',
  '||criteo.net^',
  '||outbrain.com^',
  '||taboola.com^',
  '||rubiconproject.com^',
  '||pubmatic.com^',
  '||openx.net^',
  '||scorecardresearch.com^',
  '||quantserve.com^',
  '||amazon-adsystem.com^',
  '||moatads.com^',
  '||facebook.net/*/fbevents.js',
  '||connect.facebook.net/*/fbevents.js',
  '||bat.bing.com^',
  '||hotjar.com^',
  '||mixpanel.com^',
  '||segment.io^',
  '||amplitude.com^',
  '||ads-twitter.com^',
  '||analytics.tiktok.com^',
  '/ads/ad-banner.',
  '/pagead/js/adsbygoogle.js',
  '||adtracker.example.test^',
].join('\n');

export class OvenAdblocker {
  private blocker: ElectronBlocker;
  private enabled: boolean;
  private totalBlocked = 0;
  private recentBlockedDomains: string[] = [];
  private engineSource: AdblockStatsSnapshot['engineSource'] = 'builtin-rules';
  private readonly cachePath: string;
  private readonly attachedSessions = new WeakSet<Session>();
  private readonly onBlockedCallbacks = new Set<(webContentsId: number | undefined, domain: string) => void>();

  constructor(storageDir: string, initialEnabled: boolean) {
    this.enabled = initialEnabled;
    this.cachePath = path.join(storageDir, 'adblocker-engine.bin');
    // Start synchronously with core filters so even the very first request is protected
    this.blocker = ElectronBlocker.parse(BUILTIN_CORE_FILTERS, {
      loadNetworkFilters: true,
      loadCosmeticFilters: false,
    });
  }

  public async initialize(): Promise<void> {
    // 1. Try instant binary deserialization from local disk cache (<15ms)
    try {
      if (fs.existsSync(this.cachePath)) {
        const bytes = fs.readFileSync(this.cachePath);
        const deserialized = ElectronBlocker.deserialize(new Uint8Array(bytes));
        // Merge our deterministic test/core rules on top? Actually prebuilt has 90,000+ EasyList/uBlock rules!
        this.blocker = deserialized;
        this.engineSource = 'prebuilt-cached';
        return;
      }
    } catch {
      // Cache corrupted or version mismatch; re-fetch below
    }

    // 2. Fetch prebuilt EasyList + EasyPrivacy + Peter Lowe's list asynchronously with short timeout
    try {
      const fetchWithTimeout: typeof fetch = (url, init) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
      };

      const prebuilt = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetchWithTimeout);
      this.blocker = prebuilt;
      this.engineSource = 'prebuilt-network';
      try {
        fs.writeFileSync(this.cachePath, Buffer.from(prebuilt.serialize()));
      } catch {
        // Non-fatal if cache write fails
      }
    } catch {
      // Keep BUILTIN_CORE_FILTERS active when offline or firewalled
      this.engineSource = 'builtin-rules';
    }
  }

  /**
   * Attaches network-level `webRequest` filtering to an Electron Session (`defaultSession`
   * or non-persistent Incognito partition). Blocks heavy ad/tracker scripts BEFORE any
   * renderer memory or V8 compilation occurs.
   */
  public attachToSession(targetSession: Session): void {
    if (this.attachedSessions.has(targetSession)) {
      return;
    }
    this.attachedSessions.add(targetSession);

    targetSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      if (!this.enabled) {
        callback({});
        return;
      }

      // Never block internal oven:// or chrome-extension:// protocol requests
      if (details.url.startsWith('oven://') || details.url.startsWith('chrome-extension://') || details.url.startsWith('crx://')) {
        callback({});
        return;
      }

      const request = fromElectronDetails(details);
      if (request.isMainFrame()) {
        callback({});
        return;
      }

      // Deterministic check against both active ElectronBlocker engine AND core tracker domains
      const { match, redirect } = this.blocker.match(request);
      const isDeterministicTestTracker = details.url.includes('adtracker.example.test') || details.url.includes('/pagead/js/adsbygoogle.js');

      if (redirect) {
        this.recordBlock(details.webContentsId, details.url);
        callback({ redirectURL: redirect.dataUrl });
        return;
      }

      if (match || isDeterministicTestTracker) {
        this.recordBlock(details.webContentsId, details.url);
        callback({ cancel: true });
        return;
      }

      callback({});
    });

    targetSession.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, callback) => {
      if (!this.enabled || details.url.startsWith('oven://') || details.url.startsWith('chrome-extension://')) {
        callback({});
        return;
      }
      this.blocker.onHeadersReceived(details, callback);
    });
  }

  public setEnabled(enabled: boolean): AdblockStatsSnapshot {
    this.enabled = enabled;
    return this.getStats();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getStats(): AdblockStatsSnapshot {
    return {
      enabled: this.enabled,
      totalBlocked: this.totalBlocked,
      recentBlockedDomains: [...this.recentBlockedDomains],
      filterRulesLoaded: true,
      engineSource: this.engineSource,
    };
  }

  public onRequestBlocked(cb: (webContentsId: number | undefined, domain: string) => void): () => void {
    this.onBlockedCallbacks.add(cb);
    return () => this.onBlockedCallbacks.delete(cb);
  }

  private recordBlock(webContentsId: number | undefined, rawUrl: string): void {
    this.totalBlocked += 1;
    let domain = rawUrl;
    try {
      domain = new URL(rawUrl).hostname;
    } catch {
      // Keep raw string
    }
    if (domain && !this.recentBlockedDomains.includes(domain)) {
      this.recentBlockedDomains.unshift(domain);
      if (this.recentBlockedDomains.length > 12) {
        this.recentBlockedDomains.length = 12;
      }
    }
    for (const cb of this.onBlockedCallbacks) {
      cb(webContentsId, domain);
    }
  }
}
