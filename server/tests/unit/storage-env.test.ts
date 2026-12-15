import os from 'node:os';
import path from 'node:path';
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
  for (const name of [
    ...Object.keys(R2_VARIABLES),
    'R2_ENDPOINT',
    'STORAGE_DRIVER',
    'R2_USAGE_LIMIT_ENABLED',
    'R2_MONTHLY_CLASS_A_LIMIT',
    'R2_MONTHLY_CLASS_B_LIMIT',
    'R2_LOCAL_CACHE_DIR',
    'R2_LOCAL_CACHE_MAX_MB',
  ]) {
    vi.stubEnv(name, undefined);
  }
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
      // Cloudflare's free tier, with the limit on.
      usage: { enabled: true, classA: 1_000_000, classB: 10_000_000 },
      // A copy of what the server reads, kept in the machine's temporary folder.
      cache: { dir: path.join(os.tmpdir(), 'naimat-r2-cache'), maxBytes: 64 * 1024 * 1024 },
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

describe('the monthly request limit', () => {
  it('is on by default, at the free tier of 1 million Class A and 10 million Class B requests', async () => {
    stub({ STORAGE_DRIVER: 'r2', ...R2_VARIABLES });
    expect((await loadEnv()).R2?.usage).toEqual({ enabled: true, classA: 1_000_000, classB: 10_000_000 });
  });

  it('is turned off by R2_USAGE_LIMIT_ENABLED=false', async () => {
    stub({ STORAGE_DRIVER: 'r2', ...R2_VARIABLES, R2_USAGE_LIMIT_ENABLED: 'false' });
    expect((await loadEnv()).R2?.usage.enabled).toBe(false);
  });

  it('takes the limits from the environment, for a lower safety margin or a paid plan', async () => {
    stub({
      STORAGE_DRIVER: 'r2',
      ...R2_VARIABLES,
      R2_MONTHLY_CLASS_A_LIMIT: '900000',
      R2_MONTHLY_CLASS_B_LIMIT: '9000000',
    });
    const usage = (await loadEnv()).R2?.usage;
    expect(usage?.classA).toBe(900_000);
    expect(usage?.classB).toBe(9_000_000);
  });

  it('treats blank values as not set, as docker-compose passes them', async () => {
    stub({
      STORAGE_DRIVER: 'r2',
      ...R2_VARIABLES,
      R2_USAGE_LIMIT_ENABLED: '',
      R2_MONTHLY_CLASS_A_LIMIT: '',
      R2_MONTHLY_CLASS_B_LIMIT: '',
    });
    expect((await loadEnv()).R2?.usage).toEqual({ enabled: true, classA: 1_000_000, classB: 10_000_000 });
  });

  it.each([
    ['R2_USAGE_LIMIT_ENABLED', 'maybe'],
    ['R2_MONTHLY_CLASS_A_LIMIT', '0'],
    ['R2_MONTHLY_CLASS_A_LIMIT', 'a lot'],
    ['R2_MONTHLY_CLASS_B_LIMIT', '-5'],
    ['R2_MONTHLY_CLASS_B_LIMIT', '1.5'],
  ])('refuses %s=%s at start-up, so a typo cannot quietly switch the protection off', async (name, value) => {
    stub({ STORAGE_DRIVER: 'r2', ...R2_VARIABLES, [name]: value });
    await expect(loadEnv()).rejects.toThrowError(new RegExp(name));
  });

  it('does not count as starting an R2 setup on its own', async () => {
    stub({ STORAGE_DRIVER: 'local', R2_USAGE_LIMIT_ENABLED: 'false', R2_MONTHLY_CLASS_A_LIMIT: '5' });
    expect((await loadEnv()).R2).toBeUndefined();
  });
});

describe('the copy of R2 pictures kept on this machine', () => {
  it('is on by default, in the temporary folder, at 64 MB', async () => {
    stub({ STORAGE_DRIVER: 'r2', ...R2_VARIABLES });
    expect((await loadEnv()).R2?.cache).toEqual({ dir: path.join(os.tmpdir(), 'naimat-r2-cache'), maxBytes: 64 * 1024 * 1024 });
  });

  it('takes its folder and size from the settings', async () => {
    stub({ STORAGE_DRIVER: 'r2', ...R2_VARIABLES, R2_LOCAL_CACHE_DIR: os.tmpdir(), R2_LOCAL_CACHE_MAX_MB: '5' });
    expect((await loadEnv()).R2?.cache).toEqual({ dir: path.resolve(os.tmpdir()), maxBytes: 5 * 1024 * 1024 });
  });

  it('is off when the size is 0', async () => {
    stub({ STORAGE_DRIVER: 'r2', ...R2_VARIABLES, R2_LOCAL_CACHE_MAX_MB: '0' });
    expect((await loadEnv()).R2?.cache).toBeNull();
  });

  it('treats blank values as not set, as docker-compose passes them', async () => {
    stub({ STORAGE_DRIVER: 'r2', ...R2_VARIABLES, R2_LOCAL_CACHE_DIR: '', R2_LOCAL_CACHE_MAX_MB: '' });
    expect((await loadEnv()).R2?.cache).toEqual({ dir: path.join(os.tmpdir(), 'naimat-r2-cache'), maxBytes: 64 * 1024 * 1024 });
  });

  it.each(['-1', '1.5', 'lots'])('refuses a size of %s at start-up', async (value) => {
    stub({ STORAGE_DRIVER: 'r2', ...R2_VARIABLES, R2_LOCAL_CACHE_MAX_MB: value });
    await expect(loadEnv()).rejects.toThrowError(/R2_LOCAL_CACHE_MAX_MB/);
  });

  it('does not count as starting an R2 setup on its own', async () => {
    stub({ STORAGE_DRIVER: 'local', R2_LOCAL_CACHE_MAX_MB: '5' });
    expect((await loadEnv()).R2).toBeUndefined();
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
