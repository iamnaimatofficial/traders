#!/usr/bin/env node
/* global fetch, AbortSignal */
/**
 * Post-deploy smoke check.
 *
 *   SMOKE_ORIGIN=https://shop.example.com node server/scripts/smoke.mjs
 *   SMOKE_ORIGIN=http://127.0.0.1:4010 SMOKE_API_ONLY=1 node server/scripts/smoke.mjs
 *
 * Proves the three things a deploy can silently break: the process is up
 * (liveness), it can reach its database (readiness), and — unless API-only —
 * the web app is being served with an unauthenticated route answering the way
 * the SPA expects. It asks for nothing that needs a session, so it can run
 * from a deploy script, a cron job or an uptime monitor with no credentials.
 *
 * Exit code 0 on success, 1 on any failure, with each check printed.
 */
import process from 'node:process';

const origin = (process.env.SMOKE_ORIGIN ?? 'http://127.0.0.1:4010').replace(/\/+$/, '');
const apiOnly = process.env.SMOKE_API_ONLY === '1';
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 8000);

let failed = false;

async function check(name, run) {
  try {
    await run();
    console.log(`  ok    ${name}`);
  } catch (error) {
    failed = true;
    console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function get(path, accept = 'application/json') {
  const response = await fetch(`${origin}${path}`, {
    headers: { accept },
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  return response;
}

function expectStatus(response, status) {
  if (response.status !== status) throw new Error(`expected ${status}, got ${response.status}`);
}

console.log(`Smoke check: ${origin}${apiOnly ? ' (API only)' : ''}`);

await check('liveness — the process answers', async () => {
  const response = await get('/api/health/live');
  expectStatus(response, 200);
  const body = await response.json();
  if (body?.data?.status !== 'ok') throw new Error('unexpected body');
});

await check('readiness — the database is reachable', async () => {
  const response = await get('/api/health');
  expectStatus(response, 200);
  const body = await response.json();
  if (body?.data?.database !== 'connected') throw new Error(`database ${body?.data?.database ?? 'unknown'}`);
});

await check('auth boundary — a protected route refuses without a session', async () => {
  const response = await get('/api/auth/me');
  expectStatus(response, 401);
});

await check('setup state — the first-run check answers', async () => {
  const response = await get('/api/auth/setup');
  expectStatus(response, 200);
});

if (!apiOnly) {
  await check('web app — index.html is served', async () => {
    const response = await get('/', 'text/html');
    expectStatus(response, 200);
    const type = response.headers.get('content-type') ?? '';
    if (!type.includes('text/html')) throw new Error(`content-type ${type}`);
    const html = await response.text();
    if (!html.includes('<div id="root">')) throw new Error('root element missing');
  });

  await check('web app — a deep link falls back to the SPA', async () => {
    const response = await get('/sales-invoices', 'text/html');
    expectStatus(response, 200);
  });

  await check('web app — security headers are present', async () => {
    const response = await get('/', 'text/html');
    for (const header of ['content-security-policy', 'x-content-type-options', 'x-frame-options']) {
      if (!response.headers.get(header)) throw new Error(`${header} missing`);
    }
  });
}

if (failed) {
  console.log('Smoke check FAILED');
  process.exit(1);
}
console.log('Smoke check passed');
