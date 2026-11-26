import { app } from 'electron';

export const V8_MAX_OLD_SPACE_MB = 512;

export interface AppliedCoolingFlags {
  processPerSite: boolean;
  v8MaxOldSpaceMB: number;
  switches: string[];
}

/**
 * Applies "The Oven Cooling System" Chromium command-line flags BEFORE `app.whenReady()`.
 *
 * Consolidates same-site renderers, caps per-isolate V8 old-space heap growth,
 * and disables background networking, crash reporting, and component update bloat.
 */
export function applyOvenCoolingFlags(): AppliedCoolingFlags {
  const switches: string[] = [];

  const append = (name: string, value?: string): void => {
    if (value !== undefined) {
      app.commandLine.appendSwitch(name, value);
      switches.push(`--${name}=${value}`);
    } else {
      app.commandLine.appendSwitch(name);
      switches.push(`--${name}`);
    }
  };

  // 1. Consolidate same-origin/same-site tabs into shared renderer processes
  append('process-per-site');

  // 2. Cap V8 heap old-generation size per renderer process at 512 MB
  append('js-flags', `--max-old-space-size=${V8_MAX_OLD_SPACE_MB} --expose-gc`);

  // 3. Disable unused telemetry, background networking, and Chrome updater bloat
  append('disable-background-networking');
  append('disable-breakpad');
  append('disable-component-update');

  // 4. Additional low-footprint Chromium switches that trim idle background memory
  append('disable-domain-reliability');
  append('disable-client-side-phishing-detection');
  append('disable-sync');
  append('disable-default-apps');
  append('disable-speech-api');
  append('metrics-recording-only');
  append('no-pings');

  // Optional escape hatch for restricted Linux container environments without userns;
  // kept OFF by default because Chrome MV3 extension service worker preloads require sandbox.
  if (process.env.OVEN_NO_SANDBOX === '1') {
    append('no-sandbox');
  }

  return {
    processPerSite: true,
    v8MaxOldSpaceMB: V8_MAX_OLD_SPACE_MB,
    switches,
  };
}
