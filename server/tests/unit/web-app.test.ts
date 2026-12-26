import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contentSecurityPolicy, webApp } from '../../src/middleware/web-app.js';

/**
 * The built web app, served by the API itself (the Windows app).
 *
 * These pin the same rules the production Nginx site applies to the page
 * (deploy/nginx/naimat-traders.conf): hashed files cached for a year, the page
 * never cached, and the page's security headers, so the app behaves the same
 * whichever of the two serves it.
 */

const THEME_SCRIPT = "\r\n      (function () {\r\n        document.documentElement.classList.add('dark');\r\n      })();\r\n    ";

function pageWith(script: string, marker = 'first build'): string {
  return [
    '<!doctype html>',
    '<html lang="en">',
    `  <head><script>${script}</script><title>Naimat Traders</title></head>`,
    `  <body><div id="root">${marker}</div><script type="module" crossorigin src="/assets/index-abc123.js"></script></body>`,
    '</html>',
  ].join('\r\n');
}

/** What a browser hashes: the script's text after the HTML parser turned CRLF into LF. */
function browserHash(script: string): string {
  return `'sha256-${createHash('sha256').update(script.replace(/\r\n?/g, '\n'), 'utf8').digest('base64')}'`;
}

describe('serving the built web app', () => {
  let root: string;
  let app: Express;

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'naimat-web-app-'));
    mkdirSync(path.join(root, 'assets'));
    writeFileSync(path.join(root, 'index.html'), pageWith(THEME_SCRIPT));
    writeFileSync(path.join(root, 'assets', 'index-abc123.js'), 'console.log("app");');
    writeFileSync(path.join(root, 'sw.js'), 'self.addEventListener("fetch", () => {});');
    writeFileSync(path.join(root, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');

    app = express();
    // Stand-ins for what createApp mounts around it: the API before, its JSON 404 after.
    app.get('/api/health/live', (_req, res) => {
      res.json({ data: { status: 'ok' } });
    });
    app.use(webApp(root));
    app.use((_req, res) => {
      res.status(404).json({ error: { code: 'NOT_FOUND' } });
    });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('answers the root with the page, never cached, under the production security headers', async () => {
    const response = await request(app).get('/').expect(200);

    expect(response.headers['content-type']).toMatch(/text\/html/);
    expect(response.text).toContain('first build');
    expect(response.headers['cache-control']).toBe('no-cache');
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
    expect(response.headers['content-security-policy']).toBe(contentSecurityPolicy(pageWith(THEME_SCRIPT)));
  });

  it("lets the page's own inline theme script run, hashed the way the browser reads it", async () => {
    const response = await request(app).get('/').expect(200);
    const csp = response.headers['content-security-policy'] as string;

    expect(csp).toContain(`script-src 'self' ${browserHash(THEME_SCRIPT)};`);
    // Everything else is the production policy, word for word.
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("frame-src 'self' blob:");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-eval');
  });

  it('answers every client route, and /index.html itself, with the same page and headers', async () => {
    for (const route of ['/sales/new', '/customers/42/ledger', '/index.html']) {
      const response = await request(app).get(route).expect(200);
      expect(response.headers['content-type'], route).toMatch(/text\/html/);
      expect(response.text, route).toContain('first build');
      expect(response.headers['content-security-policy'], route).toContain('sha256-');
      expect(response.headers['cache-control'], route).toBe('no-cache');
    }
  });

  it('caches the hashed build files for a year', async () => {
    const response = await request(app).get('/assets/index-abc123.js').expect(200);

    expect(response.headers['content-type']).toMatch(/javascript/);
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('answers a missing build file with a plain 404, never with the page', async () => {
    // A tab still open on last week's build asks for chunks that are gone: the
    // page in their place would be parsed as JavaScript and fail confusingly.
    const response = await request(app).get('/assets/index-gone999.js').expect(404);

    expect(response.headers['content-type'] ?? '').not.toMatch(/text\/html/);
  });

  it('serves the service worker and the other root files without letting the browser keep them', async () => {
    const worker = await request(app).get('/sw.js').expect(200);
    expect(worker.headers['cache-control']).toBe('no-cache');

    const icon = await request(app).get('/favicon.svg').expect(200);
    expect(icon.headers['cache-control']).toBe('no-cache');
  });

  it('never answers for the API or the uploads, not even with the page', async () => {
    for (const route of ['/api/not-a-real-route', '/api', '/uploads/logo.png', '/uploads']) {
      const response = await request(app).get(route);
      expect(response.status, route).toBe(404);
      expect(response.headers['content-type'] ?? '', route).toMatch(/application\/json/);
    }
    // And the API itself is still reached.
    await request(app).get('/api/health/live').expect(200);
  });

  it('answers only reads with the page', async () => {
    const response = await request(app).post('/sales/new').send({ total: 100 });

    expect(response.status).toBe(404);
    expect(response.headers['content-type'] ?? '').not.toMatch(/text\/html/);
  });

  it('serves a rebuilt page without a restart', async () => {
    const page = path.join(root, 'index.html');
    writeFileSync(page, pageWith("console.log('new build');", 'second build'));
    // Some file systems keep a coarse modification time; move it on explicitly.
    const later = new Date(Date.now() + 5_000);
    utimesSync(page, later, later);

    const response = await request(app).get('/').expect(200);

    expect(response.text).toContain('second build');
    expect(response.headers['content-security-policy']).toContain(browserHash("console.log('new build');"));
  });

  it('refuses to start without a built page, and says which folder it looked in', () => {
    const empty = mkdtempSync(path.join(os.tmpdir(), 'naimat-web-app-empty-'));
    try {
      expect(() => webApp(empty)).toThrow(empty);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe('the page security policy', () => {
  it('hashes only inline scripts, not scripts loaded from a file', () => {
    const html = '<script src="/assets/a.js"></script><script type="module" crossorigin src="/assets/b.js"></script>';

    expect(contentSecurityPolicy(html)).toContain("script-src 'self';");
  });

  it('hashes each inline script once per script, in order', () => {
    const html = '<script>one()</script><p>text</p><script>\ntwo()\n</script>';

    expect(contentSecurityPolicy(html)).toContain(`script-src 'self' ${browserHash('one()')} ${browserHash('\ntwo()\n')};`);
  });
});

describe('the page policy when pictures live on a media domain', () => {
  const html = pageWith(THEME_SCRIPT);
  const MEDIA = 'https://media.example.test';

  it('is production\'s policy, unchanged, when there is no media domain', () => {
    const csp = contentSecurityPolicy(html);

    expect(csp).toContain("img-src 'self' data: blob:;");
    expect(csp).toContain("connect-src 'self' https://tiles.openfreemap.org; worker-src 'self';");
    // The staff map's streets are the one address outside the shop's own.
    expect(csp.match(/https:[^ ;]+/g)).toEqual(['https://tiles.openfreemap.org']);
  });

  it('lets the page show pictures from the media domain, and the service worker keep them for offline use', () => {
    const csp = contentSecurityPolicy(html, MEDIA);

    expect(csp).toContain(`img-src 'self' data: blob: ${MEDIA};`);
    expect(csp).toContain(`connect-src 'self' ${MEDIA} https://tiles.openfreemap.org;`);
  });

  it('opens nothing else', () => {
    const plain = contentSecurityPolicy(html);
    const withMedia = contentSecurityPolicy(html, MEDIA);

    const without = (policy: string) => policy.split('; ').filter((part) => !part.startsWith('img-src') && !part.startsWith('connect-src'));
    expect(without(withMedia)).toEqual(without(plain));
  });

  it('is what the app sends when it is told about the media domain', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'naimat-web-app-media-'));
    try {
      writeFileSync(path.join(root, 'index.html'), html);
      const media = express();
      media.use(webApp(root, MEDIA));

      const response = await request(media).get('/').expect(200);

      expect(response.headers['content-security-policy']).toBe(contentSecurityPolicy(html, MEDIA));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
