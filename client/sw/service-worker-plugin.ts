import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { neededOffline } from '../src/lib/offline-files';

/**
 * Writes `sw.js` at the end of a production build.
 *
 * The worker has to know exactly which files this build produced — their names
 * carry content hashes, so they differ every deploy — and it must itself change
 * whenever they do, or the browser would keep the previous worker and its
 * previous files. So the list and a version derived from it are written into the
 * template (`sw/service-worker.js`) here, after Vite has named every file.
 *
 * Not a dependency like vite-plugin-pwa on purpose: the worker is sixty lines
 * whose behaviour matters (it must never cache the API), and owning it outright
 * is simpler than configuring a generator to produce the same thing.
 */

/** Public files the app does not need offline: the social-media preview image. */
const SKIP_PUBLIC = new Set(['og.png']);

function listPublic(directory: string, prefix = ''): string[] {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return listPublic(path.join(directory, entry.name), relative);
    return SKIP_PUBLIC.has(relative) ? [] : [relative];
  });
}

export function serviceWorkerPlugin({ template, publicDir }: { template: string; publicDir: string }): Plugin {
  return {
    name: 'naimat-service-worker',
    apply: 'build',
    // After Vite's own HTML plugin, so index.html is in the bundle with its final content.
    enforce: 'post',
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter(neededOffline);
      const files = [...new Set([...built, ...listPublic(publicDir)])].map((file) => `/${file}`).sort();

      const hash = createHash('sha256');
      for (const file of files) hash.update(file);
      const html = bundle['index.html'];
      if (html?.type === 'asset') hash.update(typeof html.source === 'string' ? html.source : Buffer.from(html.source));
      const version = hash.digest('hex').slice(0, 12);

      const source = fs
        .readFileSync(template, 'utf8')
        .replace('__BUILD_VERSION__', version)
        // A JSON string inside a single-quoted JS string: only quotes and backslashes need care.
        .replace('__PRECACHE_MANIFEST__', JSON.stringify(files).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));

      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}
