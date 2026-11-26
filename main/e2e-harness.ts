import { app } from 'electron';
import http from 'node:http';
import fs from 'node:fs';
import type { OvenAdblocker } from './adblocker';
import type { OvenCoolingScheduler } from './cooling-scheduler';
import type { OvenExtensionHost } from './extension-host';
import type { AppliedCoolingFlags } from './flags';
import type { OvenRamMonitor } from './ram-monitor';
import type { OvenStorage } from './storage';
import type { OvenWindowManager } from './window-manager';

export interface HarnessContext {
  flags: AppliedCoolingFlags;
  storage: OvenStorage;
  adblocker: OvenAdblocker;
  extensions: OvenExtensionHost;
  ramMonitor: OvenRamMonitor;
  coolingScheduler: OvenCoolingScheduler;
  windowManager: OvenWindowManager;
}

/**
 * Activated strictly when `OVEN_TEST_PORT` is set by `npm run test:e2e`.
 * Provides deterministic E2E verification against the live Electron main + renderer + WebContentsView runtime.
 */
export function startE2ETestHarness(port: number, ctx: HarnessContext): http.Server {
  const server = http.createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json; charset=utf-8');

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.from(chunk));
    }
    const bodyText = Buffer.concat(chunks).toString('utf-8');
    const body = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : {};

    try {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      const primary = ctx.windowManager.getPrimaryController();

      if (url.pathname === '/status') {
        res.end(
          JSON.stringify({
            ok: true,
            flags: ctx.flags,
            windowCount: ctx.windowManager.getAllControllers().length,
            windowState: primary?.getSnapshot() ?? null,
            ram: ctx.ramMonitor.sample(),
            adblock: ctx.adblocker.getStats(),
            extensions: ctx.extensions.getLoadedExtensionList(),
          })
        );
        return;
      }

      if (url.pathname === '/create-tab' && primary) {
        const tab = primary.createTab(String(body.url ?? 'oven://newtab'), body.active !== false);
        res.end(JSON.stringify({ ok: true, tabId: tab.id }));
        return;
      }

      if (url.pathname === '/select-tab' && primary) {
        primary.selectTab(String(body.tabId));
        res.end(JSON.stringify({ ok: true, windowState: primary.getSnapshot() }));
        return;
      }

      if (url.pathname === '/pin-tab' && primary) {
        primary.togglePinTab(String(body.tabId));
        res.end(JSON.stringify({ ok: true, windowState: primary.getSnapshot() }));
        return;
      }

      if (url.pathname === '/close-tab' && primary) {
        primary.closeTab(String(body.tabId));
        res.end(JSON.stringify({ ok: true, windowState: primary.getSnapshot() }));
        return;
      }

      if (url.pathname === '/reopen-closed-tab' && primary) {
        primary.reopenClosedTab();
        res.end(JSON.stringify({ ok: true, windowState: primary.getSnapshot() }));
        return;
      }

      if (url.pathname === '/cool-all' && primary) {
        const result = await primary.coolDownAllBackground();
        res.end(JSON.stringify({ ok: true, result, windowState: primary.getSnapshot(), ram: ctx.ramMonitor.sample() }));
        return;
      }

      if (url.pathname === '/tick-scheduler') {
        if (typeof body.idleCoolDownMinutes === 'number') {
          ctx.storage.updateSettings({ idleCoolDownMinutes: body.idleCoolDownMinutes });
        }
        const cooled = await ctx.coolingScheduler.tick();
        res.end(JSON.stringify({ ok: true, cooled, windowState: primary?.getSnapshot() ?? null }));
        return;
      }

      if (url.pathname === '/eval-in-tab' && primary) {
        const snap = primary.getSnapshot();
        const targetId = body.tabId ? String(body.tabId) : snap.activeTabId;
        const targetSnap = snap.tabs.find((t) => t.id === targetId);
        if (!targetSnap?.webContentsId) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Tab has no active WebContents' }));
          return;
        }
        const { webContents } = await import('electron');
        const wc = webContents.fromId(targetSnap.webContentsId);
        if (!wc) {
          res.statusCode = 404;
          res.end(JSON.stringify({ ok: false, error: 'WebContents not found' }));
          return;
        }
        const value = await wc.executeJavaScript(String(body.code ?? 'null'));
        res.end(JSON.stringify({ ok: true, value }));
        return;
      }

      if (url.pathname === '/eval-in-chrome' && primary) {
        const value = await primary.browserWindow.webContents.executeJavaScript(String(body.code ?? 'null'));
        res.end(JSON.stringify({ ok: true, value }));
        return;
      }

      if (url.pathname === '/load-unpacked') {
        const result = await ctx.extensions.loadUnpacked(String(body.path));
        res.end(JSON.stringify(result));
        return;
      }

      if (url.pathname === '/install-crx') {
        const result = await ctx.extensions.installCrx(String(body.path));
        res.end(JSON.stringify(result));
        return;
      }

      if (url.pathname === '/toggle-extension') {
        const result = await ctx.extensions.toggleExtension(String(body.id), Boolean(body.enabled));
        res.end(JSON.stringify(result));
        return;
      }

      if (url.pathname === '/open-incognito') {
        const incogCtrl = ctx.windowManager.createBrowserWindow({
          incognito: true,
          initialUrl: String(body.url ?? 'oven://newtab'),
        });
        res.end(JSON.stringify({ ok: true, snapshot: incogCtrl.getSnapshot() }));
        return;
      }

      if (url.pathname === '/screenshot' && primary) {
        const targetPath = String(body.path);
        const { nativeImage, webContents } = await import('electron');
        const chromeImg = await primary.browserWindow.capturePage();
        const chromeSize = chromeImg.getSize();
        const chromeBitmap = Buffer.from(chromeImg.toBitmap());

        const snap = primary.getSnapshot();
        const activeSnap = snap.tabs.find((t) => t.id === snap.activeTabId);
        const childViews = primary.browserWindow.contentView.children;

        if (activeSnap?.webContentsId && childViews.length > 0) {
          const wc = webContents.fromId(activeSnap.webContentsId);
          const activeView = childViews[0];
          if (wc && activeView) {
            const bounds = activeView.getBounds();
            const tabImg = await wc.capturePage();
            const tabResized = tabImg.resize({ width: bounds.width, height: bounds.height });
            const tabSize = tabResized.getSize();
            const tabBitmap = tabResized.toBitmap();

            for (let row = 0; row < tabSize.height; row++) {
              const destY = bounds.y + row;
              if (destY < 0 || destY >= chromeSize.height) continue;
              const copyWidth = Math.min(tabSize.width, chromeSize.width - bounds.x);
              if (copyWidth <= 0) continue;
              const srcStart = row * tabSize.width * 4;
              const srcEnd = srcStart + copyWidth * 4;
              const destStart = (destY * chromeSize.width + bounds.x) * 4;
              tabBitmap.copy(chromeBitmap, destStart, srcStart, srcEnd);
            }
          }
        }

        const composited = nativeImage.createFromBitmap(chromeBitmap, chromeSize);
        fs.writeFileSync(targetPath, composited.toPNG());
        res.end(JSON.stringify({ ok: true, path: targetPath, size: chromeSize }));
        return;
      }

      if (url.pathname === '/quit') {
        res.end(JSON.stringify({ ok: true }));
        setTimeout(() => app.quit(), 80);
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false, error: `Unknown route ${url.pathname}` }));
    } catch (err) {
      res.statusCode = 500;
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    }
  });

  server.listen(port, '127.0.0.1');
  return server;
}
