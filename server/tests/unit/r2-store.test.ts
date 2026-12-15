import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createR2Store } from '../../src/modules/storage/r2-store.js';
import type { R2StoreConfig } from '../../src/modules/storage/r2-store.js';
import { fakeBudget as budget } from '../helpers/fake-budget.js';
import { FAKE_BUCKET, startFakeS3 } from '../helpers/fake-s3.js';
import type { FakeS3 } from '../helpers/fake-s3.js';

const SECRET = 'super-secret-access-key-value';
const ACCESS = 'AKIATESTACCESSKEYID';

let fake: FakeS3;
const configFor = (endpoint: string): R2StoreConfig => ({
  accountId: 'acct',
  accessKeyId: ACCESS,
  secretAccessKey: SECRET,
  bucket: FAKE_BUCKET,
  publicUrl: 'https://media.example.test',
  endpoint,
});

const IMMUTABLE = 'public, max-age=31536000, immutable';
const BYTES = Buffer.from('some image bytes');

beforeAll(async () => {
  fake = await startFakeS3();
});
afterAll(async () => {
  await fake.stop();
});
beforeEach(() => fake.reset());

describe('R2 store', () => {
  it('puts an object and reports its size', async () => {
    const store = createR2Store(configFor(fake.endpoint));
    await store.put('products/a/one.webp', BYTES, { contentType: 'image/webp', cacheControl: IMMUTABLE });

    await expect(store.head('products/a/one.webp')).resolves.toEqual({ bytes: BYTES.byteLength });
  });

  it('sends the content type and the long-lived cache header', async () => {
    const store = createR2Store(configFor(fake.endpoint));
    await store.put('products/a/one.webp', BYTES, { contentType: 'image/webp', cacheControl: IMMUTABLE });

    const stored = fake.objects.get('products/a/one.webp');
    expect(stored?.contentType).toBe('image/webp');
    expect(stored?.cacheControl).toBe(IMMUTABLE);
    expect(stored?.body.equals(BYTES)).toBe(true);
  });

  it('gets back the same bytes', async () => {
    const store = createR2Store(configFor(fake.endpoint));
    await store.put('k/one.png', BYTES, { contentType: 'image/png', cacheControl: IMMUTABLE });

    const got = await store.get('k/one.png');
    expect(got?.equals(BYTES)).toBe(true);
  });

  it('answers null, not an error, for an object that is not there', async () => {
    const store = createR2Store(configFor(fake.endpoint));
    await expect(store.head('nope/missing.webp')).resolves.toBeNull();
    await expect(store.get('nope/missing.webp')).resolves.toBeNull();
  });

  it('removes an object, and removing it again is not an error', async () => {
    const store = createR2Store(configFor(fake.endpoint));
    await store.put('k/gone.webp', BYTES, { contentType: 'image/webp', cacheControl: IMMUTABLE });

    await store.remove('k/gone.webp');
    await store.remove('k/gone.webp');
    expect(fake.objects.has('k/gone.webp')).toBe(false);
  });

  it('builds the public address from the configured domain', () => {
    const store = createR2Store(configFor(fake.endpoint));
    expect(store.publicUrl('products/a/one.webp')).toBe('https://media.example.test/products/a/one.webp');
  });
});

