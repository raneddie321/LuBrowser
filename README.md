# Oven Browser

**Oven Browser** is a fast, lightweight, Chromium-based desktop browser built on modern Electron (`WebContentsView`), engineered for minimal RAM consumption ("The Oven Cooling System") and full Chrome Manifest V3 extension compatibility.

## Architecture Overview

```
LuBrowser/
├── main/
│   ├── index.ts              # Main entry point, Chromium CLI flags, scheme registration, IPC wiring
│   ├── flags.ts              # "The Oven Cooling System" Chromium & V8 heap flags
│   ├── window-manager.ts     # Multi-window & non-persistent Temp/Incognito session manager
│   ├── tab-controller.ts     # WebContentsView lifecycle, Smart Tab Discarding, history/scroll restore
│   ├── cooling-scheduler.ts  # Automatic background idle tab sleeping scheduler (default: 5 min)
│   ├── ram-monitor.ts        # Live app.getAppMetrics() telemetry & shared --process-per-site PID accounting
│   ├── adblocker.ts          # Network-level @ghostery/adblocker-electron + binary cache + EasyList rules
│   ├── extension-host.ts     # electron-chrome-extensions + CRX2/CRX3 unpacker + MV3 service worker boot
│   ├── storage.ts            # Persistent bookmarks, local history, settings, and extension registry
│   ├── download-manager.ts   # Session download tracking and pause/resume/cancel controls
│   ├── protocol.ts           # Privileged oven:// internal pages (newtab, extensions, history)
│   └── types.ts              # Strict shared TypeScript IPC and state contracts
├── preload/
│   ├── chrome-preload.ts     # Browser chrome preload (<browser-action-list> + window.oven bridge)
│   ├── tab-preload.ts        # Minimal tab preload (dirty form guard + oven:// origin-gated bridge)
│   └── internal-preload.ts   # Internal page API bridge factory
├── renderer/
│   ├── index.html            # Lightweight vanilla Web Components browser chrome shell (<30 KB JS)
│   ├── app.ts                # Chrome UI orchestrator, ResizeObserver inset sync, keyboard shortcuts
│   ├── components/           # <oven-tab-strip>, <oven-omnibox>, <oven-ram-gauge>, <oven-bookmarks-bar>, <oven-utility-drawer>
│   ├── pages/                # oven://newtab, oven://extensions, oven://history
│   └── styles/               # Cast-iron & warm amber/copper HSL design system
└── extensions/
    └── darkreader-mv3/       # Bundled unpacked Dark Reader (Manifest V3) Chrome extension
```

## Key Features

### 1. Aggressive RAM Optimization Engine ("The Oven Cooling System")
- **Chromium Command-Line Flags:**
  - `--process-per-site` consolidates same-origin tabs into shared renderer processes.
  - `--js-flags="--max-old-space-size=512 --expose-gc"` bounds per-renderer V8 heap growth.
  - `--disable-background-networking`, `--disable-breakpad`, `--disable-component-update`, and anti-telemetry flags eliminate background bloat.
- **Smart Tab Discarding ("Cool Down" Mode):**
  - Tracks tab `lastActiveAt` timestamps in the main process and automatically freezes/destroys idle background `WebContentsView` instances after a configurable idle timer (default: **5 minutes**).
  - Preserves `url`, `title`, `favicon`, `scrollX`/`scrollY`, and native Chromium `navigationHistory` in lightweight JSON metadata, seamlessly restoring full history and scroll offset on click.
  - **Safety Guards:** Never discards active tabs, pinned tabs, tabs playing audio (`isCurrentlyAudible()`), or tabs with unsaved form inputs / `beforeunload` handlers.
- **Network-Level Ad & Tracker Blocker:**
  - Integrates `@ghostery/adblocker-electron` on `session.webRequest` across both normal and Temp/Incognito sessions so heavy ad/tracker scripts are cancelled before allocating renderer memory.
- **Live RAM Monitor:**
  - Real-time total RAM, Browser Chrome UI footprint, and per-tab memory inspection backed by `app.getAppMetrics()`, complete with a one-click **"Cool Down All Background Tabs"** button.

### 2. Minimalist Chrome UI & Essential Utilities
- **Navigation & Tab Management:** Top horizontal tab strip or collapsible vertical sidebar toggle, pinned tabs, live audio mute toggles, dimmed frost indicators for cooled/sleeping tabs, and unified Omnibox (`Ctrl/Cmd+T`, `Ctrl/Cmd+W`, `Ctrl/Cmd+L`, `Ctrl/Cmd+Shift+T`, `Ctrl/Cmd+Shift+N`).
- **Extension Manager (`oven://extensions`):** Load unpacked Manifest V3 extensions, install `.crx` / `.zip` archives, install from Chrome Web Store IDs, toggle extensions on/off, and inspect declared permissions.
- **Browser Utilities:** Persistent bookmarks bar, searchable local browsing history (`oven://history`), live download manager drawer, and isolated non-persistent **Temp / Incognito** windows (`session.fromPartition()`).

## Getting Started

```bash
# Install dependencies
npm install

# Run strict TypeScript typecheck
npm run typecheck

# Build main, preload, and renderer bundles
npm run build

# Launch Oven Browser
npm start

# Run automated end-to-end Electron verification (headless Xvfb)
npm run test:e2e
```
