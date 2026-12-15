import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { env } from '../config/env.js';
import { IMMUTABLE_CACHE_CONTROL } from '../modules/storage/storage.service.js';
import { judgeEdgeCache } from '../modules/storage/edge-cache.js';
import { createR2Store } from '../modules/storage/r2-store.js';

/**
 * `npm run storage:check` — proves the R2 settings work, with the real credentials.
 *
 * It writes one tiny probe picture, reads it back through the API and through the
 * public address, looks at the headers, the CORS answer and whether Cloudflare's cache
 * answers repeat requests (each one it answers is a request R2 never sees, and never
 * counts), and removes it again.
 * Run it once after setting up the bucket, and again after changing the domain.
 *
 * Exit status: 0 when every step passed (warnings allowed), 1 when one failed,
 * 2 when R2 is not configured.
 */

type Outcome = 'PASS' | 'WARN' | 'FAIL';
let failed = false;

function report(outcome: Outcome, step: string, detail = ''): void {
  if (outcome === 'FAIL') failed = true;
  console.log(`  ${outcome}  ${step}${detail ? ` — ${detail}` : ''}`);
}

async function main(): Promise<number> {
  if (!env.R2) {
    console.error('R2 is not configured: set CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME and R2_PUBLIC_URL.');
    return 2;
  }

  const store = createR2Store(env.R2);
  // A real picture type: Cloudflare caches by file extension, so a .txt probe would be reported as
  // uncacheable even though pictures are not. Unique each run, so its first request is a fresh one.
  const key = `_storage-check/${randomUUID()}.png`;
  const body = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#336699' } }).png().toBuffer();
  console.log(`Checking bucket "${env.R2.bucket}", public address ${env.R2.publicUrl}\n`);

  try {
    await store.put(key, body, { contentType: 'image/png', cacheControl: IMMUTABLE_CACHE_CONTROL });
    report('PASS', 'upload', 'the credentials can write to the bucket');
  } catch {
    report('FAIL', 'upload', 'see the log line above; check the account id, the keys and the bucket name');
    return 1;
  }

  try {
    const head = await store.head(key);
    report(head?.bytes === body.byteLength ? 'PASS' : 'FAIL', 'size', head ? `${head.bytes} bytes` : 'the object is not there');
    const got = await store.get(key);
    report(got?.equals(body) ? 'PASS' : 'FAIL', 'read back', 'the bytes are the ones that were sent');
  } catch {
    report('FAIL', 'read back', 'the object was written but could not be read');
  }

  const url = store.publicUrl(key);
  // What Cloudflare's cache said to each request for the probe, in order.
  const cacheStatuses: (string | null)[] = [];
  try {
    const response = await fetch(url, { headers: { Origin: env.APP_ORIGIN } });
    cacheStatuses.push(response.headers.get('cf-cache-status'));
    if (!response.ok) {
      report('FAIL', 'public address', `${url} answered ${response.status}. Is the custom domain connected to the bucket?`);
    } else {
      const same = Buffer.from(await response.arrayBuffer()).equals(body);
      report(same ? 'PASS' : 'FAIL', 'public address', same ? 'serves the same bytes' : 'serves different bytes');

      const cache = response.headers.get('cache-control') ?? '';
      report(/max-age=31536000/.test(cache) ? 'PASS' : 'WARN', 'cache header', cache || 'none was returned');

      const allowed = response.headers.get('access-control-allow-origin');
      report(
        allowed === env.APP_ORIGIN || allowed === '*' ? 'PASS' : 'WARN',
        'CORS for the app',
        allowed
          ? `allows ${allowed}`
          : `no Access-Control-Allow-Origin for ${env.APP_ORIGIN}. Pictures will show, but they will not be kept for offline use. Add a CORS rule to the bucket (GET, HEAD).`,
      );
    }
  } catch (error) {
    report('FAIL', 'public address', `${url} could not be reached: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (cacheStatuses.length > 0) {
    try {
      // Ask again, as a browser opening the same picture would: a cache that works answers the repeat.
      // Cloudflare may need a moment to store the first copy, so wait a little between asks.
      for (let attempt = 0; attempt < 2 && !cacheStatuses.some((status) => status?.toUpperCase() === 'HIT'); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const again = await fetch(url, { headers: { Origin: env.APP_ORIGIN } });
        await again.arrayBuffer();
        cacheStatuses.push(again.headers.get('cf-cache-status'));
      }
      const verdict = judgeEdgeCache(cacheStatuses);
      report(verdict.outcome, 'Cloudflare cache', verdict.detail);
    } catch (error) {
      report('WARN', 'Cloudflare cache', `could not ask again: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  try {
    await store.remove(key);
    report((await store.head(key)) === null ? 'PASS' : 'FAIL', 'cleanup', 'the probe object is removed');
  } catch {
    report('WARN', 'cleanup', `could not remove ${key}; delete it by hand`);
  }

  console.log(failed ? '\nSome checks failed.' : '\nR2 is ready.');
  return failed ? 1 : 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  });
