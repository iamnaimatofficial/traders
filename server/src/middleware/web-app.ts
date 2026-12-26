import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import express, { Router, type Request, type Response } from 'express';

/**
 * Serves the built web app (`client/dist`) from the API process.
 *
 * Only the Windows app turns this on (WEB_APP_DIR): on the shop's PC this one
 * process is the whole system. Deployments keep serving the files from Nginx or
 * Vercel. The rules below copy `deploy/nginx/naimat-traders.conf`, so the page
 * runs under the same caching and the same security headers either way.
 */

/** Paths the API owns. The page is never the answer for them, not even as a 404. */
const API_PATHS = /^\/(api|uploads)(\/|$)/;

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/** Where the staff map's pictures of streets come from. */
const MAP_ORIGIN = 'https://tiles.openfreemap.org';

const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=()';

/**
 * The SHA-256 of each inline `<script>`, as a CSP source.
 *
 * Production's policy is `script-src 'self'`, which blocks the theme boot script
 * that index.html carries inline (it must run before the first paint). Naming its
 * hash lets exactly that script run and nothing injected beside it. The browser
 * hashes the text after the HTML parser has turned CRLF and CR into LF, so the
 * hash is taken after the same normalisation; a checkout with Windows line
 * endings would otherwise produce a hash the browser never matches.
 */
function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    const text = (match[1] ?? '').replace(/\r\n?/g, '\n');
    hashes.push(`'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`);
  }
  return hashes;
}

/**
 * Production's page policy, word for word, with the page's own inline scripts allowed by hash.
 *
 * `mediaOrigin` is where product pictures live when they are kept in R2 (the origin
 * of R2_PUBLIC_URL). It is named in `img-src`, so the page may show them, and in
 * `connect-src`, so the service worker and the offline picture cache may fetch them
 * to keep a copy. Nothing else changes.
 */
export function contentSecurityPolicy(html: string, mediaOrigin?: string): string {
  const media = mediaOrigin ? ` ${mediaOrigin}` : '';
  return [
    "default-src 'self'",
    `script-src ${["'self'", ...inlineScriptHashes(html)].join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${media}`,
    "font-src 'self'",
    `connect-src 'self'${media} ${MAP_ORIGIN}`,
    "worker-src 'self'",
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

interface Page {
  mtimeMs: number;
  size: number;
  html: string;
  csp: string;
}

export function webApp(root: string, mediaOrigin?: string): Router {
  const indexFile = path.join(root, 'index.html');
  // Fails the start, like an unwritable upload folder does: a server that answers
  // every page with an error is worse than one that says what is missing.
  if (!existsSync(indexFile)) {
    throw new Error(
      `The web app is not built: ${indexFile} does not exist. Build it with "npm --prefix client run build", or unset WEB_APP_DIR.`,
    );
  }

  // Re-read when the file changes, so a rebuild is served without a restart and a
  // page from the previous build never points at files that are gone.
  let cached: Page | undefined;
  const currentPage = (): Page => {
    const stats = statSync(indexFile);
    if (!cached || cached.mtimeMs !== stats.mtimeMs || cached.size !== stats.size) {
      const html = readFileSync(indexFile, 'utf8');
      cached = { mtimeMs: stats.mtimeMs, size: stats.size, html, csp: contentSecurityPolicy(html, mediaOrigin) };
    }
    return cached;
  };

  const sendPage = (_req: Request, res: Response) => {
    let page: Page;
    try {
      page = currentPage();
    } catch {
      // Only between the two renames that swap a new build in.
      res.status(503).type('text/plain').send('The app is being updated. Reload in a moment.');
      return;
    }
    res.set({
      'Cache-Control': 'no-cache',
      'Content-Security-Policy': page.csp,
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': PERMISSIONS_POLICY,
    });
    res.type('html').send(page.html);
  };

  const router = Router();

  // Before the static files, so /index.html is never sent without its headers.
  router.get(['/', '/index.html'], sendPage);

  // Hashed names change whenever their content does, so a year is safe.
  router.use('/assets', express.static(path.join(root, 'assets'), { index: false, immutable: true, maxAge: ONE_YEAR_MS }));
  // A tab still open on an earlier build asks for chunks that are gone. The page in
  // their place would be parsed as JavaScript and fail confusingly; a 404 does not.
  router.use('/assets', (_req, res) => {
    res.status(404).type('text/plain').send('Not found');
  });

  // The service worker, icons, fonts and manifest keep their names across builds,
  // so the browser must check them every time.
  router.use(
    express.static(root, {
      index: false,
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );

  // Every other read is a route of the app itself (/sales/new, /customers/42).
  router.get('*', (req, res, next) => {
    if (API_PATHS.test(req.path)) {
      next();
      return;
    }
    sendPage(req, res);
  });

  return router;
}
