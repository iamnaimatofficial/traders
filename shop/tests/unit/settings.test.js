import { afterEach, expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const start = (values) => {
  vi.resetModules();
  for (const [name, value] of Object.entries({ POS_URL: 'http://localhost:4010', SHOP_URL: 'https://shop.example.com', ...values })) vi.stubEnv(name, value);
  return import('@/lib/settings');
};

afterEach(() => vi.unstubAllEnvs());

test('the test key opens a test shop, never the real one', async () => {
  const key = 'test-only-shop-key-not-for-the-live-shop';
  expect((await start({ SHOP_LIVE: 'false', POS_KEY: key })).settings.pos.key).toBe(key);
  await expect(start({ SHOP_LIVE: 'true', POS_KEY: key })).rejects.toThrow('POS_KEY is the test key');
  expect((await start({ SHOP_LIVE: 'true', POS_KEY: 'a'.repeat(64) })).settings.live).toBe(true);
});