describe('R2 store failures', () => {
  it('retries a failed request and carries on', async () => {
    const store = createR2Store(configFor(fake.endpoint));
    fake.failNext(1, 'status500');

    await store.put('k/retry.webp', BYTES, { contentType: 'image/webp', cacheControl: IMMUTABLE });

    expect(fake.objects.has('k/retry.webp')).toBe(true);
    expect(fake.count('PUT')).toBe(2);
  });

  it('retries a dropped connection', async () => {
    const store = createR2Store(configFor(fake.endpoint));
    fake.failNext(1, 'reset');

    await store.put('k/reset.webp', BYTES, { contentType: 'image/webp', cacheControl: IMMUTABLE });
    expect(fake.objects.has('k/reset.webp')).toBe(true);
  });

  it('gives up after three attempts with a plain "storage unavailable" error', async () => {
    const store = createR2Store(configFor(fake.endpoint));
    fake.failNext(5, 'status500');

    await expect(
      store.put('k/never.webp', BYTES, { contentType: 'image/webp', cacheControl: IMMUTABLE }),
    ).rejects.toMatchObject({ status: 503, code: 'STORAGE_UNAVAILABLE' });
    expect(fake.count('PUT')).toBe(3);
    expect(fake.objects.has('k/never.webp')).toBe(false);
  });

  it('reports a server that is not there at all the same way, and quickly', async () => {
    const down = await startFakeS3();
    const store = createR2Store(configFor(down.endpoint));
    await down.stop();

    const started = Date.now();
    await expect(store.head('k/x.webp')).rejects.toMatchObject({ status: 503, code: 'STORAGE_UNAVAILABLE' });
    await expect(store.get('k/x.webp')).rejects.toMatchObject({ status: 503, code: 'STORAGE_UNAVAILABLE' });
    await expect(store.remove('k/x.webp')).rejects.toMatchObject({ status: 503, code: 'STORAGE_UNAVAILABLE' });
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('never puts the credentials in the error it throws', async () => {
    const store = createR2Store(configFor(fake.endpoint));
    fake.failNext(5, 'status500');

    const error = await store
      .put('k/leak.webp', BYTES, { contentType: 'image/webp', cacheControl: IMMUTABLE })
      .then(() => null, (caught: Error) => caught);
    expect(error).not.toBeNull();
    const everything = `${error?.message} ${error?.stack} ${JSON.stringify(error)}`;
    expect(everything).not.toContain(SECRET);
    expect(everything).not.toContain(ACCESS);
  });
});

describe('R2 store under a monthly budget', () => {
  it('counts an upload as a Class A request and a size check or a download as Class B', async () => {
    const limited = budget();
    const store = createR2Store(configFor(fake.endpoint), { budget: limited.value });

    await store.put('products/a/one.webp', BYTES, { contentType: 'image/webp', cacheControl: IMMUTABLE });
    await store.head('products/a/one.webp');
    await store.get('products/a/one.webp');

    expect(limited.spent).toEqual(['A', 'B', 'B']);
  });

  it('does not count a delete, which Cloudflare does not charge for, but still asks whether R2 may be used', async () => {
    const limited = budget();
    const store = createR2Store(configFor(fake.endpoint), { budget: limited.value });
    await store.put('products/a/one.webp', BYTES, { contentType: 'image/webp', cacheControl: IMMUTABLE });
    limited.spent.length = 0;

    await store.remove('products/a/one.webp');

    expect(limited.spent).toEqual([]);
    expect(limited.opened()).toBe(1);
    expect(fake.objects.has('products/a/one.webp')).toBe(false);
  });

  it('asks before it makes the request, so a refusal reaches nothing', async () => {
    const store = createR2Store(configFor(fake.endpoint), { budget: budget(0).value });

    await expect(store.put('k/x.webp', BYTES, { contentType: 'image/webp', cacheControl: IMMUTABLE })).rejects.toMatchObject({
      status: 503,
      code: 'STORAGE_LIMIT_REACHED',
    });
    await expect(store.head('k/x.webp')).rejects.toMatchObject({ code: 'STORAGE_LIMIT_REACHED' });
    await expect(store.get('k/x.webp')).rejects.toMatchObject({ code: 'STORAGE_LIMIT_REACHED' });
    await expect(store.remove('k/x.webp')).rejects.toMatchObject({ code: 'STORAGE_LIMIT_REACHED' });

    expect(fake.calls).toEqual([]);
  });

  it('stops part-way: the requests the budget allows go through, the next one is refused', async () => {
    const store = createR2Store(configFor(fake.endpoint), { budget: budget(2).value });

    await store.head('k/a.webp');
    await store.head('k/b.webp');
    await expect(store.head('k/c.webp')).rejects.toMatchObject({ code: 'STORAGE_LIMIT_REACHED' });

    expect(fake.calls.map((call) => call.key)).toEqual(['k/a.webp', 'k/b.webp']);
  });

  it('is not slowed by a refusal: no retries, and it is not reported as storage being down', async () => {
    const store = createR2Store(configFor(fake.endpoint), { budget: budget(0).value });

    const error = await store.get('k/x.webp').then(() => null, (caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'STORAGE_LIMIT_REACHED' });
    expect(error).not.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
  });

  it('works as before with no budget', async () => {
    const store = createR2Store(configFor(fake.endpoint));
    await store.put('k/free.webp', BYTES, { contentType: 'image/webp', cacheControl: IMMUTABLE });
    await expect(store.head('k/free.webp')).resolves.toEqual({ bytes: BYTES.byteLength });
  });
});
