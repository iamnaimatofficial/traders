import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The switch that keeps WhatsApp off everywhere except the one machine meant to
 * run it. `env.ts` reads `process.env` once at import, so each case sets the
 * environment, imports a fresh copy, and checks what it makes of it.
 */
async function loadEnv(overrides: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined) vi.stubEnv(name, '');
    else vi.stubEnv(name, value);
  }
  // `stubEnv('X', '')` leaves an empty string, which is not the same as unset.
  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[name];
  }
  return (await import('../../src/config/env.js')).env;
}

const KEY = 'a-whatsapp-key-that-is-comfortably-over-32-characters';

beforeEach(() => {
  vi.stubEnv('WHATSAPP_ENABLED', '');
  delete process.env.WHATSAPP_ENABLED;
  delete process.env.WHATSAPP_AUTH_KEY;
  delete process.env.VERCEL;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('the WhatsApp environment switch', () => {
  it('is off when nothing is set', async () => {
    const env = await loadEnv({});

    expect(env.WHATSAPP_ENABLED).toBe(false);
  });

  it('is off when set to false, and needs no key then', async () => {
    const env = await loadEnv({ WHATSAPP_ENABLED: 'false' });

    expect(env.WHATSAPP_ENABLED).toBe(false);
    expect(env.WHATSAPP_AUTH_KEY).toBeUndefined();
  });

  it('is on only when set to exactly true, with a key', async () => {
    const env = await loadEnv({ WHATSAPP_ENABLED: 'true', WHATSAPP_AUTH_KEY: KEY });

    expect(env.WHATSAPP_ENABLED).toBe(true);
    expect(env.WHATSAPP_AUTH_KEY).toBe(KEY);
  });

  it('refuses to start when enabled without a key', async () => {
    await expect(loadEnv({ WHATSAPP_ENABLED: 'true' })).rejects.toThrow(/WHATSAPP_AUTH_KEY is required/);
  });

  it('refuses a key that is too short to protect anything', async () => {
    await expect(loadEnv({ WHATSAPP_ENABLED: 'true', WHATSAPP_AUTH_KEY: 'short' })).rejects.toThrow(/at least 32/);
  });

  it('refuses to be enabled on Vercel, key or no key', async () => {
    await expect(loadEnv({ WHATSAPP_ENABLED: 'true', WHATSAPP_AUTH_KEY: KEY, VERCEL: '1' })).rejects.toThrow(
      /cannot run on Vercel/,
    );
  });

  it('is happy to be switched off on Vercel — the normal state there', async () => {
    const env = await loadEnv({ WHATSAPP_ENABLED: 'false', VERCEL: '1' });

    expect(env.WHATSAPP_ENABLED).toBe(false);
  });

  it('does not treat other spellings of "yes" as on', async () => {
    await expect(loadEnv({ WHATSAPP_ENABLED: 'yes' })).rejects.toThrow(/Invalid environment configuration/);
    await expect(loadEnv({ WHATSAPP_ENABLED: '1' })).rejects.toThrow(/Invalid environment configuration/);
  });
});
