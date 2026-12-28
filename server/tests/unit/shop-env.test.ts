import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const TEST_KEY = /^SHOP_API_KEY=(.+)$/m.exec(readFileSync(new URL('../../.env.example', import.meta.url), 'utf8'))?.[1]?.trim() ?? '';

/** Every case loads the configuration afresh, under its own environment. */
async function start(values: Record<string, string>) {
  vi.resetModules();
  for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
  const { assertProductionSafety } = await import('../../src/config/env.js');
  assertProductionSafety();
}

const LIVE = { NODE_ENV: 'production', COOKIE_SECURE: 'true', APP_ORIGIN: 'https://pos.shop.test', JWT_SECRET: 'k'.repeat(64) };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('the key of the online shop', () => {
  it('has a test key in the example, the same one as the shop’s example', () => {
    expect(TEST_KEY.length).toBeGreaterThanOrEqual(32);
    expect(readFileSync(new URL('../../../shop/.env.example', import.meta.url), 'utf8')).toContain(`\nPOS_KEY=${TEST_KEY}`);
  });

  it('takes the test key while developing', async () => {
    await expect(start({ NODE_ENV: 'development', SHOP_API_KEY: TEST_KEY })).resolves.toBeUndefined();
  });

  it('refuses the test key on the live server, because anyone can read it', async () => {
    await expect(start({ ...LIVE, SHOP_API_KEY: TEST_KEY })).rejects.toThrowError(/SHOP_API_KEY is the test key/);
  });

  it('takes a key of the owner’s own on the live server', async () => {
    await expect(start({ ...LIVE, SHOP_API_KEY: 'a'.repeat(64) })).resolves.toBeUndefined();
  });
});
