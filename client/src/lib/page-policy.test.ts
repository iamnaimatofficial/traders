import { describe, expect, it } from 'vitest';
// `?raw` hands back the bytes without the browser-side type check needing Node's
// types; the hash itself needs Node's `crypto`, loaded the way `tokens.test.ts`
// loads `fs` — by a variable name, so that one import is not type-checked as Node.
import html from '../../index.html?raw';
import vercelConfig from '../../vercel.json?raw';

const cryptoModule = 'node:crypto';
const { createHash } = (await import(/* @vite-ignore */ cryptoModule)) as {
  createHash: (algorithm: 'sha256') => { update: (text: string, encoding: 'utf8') => { digest: (encoding: 'base64') => string } };
};

/**
 * The CSP source for each inline `<script>` in a page, as the browser names it.
 *
 * The browser hashes the script text after the HTML parser has turned CRLF and CR
 * into LF, so this does the same. A checkout with Windows line endings would
 * otherwise produce a hash the browser never matches.
 */
function inlineScriptSources(page: string): string[] {
  const sources: string[] = [];
  for (const match of page.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    const text = (match[1] ?? '').replace(/\r\n?/g, '\n');
    sources.push(`'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`);
  }
  return sources;
}

/** The `script-src` directive of every Content-Security-Policy header in a Vercel config. */
function scriptDirectives(config: string): string[][] {
  const rules = JSON.parse(config).headers as { headers: { key: string; value: string }[] }[];
  return rules
    .flatMap((rule) => rule.headers)
    .filter((header) => header.key === 'Content-Security-Policy')
    .map((header) => {
      const directive = header.value.split(';').map((part) => part.trim()).find((part) => part.startsWith('script-src '));
      return directive ? directive.split(/\s+/).slice(1) : [];
    });
}

describe('the page policy in vercel.json', () => {
  const hashes = inlineScriptSources(html);
  const directives = scriptDirectives(vercelConfig);

  it('is found, and index.html still carries the theme boot script', () => {
    // If either of these goes, the tests below would pass for nothing.
    expect(directives.length).toBeGreaterThan(0);
    expect(hashes.length).toBe(1);
  });

  it('lets the theme boot script run, by its hash', () => {
    // Without it the browser blocks the script that sets light or dark before the
    // first paint, and the page flashes the wrong theme on every load. Editing the
    // script changes its hash: replace the old `'sha256-…'` in vercel.json with the
    // one this failure prints.
    for (const sources of directives) {
      for (const hash of hashes) expect(sources, `script-src is missing ${hash}`).toContain(hash);
    }
  });

  it('allows no other inline script', () => {
    // 'self' and the page's own scripts, and nothing wider: no 'unsafe-inline', no
    // hash of a script that is no longer in the page.
    for (const sources of directives) {
      expect([...sources].sort()).toEqual(["'self'", ...hashes].sort());
    }
  });
});

describe('the staff map in the page policy', () => {
  const policy = (JSON.parse(vercelConfig).headers as { headers: { key: string; value: string }[] }[])
    .flatMap((rule) => rule.headers)
    .find((header) => header.key === 'Content-Security-Policy')?.value;
  const sources = (name: string) => policy?.split(';').map((part) => part.trim().split(/\s+/)).find(([directive]) => directive === name);

  it('lets the map be read from its one address, and its worker from the site itself', () => {
    expect(sources('connect-src')).toContain('https://tiles.openfreemap.org');
    expect(sources('worker-src')).toEqual(['worker-src', "'self'"]);
  });
});
