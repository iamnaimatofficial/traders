import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { migrateImages, verifyMigrated } from '../../src/modules/storage/migrate-to-r2.js';
import type { MigrationOptions } from '../../src/modules/storage/migrate-to-r2.js';
import { createR2Store } from '../../src/modules/storage/r2-store.js';
import type { R2Store } from '../../src/modules/storage/r2-store.js';
import { fakeBudget } from '../helpers/fake-budget.js';
import { FAKE_BUCKET, startFakeS3 } from '../helpers/fake-s3.js';
import type { FakeS3 } from '../helpers/fake-s3.js';
import { SKIP_REASON, createBusinessRecord, databaseAvailable, migrateTestDatabase, resetDatabase } from '../helpers/database.js';
import { createCategoryRecord, createProductRecord } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const PUBLIC = 'https://media.example.test';
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const jpeg = (colour: string, width = 1600, height = 1200) =>
  sharp({ create: { width, height, channels: 3, background: colour } }).jpeg().toBuffer();
const png = (colour: string) => sharp({ create: { width: 900, height: 300, channels: 3, background: colour } }).png().toBuffer();

suite('moving local pictures to R2', () => {
  let fake: FakeS3;
  let store: R2Store;
  let source: string;
  let categoryId: string;
  const noSleep = async () => undefined;

  beforeAll(async () => {
    migrateTestDatabase();
    fake = await startFakeS3();
    store = createR2Store({
      accountId: 'acct',
      accessKeyId: 'test-access-key',
      secretAccessKey: 'test-secret-key',
      bucket: FAKE_BUCKET,
      publicUrl: PUBLIC,
      endpoint: fake.endpoint,
    });
  });

  afterAll(async () => {
    await fake.stop();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    fake.reset();
    await resetDatabase();
    await createBusinessRecord();
    categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    source = await mkdtemp(path.join(os.tmpdir(), 'naimat-migration-'));
    await mkdir(path.join(source, 'products'));
    await mkdir(path.join(source, 'business'));
  });

  const options = (over: Partial<MigrationOptions> = {}): MigrationOptions => ({
    apply: true,
    sourceDir: source,
    keepOriginalBytes: false,
    verifyPublic: false,
    retries: 1,
    ...over,
  });
  const deps = (over: { store?: R2Store | null; fetchPublic?: typeof fetch } = {}) => ({
    prisma,
    store: over.store === undefined ? store : over.store,
    fetchPublic: over.fetchPublic,
    sleep: noSleep,
  });

  /** A product whose picture is a local file, as every product with a picture is before the migration. */
  async function productWithFile(sku: string, bytes: Buffer, filename = `${sku}.jpg`): Promise<string> {
    await writeFile(path.join(source, 'products', filename), bytes);
    const { id } = await createProductRecord(categoryId, { sku, name: `Product ${sku}` });
    await prisma.product.update({ where: { id }, data: { imagePath: `/uploads/products/${filename}` } });
    return id;
  }

  const everything = async () => ({
    products: await prisma.product.findMany({ orderBy: { sku: 'asc' } }),
    business: await prisma.business.findMany(),
  });
  const withoutPicture = <T extends { imagePath?: unknown; imageKey?: unknown; logoPath?: unknown; logoKey?: unknown }>(row: T) => {
    const { imagePath: _a, imageKey: _b, logoPath: _c, logoKey: _d, ...rest } = row;
    return rest;
  };

  describe('a dry run', () => {
    it('reports what it would do and changes nothing anywhere', async () => {
      const id = await productWithFile('RICE', await jpeg('#aa5522'));
      const before = await everything();

      const report = await migrateImages(options({ apply: false }), deps());

      expect(report.mode).toBe('dry-run');
      expect(report.counts['would-migrate']).toBe(1);
      expect(report.entries[0]).toMatchObject({ table: 'Product', id, status: 'would-migrate' });
      expect(report.entries[0]?.key).toMatch(new RegExp(`^products/${id}/[0-9a-f]{12}\\.webp$`));
      expect(fake.count('PUT')).toBe(0);
      expect(fake.objects.size).toBe(0);
      expect(await everything()).toEqual(before);
    });

    it('works with no R2 credentials at all', async () => {
      await productWithFile('RICE', await jpeg('#aa5522'));

      const report = await migrateImages(options({ apply: false }), deps({ store: null }));

      expect(report.counts['would-migrate']).toBe(1);
      expect(fake.calls).toHaveLength(0);
    });

    it('says an object that is already in R2 would only need its row updated', async () => {
      await productWithFile('RICE', await jpeg('#aa5522'));
      await migrateImages(options(), deps());
      await prisma.product.updateMany({ data: { imagePath: '/uploads/products/RICE.jpg', imageKey: null } });

      const report = await migrateImages(options({ apply: false }), deps());

      expect(report.counts.duplicate).toBe(1);
    });
  });

  describe('applying', () => {
    it('uploads, verifies, then points the row at R2 — and touches nothing else', async () => {
      const id = await productWithFile('RICE', await jpeg('#aa5522'));
      await productWithFile('FLOUR', await jpeg('#2255aa'));
      const before = await everything();

      const report = await migrateImages(options(), deps());

      expect(report.counts.succeeded).toBe(2);
      expect(report.counts.failed).toBe(0);

      const rice = await prisma.product.findUniqueOrThrow({ where: { id } });
      expect(rice.imageKey).toMatch(new RegExp(`^products/${id}/[0-9a-f]{12}\\.webp$`));
      expect(rice.imagePath).toBe(`${PUBLIC}/${rice.imageKey}`);

      const object = fake.objects.get(rice.imageKey!);
      expect(object?.contentType).toBe('image/webp');
      expect(object?.cacheControl).toBe('public, max-age=31536000, immutable');
      expect(sha(object!.body).startsWith(rice.imageKey!.split('/')[2]!.slice(0, 12))).toBe(true);

      const after = await everything();
      expect(after.products.map(withoutPicture)).toEqual(before.products.map(withoutPicture));
      expect(after.products.map((product) => product.updatedAt)).toEqual(before.products.map((product) => product.updatedAt));
      expect(after.business.map(withoutPicture)).toEqual(before.business.map(withoutPicture));
    });

    it('never touches the local files', async () => {
      await productWithFile('RICE', await jpeg('#aa5522'));
      const original = await readFile(path.join(source, 'products', 'RICE.jpg'));

      await migrateImages(options(), deps());

      expect((await readFile(path.join(source, 'products', 'RICE.jpg'))).equals(original)).toBe(true);
      expect(await readdir(path.join(source, 'products'))).toEqual(['RICE.jpg']);
    });

    it('moves the logo to the business folder as a PNG', async () => {
      await writeFile(path.join(source, 'business', 'logo.png'), await png('#112233'));
      const business = await prisma.business.findFirstOrThrow();
      await prisma.business.update({ where: { id: business.id }, data: { logoPath: '/uploads/business/logo.png' } });

      const report = await migrateImages(options(), deps());

      expect(report.counts.succeeded).toBe(1);
      const moved = await prisma.business.findFirstOrThrow();
      expect(moved.logoKey).toMatch(new RegExp(`^business/${business.id}/logo-[0-9a-f]{12}\\.png$`));
      expect(moved.logoPath).toBe(`${PUBLIC}/${moved.logoKey}`);
    });

    it('can keep the original bytes exactly', async () => {
      const original = await jpeg('#aa5522', 640, 480);
      const id = await productWithFile('RICE', original);

      await migrateImages(options({ keepOriginalBytes: true }), deps());

      const row = await prisma.product.findUniqueOrThrow({ where: { id } });
      expect(row.imageKey).toMatch(/\.jpg$/);
      expect(fake.objects.get(row.imageKey!)?.body.equals(original)).toBe(true);
    });

    it('is finished after one run: a second run does nothing at all', async () => {
      await productWithFile('RICE', await jpeg('#aa5522'));
      await migrateImages(options(), deps());
      const puts = fake.count('PUT');

      const again = await migrateImages(options(), deps());

      expect(again.entries).toEqual([]);
      expect(again.alreadyMigrated).toBe(1);
      expect(fake.count('PUT')).toBe(puts);
    });

    it('writes each result to the journal as it happens', async () => {
      await productWithFile('RICE', await jpeg('#aa5522'));
      await productWithFile('FLOUR', await jpeg('#2255aa'));
      const journalPath = path.join(source, 'journal.jsonl');

      await migrateImages(options({ journalPath }), deps());

      const lines = (await readFile(journalPath, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
      expect(lines).toHaveLength(2);
      expect(lines.every((line) => line.status === 'succeeded')).toBe(true);
    });

    it('limits itself to what it is asked to', async () => {
      await productWithFile('RICE', await jpeg('#aa5522'));
      await writeFile(path.join(source, 'business', 'logo.png'), await png('#112233'));
      const business = await prisma.business.findFirstOrThrow();
      await prisma.business.update({ where: { id: business.id }, data: { logoPath: '/uploads/business/logo.png' } });

      const report = await migrateImages(options({ only: 'business' }), deps());

      expect(report.entries.map((entry) => entry.table)).toEqual(['Business']);
      expect((await prisma.product.findFirstOrThrow()).imageKey).toBeNull();
    });
  });

  describe('what it will not or cannot move', () => {
    it('skips a picture whose file is not there, and leaves the row', async () => {
      const id = await productWithFile('RICE', await jpeg('#aa5522'));
      await rm(path.join(source, 'products', 'RICE.jpg'));

      const report = await migrateImages(options(), deps());

      expect(report.entries[0]).toMatchObject({ status: 'skipped', reason: expect.stringMatching(/not found/i) });
      expect((await prisma.product.findUniqueOrThrow({ where: { id } })).imagePath).toBe('/uploads/products/RICE.jpg');
    });

    it('fails a file that is not a picture, and leaves the row and R2 alone', async () => {
      const id = await productWithFile('RICE', Buffer.from('this is not an image'));

      const report = await migrateImages(options(), deps());

      expect(report.entries[0]).toMatchObject({ status: 'failed' });
      expect((await prisma.product.findUniqueOrThrow({ where: { id } })).imageKey).toBeNull();
      expect(fake.objects.size).toBe(0);
    });

    it.each([
      ['a path that climbs out', '/uploads/products/../secret.jpg'],
      ['a path in the other folder', '/uploads/business/RICE.jpg'],
      ['a path with a folder in it', '/uploads/products/a/b.jpg'],
    ])('skips %s', async (_label, imagePath) => {
      const { id } = await createProductRecord(categoryId, { sku: 'ODD' });
      await prisma.product.update({ where: { id }, data: { imagePath } });

      const report = await migrateImages(options(), deps());

      expect(report.entries[0]).toMatchObject({ status: 'skipped', reason: expect.stringMatching(/path/i) });
      expect((await prisma.product.findUniqueOrThrow({ where: { id } })).imagePath).toBe(imagePath);
    });

    it('lists files that no product or logo points at, and does not upload them', async () => {
      await productWithFile('RICE', await jpeg('#aa5522'));
      await writeFile(path.join(source, 'products', 'orphan.png'), await png('#000000'));

      const report = await migrateImages(options(), deps());

      expect(report.localFilesNotReferenced).toEqual(['products/orphan.png']);
      expect(fake.objects.size).toBe(1);
    });

    it('reports two products that share one file, and gives each its own copy', async () => {
      const bytes = await jpeg('#aa5522');
      await writeFile(path.join(source, 'products', 'shared.jpg'), bytes);
      const ids: string[] = [];
      for (const sku of ['A', 'B']) {
        const { id } = await createProductRecord(categoryId, { sku });
        await prisma.product.update({ where: { id }, data: { imagePath: '/uploads/products/shared.jpg' } });
        ids.push(id);
      }

      const report = await migrateImages(options(), deps());

      expect(report.counts.succeeded).toBe(2);
      expect(fake.objects.size).toBe(2);
      expect(report.sharedContent).toHaveLength(1);
      expect(report.sharedContent[0]?.ids.sort()).toEqual([...ids].sort());
    });
  });

  describe('when something goes wrong', () => {
    it('leaves a row alone that someone changed while the picture was being copied', async () => {
      const id = await productWithFile('RICE', await jpeg('#aa5522'));
      const meddling: R2Store = {
        ...store,
        async put(key, body, putOptions) {
          await store.put(key, body, putOptions);
          await prisma.product.update({ where: { id }, data: { imagePath: '/uploads/products/chosen-meanwhile.png' } });
        },
      };

      const report = await migrateImages(options(), deps({ store: meddling }));

      expect(report.entries[0]).toMatchObject({ status: 'skipped', reason: expect.stringMatching(/changed/i) });
      const row = await prisma.product.findUniqueOrThrow({ where: { id } });
      expect(row.imagePath).toBe('/uploads/products/chosen-meanwhile.png');
      expect(row.imageKey).toBeNull();
    });

    it('fails only the picture that could not be sent, and a re-run finishes it without redoing the rest', async () => {
      const first = await productWithFile('A-FIRST', await jpeg('#aa5522'));
      const second = await productWithFile('B-SECOND', await jpeg('#2255aa'));
      let broken = true;
      const flaky: R2Store = {
        ...store,
        put(key, body, putOptions) {
          if (broken && key.includes(second)) return Promise.reject(new Error('connection lost'));
          return store.put(key, body, putOptions);
        },
      };

      const interrupted = await migrateImages(options(), deps({ store: flaky }));
      expect(interrupted.counts).toMatchObject({ succeeded: 1, failed: 1 });
      expect((await prisma.product.findUniqueOrThrow({ where: { id: second } })).imageKey).toBeNull();
      expect((await prisma.product.findUniqueOrThrow({ where: { id: first } })).imageKey).not.toBeNull();

      broken = false;
      const putsBefore = fake.count('PUT');
      const finished = await migrateImages(options(), deps({ store: flaky }));

      expect(finished.counts).toMatchObject({ succeeded: 1, failed: 0 });
      expect(fake.count('PUT')).toBe(putsBefore + 1);
      expect((await prisma.product.findUniqueOrThrow({ where: { id: second } })).imageKey).not.toBeNull();
    });

    it('tries a failing upload again before giving up', async () => {
      const id = await productWithFile('RICE', await jpeg('#aa5522'));
      let failures = 2;
      const shaky: R2Store = {
        ...store,
        put(key, body, putOptions) {
          if (failures-- > 0) return Promise.reject(new Error('connection lost'));
          return store.put(key, body, putOptions);
        },
      };

      const report = await migrateImages(options({ retries: 3 }), deps({ store: shaky }));

      expect(report.counts.succeeded).toBe(1);
      expect((await prisma.product.findUniqueOrThrow({ where: { id } })).imageKey).not.toBeNull();
    });

    it('does not trust an upload it cannot read back identically', async () => {
      const id = await productWithFile('RICE', await jpeg('#aa5522'));
      fake.corruptGets(true);

      const report = await migrateImages(options(), deps());

      expect(report.entries[0]).toMatchObject({ status: 'failed', reason: expect.stringMatching(/differs/i) });
      expect((await prisma.product.findUniqueOrThrow({ where: { id } })).imageKey).toBeNull();
    });

    it('does not trust a public address that does not serve the picture', async () => {
      const id = await productWithFile('RICE', await jpeg('#aa5522'));
      const notFound = (async () => new Response('nope', { status: 404 })) as typeof fetch;

      const report = await migrateImages(options({ verifyPublic: true }), deps({ fetchPublic: notFound }));

      expect(report.entries[0]).toMatchObject({ status: 'failed', reason: expect.stringMatching(/404/) });
      expect((await prisma.product.findUniqueOrThrow({ where: { id } })).imageKey).toBeNull();
    });

    it('accepts a public address that serves exactly what was sent', async () => {
      await productWithFile('RICE', await jpeg('#aa5522'));
      const servesFromFake = (async (input: string | URL | Request) => {
        const key = decodeURIComponent(new URL(String(input)).pathname.slice(1));
        const object = fake.objects.get(key);
        return object ? new Response(new Uint8Array(object.body), { status: 200 }) : new Response('nope', { status: 404 });
      }) as typeof fetch;

      const report = await migrateImages(options({ verifyPublic: true }), deps({ fetchPublic: servesFromFake }));

      expect(report.counts.succeeded).toBe(1);
    });
  });

  describe('when this month’s allowance of R2 requests runs out', () => {
    const limitedStore = (allowed: number) => {
      const budget = fakeBudget(allowed);
      const limited = createR2Store(
        {
          accountId: 'acct',
          accessKeyId: 'test-access-key',
          secretAccessKey: 'test-secret-key',
          bucket: FAKE_BUCKET,
          publicUrl: PUBLIC,
          endpoint: fake.endpoint,
        },
        { budget: budget.value },
      );
      return { budget, limited };
    };

    /** One picture takes four requests: is it there, put it, check its size, read it back. */
    it('stops at the picture it cannot finish, leaves the others untouched, and says how many are waiting', async () => {
      for (const sku of ['A', 'B', 'C', 'D']) await productWithFile(sku, await jpeg('#aa5522', 1600, 1200 + sku.charCodeAt(0)));
      const { limited } = limitedStore(6);

      const report = await migrateImages(options(), deps({ store: limited }));

      expect(report.counts.succeeded).toBe(1);
      expect(report.counts.failed).toBe(1);
      expect(report.entries).toHaveLength(2);
      expect(report.stoppedEarly).toMatchObject({ notAttempted: 2 });
      expect(report.stoppedEarly?.reason).toMatch(/allowance/i);

      const rows = await prisma.product.findMany({ select: { imagePath: true, imageKey: true } });
      expect(rows.filter((row) => row.imageKey !== null)).toHaveLength(1);
      expect(rows.filter((row) => row.imageKey === null && row.imagePath?.startsWith('/uploads/'))).toHaveLength(3);
      expect(fake.calls).toHaveLength(6);
    });

    it('does not try the picture again, since trying again could only be refused again', async () => {
      for (const sku of ['A', 'B']) await productWithFile(sku, await jpeg('#aa5522', 1600, 1200 + sku.charCodeAt(0)));
      const { limited, budget } = limitedStore(6);

      await migrateImages(options({ retries: 3 }), deps({ store: limited }));

      // Four requests for the first picture, then the second: is it there, put it, and the refused size check.
      expect(budget.asked()).toBe(7);
    });

    it('is finished by a later run, once there is room: nothing is done twice', async () => {
      for (const sku of ['A', 'B', 'C', 'D']) await productWithFile(sku, await jpeg('#aa5522', 1600, 1200 + sku.charCodeAt(0)));
      await migrateImages(options(), deps({ store: limitedStore(6).limited }));

      const report = await migrateImages(options(), deps());

      expect(report.stoppedEarly).toBeUndefined();
      expect(report.alreadyMigrated).toBe(1);
      expect(report.counts.succeeded + report.counts.duplicate).toBe(3);
      expect(report.counts.failed).toBe(0);
      const rows = await prisma.product.findMany({ select: { imageKey: true } });
      expect(rows.every((row) => row.imageKey !== null)).toBe(true);
    });

    it('lets a dry run carry on without asking R2 again once it has been refused', async () => {
      for (const sku of ['A', 'B', 'C']) await productWithFile(sku, await jpeg('#aa5522', 1600, 1200 + sku.charCodeAt(0)));
      const { limited, budget } = limitedStore(0);

      const report = await migrateImages(options({ apply: false }), deps({ store: limited }));

      expect(report.counts['would-migrate']).toBe(3);
      expect(report.entries[0]?.reason).toMatch(/allowance/i);
      expect(budget.asked()).toBe(1);
    });

    it('stops checking afterwards and says how many it did not get to, rather than calling them fine', async () => {
      for (const sku of ['A', 'B', 'C']) await productWithFile(sku, await jpeg('#aa5522', 1600, 1200 + sku.charCodeAt(0)));
      await migrateImages(options(), deps());
      const { limited } = limitedStore(2);

      const result = await verifyMigrated(deps({ store: limited }), { verifyPublic: false });

      expect(result.checked).toBe(3);
      expect(result.problems).toEqual([]);
      expect(result.stoppedEarly).toMatchObject({ notChecked: 2 });
      expect(result.stoppedEarly?.reason).toMatch(/allowance/i);
    });
  });

  describe('checking afterwards', () => {
    const publicFetch = (async (input: string | URL | Request) => {
      const key = decodeURIComponent(new URL(String(input)).pathname.slice(1));
      const object = fake.objects.get(key);
      return object ? new Response(new Uint8Array(object.body), { status: 200 }) : new Response('nope', { status: 404 });
    }) as typeof fetch;

    it('finds nothing wrong after a clean migration', async () => {
      await productWithFile('RICE', await jpeg('#aa5522'));
      await productWithFile('FLOUR', await jpeg('#2255aa'));
      await migrateImages(options(), deps());

      const result = await verifyMigrated(deps({ fetchPublic: publicFetch }), { verifyPublic: true });

      expect(result).toEqual({ checked: 2, problems: [] });
    });

    it('names an object that has gone missing and one that has changed', async () => {
      const gone = await productWithFile('A-GONE', await jpeg('#aa5522'));
      const changed = await productWithFile('B-CHANGED', await jpeg('#2255aa'));
      await migrateImages(options(), deps());
      const goneKey = (await prisma.product.findUniqueOrThrow({ where: { id: gone } })).imageKey!;
      const changedKey = (await prisma.product.findUniqueOrThrow({ where: { id: changed } })).imageKey!;
      fake.objects.delete(goneKey);
      const object = fake.objects.get(changedKey)!;
      fake.objects.set(changedKey, { ...object, body: Buffer.concat([object.body, Buffer.from('x')]) });

      const result = await verifyMigrated(deps(), { verifyPublic: false });

      expect(result.checked).toBe(2);
      expect(result.problems.map((problem) => problem.id).sort()).toEqual([gone, changed].sort());
    });

    it('leaves the local folder exactly as it found it', async () => {
      await productWithFile('RICE', await jpeg('#aa5522'));
      await migrateImages(options(), deps());

      await verifyMigrated(deps(), { verifyPublic: false });

      const entries = await readdir(path.join(source, 'products'));
      expect(entries).toEqual(['RICE.jpg']);
      expect((await stat(path.join(source, 'products', 'RICE.jpg'))).size).toBeGreaterThan(0);
    });
  });
});
