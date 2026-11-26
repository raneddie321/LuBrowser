import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const isWatch = process.argv.includes('--watch');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyStaticAssets() {
  ensureDir(path.join(distDir, 'renderer', 'styles'));
  ensureDir(path.join(distDir, 'renderer', 'pages'));

  const staticFiles = [
    ['renderer/index.html', 'dist/renderer/index.html'],
    ['renderer/styles/tokens.css', 'dist/renderer/styles/tokens.css'],
    ['renderer/styles/chrome.css', 'dist/renderer/styles/chrome.css'],
    ['renderer/pages/newtab.html', 'dist/renderer/pages/newtab.html'],
    ['renderer/pages/extensions.html', 'dist/renderer/pages/extensions.html'],
    ['renderer/pages/history.html', 'dist/renderer/pages/history.html'],
    ['renderer/pages/internal.css', 'dist/renderer/pages/internal.css'],
  ];

  for (const [srcRel, destRel] of staticFiles) {
    const src = path.join(rootDir, srcRel);
    const dest = path.join(rootDir, destRel);
    if (fs.existsSync(src)) {
      ensureDir(path.dirname(dest));
      fs.copyFileSync(src, dest);
    }
  }
}

async function run() {
  fs.rmSync(distDir, { recursive: true, force: true });
  ensureDir(distDir);

  const mainConfig = {
    entryPoints: [path.join(rootDir, 'main/index.ts')],
    outfile: path.join(distDir, 'main/index.js'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: true,
    external: [
      'electron',
      'electron-chrome-extensions',
      'electron-chrome-web-store',
      '@ghostery/adblocker-electron',
      '@ghostery/adblocker',
      'cross-fetch',
      'adm-zip',
    ],
  };

  const preloadConfig = {
    entryPoints: [
      path.join(rootDir, 'preload/chrome-preload.ts'),
      path.join(rootDir, 'preload/tab-preload.ts'),
      path.join(rootDir, 'preload/internal-preload.ts'),
    ],
    outdir: path.join(distDir, 'preload'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'es2022',
    sourcemap: true,
    external: ['electron'],
  };

  const rendererConfig = {
    entryPoints: {
      app: path.join(rootDir, 'renderer/app.ts'),
      'pages/newtab': path.join(rootDir, 'renderer/pages/newtab.ts'),
      'pages/extensions': path.join(rootDir, 'renderer/pages/extensions.ts'),
      'pages/history': path.join(rootDir, 'renderer/pages/history.ts'),
    },
    outdir: path.join(distDir, 'renderer'),
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    sourcemap: true,
    minify: !isWatch,
  };

  if (isWatch) {
    const ctxs = await Promise.all([
      esbuild.context(mainConfig),
      esbuild.context(preloadConfig),
      esbuild.context(rendererConfig),
    ]);
    copyStaticAssets();
    await Promise.all(ctxs.map((c) => c.watch()));
    console.log('[oven-build] Watching main, preload, and renderer...');
  } else {
    await Promise.all([
      esbuild.build(mainConfig),
      esbuild.build(preloadConfig),
      esbuild.build(rendererConfig),
    ]);
    copyStaticAssets();
    console.log('[oven-build] Build complete -> dist/');
  }
}

run().catch((err) => {
  console.error('[oven-build] Build failed:', err);
  process.exit(1);
});
