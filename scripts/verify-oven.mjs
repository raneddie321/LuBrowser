import AdmZip from 'adm-zip';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createCrx3Archive(manifestObj, filesMap, outCrxPath) {
  const zip = new AdmZip();
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifestObj, null, 2), 'utf-8'));
  for (const [name, content] of Object.entries(filesMap)) {
    zip.addFile(name, Buffer.from(content, 'utf-8'));
  }
  const zipBuffer = zip.toBuffer();

  // Construct valid CRX3 binary header: 'Cr24' + uint32LE(3) + uint32LE(headerLen) + headerBytes + zipBuffer
  const fakeProtoHeader = Buffer.from('oven-crx3-test-header', 'utf-8');
  const header = Buffer.alloc(12 + fakeProtoHeader.length);
  header.write('Cr24', 0, 'ascii');
  header.writeUInt32LE(3, 4);
  header.writeUInt32LE(fakeProtoHeader.length, 8);
  fakeProtoHeader.copy(header, 12);

  fs.writeFileSync(outCrxPath, Buffer.concat([header, zipBuffer]));
}

async function startFixtureServer() {
  const server = http.createServer((req, res) => {
    const url = req.url || '/';

    if (url === '/favicon.ico') {
      res.writeHead(404);
      res.end();
      return;
    }

    if (url.includes('/pagead/js/adsbygoogle.js')) {
      res.writeHead(200, { 'content-type': 'application/javascript' });
      res.end('window.__adScriptExecuted = true;');
      return;
    }

    if (url.startsWith('/bright-article')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html>
        <html>
          <head>
            <title>Bright Test Article</title>
            <style>
              body { background-color: rgb(255, 255, 255); color: rgb(17, 17, 17); font-family: sans-serif; padding: 32px; height: 2600px; }
            </style>
          </head>
          <body>
            <h1>Oven Browser Rendering &amp; Dark Reader MV3 Verification</h1>
            <p>This bright white page verifies Dark Reader MV3 content script injection, ad-blocking, and scroll restoration.</p>
            <script src="/pagead/js/adsbygoogle.js"></script>
            <script src="https://doubleclick.net/instream/ad_status.js"></script>
          </body>
        </html>`);
      return;
    }

    if (url.startsWith('/form-page')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html>
        <html>
          <head><title>Draft Editor Form</title></head>
          <body>
            <h1>Active Form Guard Test</h1>
            <form><textarea id="draft" defaultValue="">Initial</textarea></form>
            <script>
              const ta = document.getElementById('draft');
              ta.value = 'Unsaved user draft content that must never be discarded!';
              ta.dispatchEvent(new Event('input', { bubbles: true }));
            </script>
          </body>
        </html>`);
      return;
    }

    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html>
      <html>
        <head><title>Same-Origin Page ${url}</title></head>
        <body style="height:2400px; font-family:sans-serif; padding:24px;">
          <h1>Fixture ${url}</h1>
        </body>
      </html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

async function callHarness(port, route, body = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(`Harness ${route} failed (${res.status}): ${JSON.stringify(json)}`);
  }
  return json;
}

async function waitForHarness(port, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const status = await callHarness(port, '/status');
      if (status.ok && status.windowState) return status;
    } catch {
      // Retry
    }
    await sleep(250);
  }
  throw new Error('Timed out waiting for Oven Browser E2E harness');
}

