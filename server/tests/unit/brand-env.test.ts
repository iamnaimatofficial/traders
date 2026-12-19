import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * `APP_NAME` is validated when the configuration module is first loaded, so
 * every case imports it fresh under its own environment.
 */

async function loadBrand(value: string | undefined) {
  vi.resetModules();
  vi.stubEnv('APP_NAME', value);
  return (await import('../../src/config/brand.js')).APP_NAME;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('APP_NAME', () => {
  it('defaults to Naimat Traders when it is not set', async () => {
    expect(await loadBrand(undefined)).toBe('Naimat Traders');
  });

  it('treats a blank value as not set', async () => {
    // `APP_NAME=` in a .env file, or an empty variable from docker compose.
    expect(await loadBrand('')).toBe('Naimat Traders');
    expect(await loadBrand('   ')).toBe('Naimat Traders');
  });

  it('uses the configured name, trimmed', async () => {
    expect(await loadBrand('  Hassan Hardware ')).toBe('Hassan Hardware');
  });

  it('refuses to start with a name that is too short or too long', async () => {
    await expect(loadBrand('H')).rejects.toThrow(/APP_NAME must be at least 2 characters/);
    await expect(loadBrand('N'.repeat(61))).rejects.toThrow(/APP_NAME must be 60 characters or fewer/);
  });

  it('is what a new install starts with when setup names no business', async () => {
    vi.resetModules();
    vi.stubEnv('APP_NAME', 'Hassan Hardware');
    const { setupSchema } = await import('../../src/modules/auth/auth.schema.js');
    const parsed = setupSchema.parse({ name: 'Admin', email: 'a@b.co', password: 'LongEnough1' });
    expect(parsed.businessName).toBe('Hassan Hardware');
  });
});
