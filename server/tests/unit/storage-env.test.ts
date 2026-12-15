import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The R2 settings are validated when the configuration module is first loaded,
 * so every case imports it fresh under its own environment.
 */

const R2_VARIABLES = {
  CLOUDFLARE_ACCOUNT_ID: 'acct123',
  R2_ACCESS_KEY_ID: 'test-access-key',
  R2_SECRET_ACCESS_KEY: 'test-secret-key',
  R2_BUCKET_NAME: 'naimat-media',
  R2_PUBLIC_URL: 'https://media.example.test/',
} as const;

function stub(values: Record<string, string>): void {
  vi.resetModules();
  // Anything the machine's own environment sets must not leak into a case.
  for (const name of [...Object.keys(R2_VARIABLES), 'R2_ENDPOINT', 'STORAGE_DRIVER']) vi.stubEnv(name, undefined);
  for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
}

async function loadEnv() {
  return (await import('../../src/config/env.js')).env;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('STORAGE_DRIVER=r2', () => {
  it('names every missing R2 variable', async () => {
    stub({ STORAGE_DRIVER: 'r2' });
    await expect(loadEnv()).rejects.toThrowError(
      /CLOUDFLARE_ACCOUNT_ID[\s\S]*R2_ACCESS_KEY_ID[\s\S]*R2_SECRET_ACCESS_KEY[\s\S]*R2_BUCKET_NAME[\s\S]*R2_PUBLIC_URL/,
    );
  });

  it('names only the variable that is missing', async () => {
    const { R2_BUCKET_NAME: _omitted, ...rest } = R2_VARIABLES;
    stub({ STORAGE_DRIVER: 'r2', ...rest });
    await expect(loadEnv()).rejects.toThrowError(/R2_BUCKET_NAME/);
    await expect(loadEnv()).rejects.not.toThrowError(/R2_ACCESS_KEY_ID/);
  });

  it('builds the settings, dropping the trailing slash and defaulting the endpoint', async () => {
    stub({ STORAGE_DRIVER: 'r2', ...R2_VARIABLES });
    const env = await loadEnv();
    expect(env.R2).toEqual({
      accountId: 'acct123',
      accessKeyId: 'test-access-key',
      secretAccessKey: 'test-secret-key',
      bucket: 'naimat-media',
      publicUrl: 'https://media.example.test',
      endpoint: 'https://acct123.r2.cloudflarestorage.com',
    });
  });

  it('takes R2_ENDPOINT when one is given', async () => {
    stub({ STORAGE_DRIVER: 'r2', ...R2_VARIABLES, R2_ENDPOINT: 'http://127.0.0.1:9000' });
    expect((await loadEnv()).R2?.endpoint).toBe('http://127.0.0.1:9000');
  });

  it('rejects a public URL that is not a URL', async () => {
    stub({ STORAGE_DRIVER: 'r2', ...R2_VARIABLES, R2_PUBLIC_URL: 'not a url' });
    await expect(loadEnv()).rejects.toThrowError(/R2_PUBLIC_URL/);
  });
});

describe('the other drivers', () => {
  it('keep R2 settings available when they are all present, so the migration can run before the switch', async () => {
    stub({ STORAGE_DRIVER: 'local', ...R2_VARIABLES });
    expect((await loadEnv()).R2?.bucket).toBe('naimat-media');
  });

  it('leave R2 undefined when none are set', async () => {
    stub({ STORAGE_DRIVER: 'local' });
    expect((await loadEnv()).R2).toBeUndefined();
  });

  it('refuse a half-configured R2 even when the driver is local', async () => {
    stub({ STORAGE_DRIVER: 'local', R2_BUCKET_NAME: 'naimat-media' });
    await expect(loadEnv()).rejects.toThrowError(/CLOUDFLARE_ACCOUNT_ID/);
  });

  it('do not take a Cloudflare account id the machine happens to have for the start of an R2 setup', async () => {
    // CLOUDFLARE_ACCOUNT_ID is a common shell and CI variable (wrangler reads it); on its own it opts nothing in.
    stub({ STORAGE_DRIVER: 'local', CLOUDFLARE_ACCOUNT_ID: 'acct123' });
    expect((await loadEnv()).R2).toBeUndefined();
  });

  it('default to local', async () => {
    stub({});
    expect((await loadEnv()).STORAGE_DRIVER).toBe('local');
  });
});

describe('production safety with R2', () => {
  it('rejects a public URL that is not HTTPS', async () => {
    stub({ STORAGE_DRIVER: 'r2', ...R2_VARIABLES, R2_PUBLIC_URL: 'http://media.example.test', NODE_ENV: 'production' });
    vi.stubEnv('COOKIE_SECURE', 'true');
    vi.stubEnv('APP_ORIGIN', 'https://shop.example.test');
    vi.stubEnv('JWT_SECRET', 'a-long-production-signing-value-0123456789');
    const { assertProductionSafety } = await import('../../src/config/env.js');
    expect(() => assertProductionSafety()).toThrowError(/R2_PUBLIC_URL/);
  });
});