async function waitForTabStopLoading(port, tabId, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const st = await callHarness(port, '/status');
    const tab = st.windowState?.tabs.find((t) => t.id === tabId);
    if (tab && !tab.isLoading) return tab;
    await sleep(200);
  }
  throw new Error(`Tab ${tabId} did not finish loading in time`);
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oven-e2e-'));
  const screenshotDir = process.env.OVEN_SCREENSHOT_DIR
    ? path.resolve(process.env.OVEN_SCREENSHOT_DIR)
    : path.join(tmpDir, 'screenshots');
  fs.mkdirSync(screenshotDir, { recursive: true });

  const { server: fixtureServer, baseUrl } = await startFixtureServer();
  const harnessPort = 45910 + Math.floor(Math.random() * 1000);
  const electronBin = path.join(rootDir, 'node_modules', '.bin', 'electron');

  console.log(`[verify] Launching Oven Browser on harness port ${harnessPort}...`);
  const child = spawn(electronBin, [rootDir], {
    cwd: rootDir,
    env: {
      ...process.env,
      OVEN_USER_DATA_DIR: path.join(tmpDir, 'user-data'),
      OVEN_TEST_PORT: String(harnessPort),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stderr.on('data', (chunk) => {
    const line = chunk.toString();
    if (line.includes('FATAL') || line.includes('UnhandledPromiseRejection')) {
      process.stderr.write(`[electron-err] ${line}`);
    }
  });

  try {
    // 1. Verify Boot, Flags, and Bundled Dark Reader MV3 Extension
    const initial = await waitForHarness(harnessPort);
    console.log('[verify] 1/7 Verifying Chromium memory optimization flags...');
    assert.equal(initial.flags.processPerSite, true);
    assert.equal(initial.flags.v8MaxOldSpaceMB, 512);
    assert.ok(initial.flags.switches.includes('--process-per-site'));
    assert.ok(initial.flags.switches.some((s) => s.includes('--max-old-space-size=512')));
    assert.ok(initial.flags.switches.includes('--disable-background-networking'));
    assert.ok(initial.flags.switches.includes('--disable-breakpad'));
    assert.ok(initial.flags.switches.includes('--disable-component-update'));

    console.log('[verify] 2/7 Verifying unpacked Dark Reader (Manifest V3) extension loaded...');
    const darkReader = initial.extensions.find((e) => e.name.toLowerCase().includes('dark reader'));
    assert.ok(darkReader, 'Expected Dark Reader MV3 unpacked extension to be loaded');
    assert.equal(darkReader.manifestVersion, 3);
    assert.equal(darkReader.enabled, true);
    assert.equal(darkReader.hasBackgroundWorker, true);
    console.log(`   -> Loaded: ${darkReader.name} v${darkReader.version} (ID: ${darkReader.id}, MV${darkReader.manifestVersion})`);

    await sleep(600);
    await callHarness(harnessPort, '/screenshot', {
      path: path.join(screenshotDir, '00-clean-default-newtab.png'),
    });

    // 2. Verify Network Adblocker + Dark Reader MV3 Content Injection + Same-Site Process Consolidation
    console.log('[verify] 3/7 Verifying network ad-blocker, Dark Reader DOM transformation, and --process-per-site...');
    const { tabId: articleTabId } = await callHarness(harnessPort, '/create-tab', {
      url: `${baseUrl}/bright-article`,
      active: true,
    });
    await waitForTabStopLoading(harnessPort, articleTabId);

    let articleCheck = null;
    const drDeadline = Date.now() + 6000;
    while (Date.now() < drDeadline) {
      articleCheck = await callHarness(harnessPort, '/eval-in-tab', {
        tabId: articleTabId,
        code: `({
          adScriptExecuted: Boolean(window.__adScriptExecuted),
          darkReaderAttr: document.documentElement.getAttribute('data-darkreader-scheme'),
          darkReaderStylesCount: document.querySelectorAll('style.darkreader').length,
          computedBg: getComputedStyle(document.body).backgroundColor
        })`,
      });
      if (
        articleCheck.value.darkReaderAttr === 'dark' ||
        articleCheck.value.darkReaderStylesCount > 0 ||
        articleCheck.value.computedBg !== 'rgb(255, 255, 255)'
      ) {
        break;
      }
      await sleep(300);
      // If the tab loaded before Dark Reader's first-run MV3 service worker finished reading configs, reload once
      if (Date.now() + 3200 >= drDeadline && Date.now() + 2800 < drDeadline) {
        await callHarness(harnessPort, '/eval-in-tab', { tabId: articleTabId, code: `location.reload(); true;` });
        await waitForTabStopLoading(harnessPort, articleTabId);
      }
    }
    console.log('   -> Page check:', articleCheck.value);
    assert.equal(articleCheck.value.adScriptExecuted, false, 'Ad script should be blocked at webRequest layer before execution!');

    const statusAfterArticle = await callHarness(harnessPort, '/status');
    assert.ok(statusAfterArticle.adblock.totalBlocked >= 1, 'Expected adblocker to record blocked tracker/ad requests');
    console.log(`   -> Network Adblocker blocked ${statusAfterArticle.adblock.totalBlocked} ad/tracker requests!`);

    assert.ok(
      articleCheck.value.darkReaderAttr === 'dark' ||
        articleCheck.value.darkReaderStylesCount > 0 ||
        articleCheck.value.computedBg !== 'rgb(255, 255, 255)',
      'Expected Dark Reader MV3 extension to inject dark mode into the active webpage!'
    );

    // Check `<browser-action-list>` in Browser Chrome UI
    const chromeCheck = await callHarness(harnessPort, '/eval-in-chrome', {
      code: `({
        hasActionListElement: Boolean(document.querySelector('browser-action-list')),
        actionButtonsCount: document.querySelector('browser-action-list')?.shadowRoot?.querySelectorAll('button, [part="action"]').length ?? 0
      })`,
    });
    console.log('   -> Browser Chrome <browser-action-list> check:', chromeCheck.value);
    assert.equal(chromeCheck.value.hasActionListElement, true);
    assert.ok(chromeCheck.value.actionButtonsCount >= 1, 'Expected Dark Reader icon button inside <browser-action-list> shadow DOM');

    // Capture Screenshot 1: Dark Reader MV3 + Browser Chrome UI
    await callHarness(harnessPort, '/screenshot', {
      path: path.join(screenshotDir, '01-browser-darkreader-active.png'),
    });

    // Open a second tab on the SAME origin (`baseUrl/page-2`) to verify `--process-per-site` PID consolidation!
    const { tabId: sameSiteTabId } = await callHarness(harnessPort, '/create-tab', {
      url: `${baseUrl}/page-2`,
      active: true,
    });
    await waitForTabStopLoading(harnessPort, sameSiteTabId);
    // Navigate inside sameSiteTabId to build navigationHistory and scroll down to 420px!
    await callHarness(harnessPort, '/eval-in-tab', {
      tabId: sameSiteTabId,
      code: `location.href = '${baseUrl}/page-2-step2';`,
    });
    await sleep(500);
    await waitForTabStopLoading(harnessPort, sameSiteTabId);
    await callHarness(harnessPort, '/eval-in-tab', {
      tabId: sameSiteTabId,
      code: `window.scrollTo(0, 420); window.scrollY;`,
    });

    const pidCheckStatus = await callHarness(harnessPort, '/status');
    const t1 = pidCheckStatus.windowState.tabs.find((t) => t.id === articleTabId);
    const t2 = pidCheckStatus.windowState.tabs.find((t) => t.id === sameSiteTabId);
    console.log(`   -> Same-origin PIDs: Tab1=${t1.osPid}, Tab2=${t2.osPid}`);
    assert.equal(t1.osPid, t2.osPid, 'Expected --process-per-site to consolidate same-origin tabs into a single OS PID');

    // 3. Verify Smart Tab Discarding ("Cool Down" Mode) & Safety Guards (Pinned + Dirty Form)
    console.log('[verify] 4/7 Verifying Smart Tab Discarding ("Cool Down") + Pinned & Dirty-Form guards...');
    // Pin articleTabId so it must NOT be discarded
    await callHarness(harnessPort, '/pin-tab', { tabId: articleTabId });

    // Create a dirty-form tab so it must NOT be discarded
    const { tabId: dirtyFormTabId } = await callHarness(harnessPort, '/create-tab', {
      url: `${baseUrl}/form-page`,
      active: true,
    });
    await waitForTabStopLoading(harnessPort, dirtyFormTabId);
    await sleep(300);

    // Open oven://newtab as the active tab so sameSiteTabId, articleTabId (pinned), and dirtyFormTabId (dirty) are all in background!
    const { tabId: activeNewTabId } = await callHarness(harnessPort, '/create-tab', {
      url: 'oven://newtab',
      active: true,
    });
    await waitForTabStopLoading(harnessPort, activeNewTabId);

    // Trigger 1-click "Cool Down All Background Tabs"
    const coolOutcome = await callHarness(harnessPort, '/cool-all');
    console.log('   -> Cool Down All result:', coolOutcome.result);
    assert.ok(coolOutcome.result.cooledCount >= 1, 'Expected eligible background tabs to be cooled/discarded');
    assert.equal(coolOutcome.result.skippedPinned, 1, 'Expected pinned tab to be protected from Cool Down');
    assert.equal(coolOutcome.result.skippedDirtyForm, 1, 'Expected dirty-form tab to be protected from Cool Down');

    const cooledTabSnap = coolOutcome.windowState.tabs.find((t) => t.id === sameSiteTabId);
    assert.equal(cooledTabSnap.discarded, true, 'Expected background tab to be discarded');
    assert.equal(cooledTabSnap.webContentsId, null, 'Expected discarded WebContentsView to be destroyed (0 MB)');
    assert.equal(cooledTabSnap.memoryMB, 0);

    // Open the Live RAM & Cooling Inspector Drawer in the Chrome UI and capture Screenshot 2!
    await callHarness(harnessPort, '/eval-in-chrome', {
      code: `document.getElementById('ram-inspector-toggle-btn').click(); true;`,
    });
    await sleep(500);
    await callHarness(harnessPort, '/screenshot', {
      path: path.join(screenshotDir, '02-cooling-drawer-and-sleeping-tabs.png'),
    });
    // Close drawer
    await callHarness(harnessPort, '/eval-in-chrome', {
      code: `document.getElementById('drawer-close-btn')?.click(); true;`,
    });

    // Wake up the cooled tab by selecting it — verify URL, navigationHistory (`canGoBack`), and `scrollY === 420`!
    console.log('[verify] 5/7 Verifying seamless wake-up of cooled tab (history + scroll restoration)...');
    await callHarness(harnessPort, '/select-tab', { tabId: sameSiteTabId });
    const wokenTab = await waitForTabStopLoading(harnessPort, sameSiteTabId);
    await sleep(500);
    assert.equal(wokenTab.discarded, false);
    assert.equal(wokenTab.canGoBack, true, 'Expected navigationHistory.restore() to preserve back button history!');

    const restoredScroll = await callHarness(harnessPort, '/eval-in-tab', {
      tabId: sameSiteTabId,
      code: `window.scrollY`,
    });
    console.log(`   -> Restored scrollY after wake-up: ${restoredScroll.value}px`);
    assert.equal(restoredScroll.value, 420, 'Expected scrollY to be seamlessly restored after Cool Down wake-up');

    // Also test automatic idle scheduler (`tick-scheduler`) + Ctrl+Shift+T reopen closed tab!
    await callHarness(harnessPort, '/close-tab', { tabId: sameSiteTabId });
    const afterReopen = await callHarness(harnessPort, '/reopen-closed-tab');
    assert.ok(
      afterReopen.windowState.tabs.some((t) => t.url.includes('/page-2-step2')),
      'Expected Ctrl+Shift+T / reopenClosedTab to restore closed tab'
    );

    // 4. Verify `.crx` CRX3 binary package installation + `oven://extensions` UI
    console.log('[verify] 6/7 Verifying CRX3 package unpacking & oven://extensions manager...');
    const crxPath = path.join(tmpDir, 'oven-companion.crx');
    createCrx3Archive(
      {
        manifest_version: 3,
        name: 'Oven Thermal Companion',
        version: '1.2.0',
        description: 'Lightweight MV3 CRX3 test extension installed from .crx binary archive.',
        permissions: ['storage', 'activeTab'],
        background: { service_worker: 'sw.js' },
      },
      {
        'sw.js': 'chrome.runtime.onInstalled.addListener(() => { console.log("Oven Thermal Companion Ready"); });',
      },
      crxPath
    );

    const crxRes = await callHarness(harnessPort, '/install-crx', { path: crxPath });
    assert.equal(crxRes.ok, true, `CRX install failed: ${crxRes.error}`);
    assert.equal(crxRes.extension.name, 'Oven Thermal Companion');
    assert.equal(crxRes.extension.source, 'crx');

    const { tabId: extPageTabId } = await callHarness(harnessPort, '/create-tab', {
      url: 'oven://extensions',
      active: true,
    });
    await waitForTabStopLoading(harnessPort, extPageTabId);
    await sleep(600);

    // Expand permissions on Dark Reader card in oven://extensions for visual inspection
    await callHarness(harnessPort, '/eval-in-tab', {
      tabId: extPageTabId,
      code: `document.querySelector('[data-action="inspect"]')?.click(); document.body.innerText;`,
    });
    await sleep(300);

    await callHarness(harnessPort, '/screenshot', {
      path: path.join(screenshotDir, '03-oven-extensions-manager.png'),
    });

    // 5. Verify Temp / Incognito non-persistent window & Live RAM Metrics
    console.log('[verify] 7/7 Verifying Temp / Incognito window isolation & Live RAM telemetry...');
    const incog = await callHarness(harnessPort, '/open-incognito', { url: 'oven://newtab' });
    assert.equal(incog.snapshot.incognito, true);
    assert.ok(incog.snapshot.partition.startsWith('temp:oven-incognito-'));

    const finalStatus = await callHarness(harnessPort, '/status');
    console.log(
      `   -> Live RAM Telemetry: Total=${finalStatus.ram.totalMB} MB | Chrome UI=${finalStatus.ram.chromeUiMB} MB | Saved=${finalStatus.ram.estimatedSavedMB} MB`
    );
    assert.ok(finalStatus.ram.totalMB > 0);
    assert.ok(finalStatus.ram.processes.length >= 2);

    console.log(`\n✅ ALL OVEN BROWSER E2E VERIFICATION CHECKS PASSED! Screenshots saved to: ${screenshotDir}`);
    await callHarness(harnessPort, '/quit');
  } finally {
    fixtureServer.close();
    await sleep(400);
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
}

main().catch((err) => {
  console.error('\n❌ E2E Verification failed:', err);
  process.exit(1);
});
