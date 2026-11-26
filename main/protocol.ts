import { protocol, type Session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Must be called BEFORE `app.whenReady()` so `oven://` pages enjoy standard URL parsing,
 * secure context semantics, Fetch API access, and clean navigation history entries.
 */
export function registerOvenSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'oven',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
      },
    },
  ]);
}

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/**
 * Registers the `oven://` internal page protocol on the given Electron Session.
 * Supports:
 *   - `oven://newtab`
 *   - `oven://extensions`
 *   - `oven://history`
 *   - Static assets referenced from those pages (`oven://assets/...`)
 */
export function registerOvenProtocolForSession(targetSession: Session, distRendererDir: string): void {
  if (targetSession.protocol.isProtocolHandled('oven')) {
    return;
  }

  targetSession.protocol.handle('oven', (request) => {
    const parsed = new URL(request.url);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname;

    let resolvedFile: string | null = null;

    if (host === 'assets') {
      const safeRel = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
      resolvedFile = path.join(distRendererDir, safeRel);
    } else if (host === 'extensions') {
      if (pathname === '/' || pathname === '') {
        resolvedFile = path.join(distRendererDir, 'pages', 'extensions.html');
      } else {
        const safeRel = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
        resolvedFile = path.join(distRendererDir, 'pages', safeRel);
      }
    } else if (host === 'history') {
      if (pathname === '/' || pathname === '') {
        resolvedFile = path.join(distRendererDir, 'pages', 'history.html');
      } else {
        const safeRel = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
        resolvedFile = path.join(distRendererDir, 'pages', safeRel);
      }
    } else {
      // Default to `oven://newtab`
      if (pathname === '/' || pathname === '') {
        resolvedFile = path.join(distRendererDir, 'pages', 'newtab.html');
      } else {
        const safeRel = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
        resolvedFile = path.join(distRendererDir, 'pages', safeRel);
      }
    }

    // Prevent path traversal outside distRendererDir
    const normalizedRoot = path.resolve(distRendererDir);
    const normalizedTarget = resolvedFile ? path.resolve(resolvedFile) : '';
    if (!normalizedTarget.startsWith(normalizedRoot) || !fs.existsSync(normalizedTarget)) {
      return new Response('Not Found', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }

    const ext = path.extname(normalizedTarget).toLowerCase();
    const contentType = MIME_BY_EXT[ext] ?? 'application/octet-stream';
    const body = fs.readFileSync(normalizedTarget);

    return new Response(body, {
      status: 200,
      headers: {
        'content-type': contentType,
        'cache-control': 'no-store',
      },
    });
  });
}
