import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { PERMISSIONS } from '../../src/modules/roles/permissions.js';
import { createAuthCipher } from '../../src/modules/whatsapp/auth-crypto.js';
import { clearAuthState, loadAuthState } from '../../src/modules/whatsapp/auth-store.js';
import { whatsapp } from '../../src/modules/whatsapp/connection.js';
import { LEASE_SECONDS, databaseLease } from '../../src/modules/whatsapp/lease.js';
import { STALE_AFTER_MS, sweepStaleMediaTempFiles } from '../../src/modules/whatsapp/temp-files.js';
import {
  SKIP_REASON,
  createBusinessRecord,
  createTestUser,
  databaseAvailable,
  migrateTestDatabase,
  resetDatabase,
  signIn,
  testApp,
} from '../helpers/database.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const cipher = createAuthCipher('integration-test-secret-that-is-long-enough-for-the-cipher');

/**
 * The parts of the WhatsApp connection that live in the database or behind a route.
 *
 * The socket itself is covered without a database (see the unit tests). What is
 * checked here is what survives a restart — the encrypted login and the lease that
 * keeps two copies from fighting over it — and who is allowed to see and do what.
 */
suite('WhatsApp: stored login', () => {
  beforeAll(() => migrateTestDatabase());
  beforeEach(async () => {
    await clearAuthState();
  });
  afterAll(() => prisma.$disconnect());

  it('starts from a fresh identity, not linked, when nothing is stored', async () => {
    const baileys = await import('@whiskeysockets/baileys');

    const auth = await loadAuthState(baileys, cipher);

    expect(auth.linked).toBe(false);
    expect(auth.state.creds.registrationId).toBeTypeOf('number');
  });

  it('stores the identity encrypted, and gets back the same one', async () => {
    const baileys = await import('@whiskeysockets/baileys');
    const first = await loadAuthState(baileys, cipher);
    await first.saveCreds();

    const row = await prisma.whatsAppAuth.findUniqueOrThrow({ where: { key: 'creds' } });
    expect(row.value.startsWith('v1.')).toBe(true);
    expect(row.value).not.toContain('registrationId');

    const second = await loadAuthState(baileys, cipher);
    expect(second.state.creds.registrationId).toBe(first.state.creds.registrationId);
    expect(Buffer.from(second.state.creds.noiseKey.public).equals(Buffer.from(first.state.creds.noiseKey.public))).toBe(true);
  });

  it('is only “linked” once the phone has approved it', async () => {
    const baileys = await import('@whiskeysockets/baileys');
    const auth = await loadAuthState(baileys, cipher);
    auth.state.creds.me = { id: '923001234567:3@s.whatsapp.net', name: 'Shop' };
    await auth.saveCreds();

    expect((await loadAuthState(baileys, cipher)).linked).toBe(true);
  });

  it('round-trips the protocol keys, binary and all', async () => {
    const baileys = await import('@whiskeysockets/baileys');
    const { state } = await loadAuthState(baileys, cipher);
    const keyPair = { private: Buffer.from([1, 2, 3, 250]), public: Buffer.from([9, 8, 7, 255]) };

    await state.keys.set({ 'pre-key': { '17': keyPair } });
    const got = await state.keys.get('pre-key', ['17', '18']);

    expect(Buffer.from(got['17']!.private).equals(keyPair.private)).toBe(true);
    expect(Buffer.from(got['17']!.public).equals(keyPair.public)).toBe(true);
    expect(got).not.toHaveProperty('18');
    const stored = await prisma.whatsAppAuth.findUniqueOrThrow({ where: { key: 'pre-key:17' } });
    expect(stored.value.startsWith('v1.')).toBe(true);
  });

  it('forgets a key when the library sets it to nothing', async () => {
    const baileys = await import('@whiskeysockets/baileys');
    const { state } = await loadAuthState(baileys, cipher);
    await state.keys.set({ 'pre-key': { '5': { private: Buffer.from([1]), public: Buffer.from([2]) } } });

    await state.keys.set({ 'pre-key': { '5': null } });

    expect(await state.keys.get('pre-key', ['5'])).toEqual({});
    expect(await prisma.whatsAppAuth.count({ where: { key: 'pre-key:5' } })).toBe(0);
  });

  /** Pre-keys as the library makes them when a number is linked: 812 at once. */
  const preKeys = (count: number, seed = 0) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        String(index + 1),
        { private: Buffer.from([seed, index % 256, index >> 8]), public: Buffer.from([seed + 1, index % 256]) },
      ]),
    );

  it('saves the 812 pre-keys of a new link in a few statements, not a round trip per key', async () => {
    const baileys = await import('@whiskeysockets/baileys');
    const { state } = await loadAuthState(baileys, cipher);
    const keys = preKeys(812);
    const transaction = vi.spyOn(prisma, '$transaction');

    await state.keys.set({ 'pre-key': keys });

    // One statement per key kept the transaction open past Prisma's 5 seconds wherever each
    // round trip took a few milliseconds, so the save failed, was retried, and linking never finished.
    expect(transaction).toHaveBeenCalledTimes(1);
    const statements = transaction.mock.calls[0]?.[0] as unknown;
    expect(Array.isArray(statements) && statements.length).toBeLessThanOrEqual(2);
    expect(await prisma.whatsAppAuth.count({ where: { key: { startsWith: 'pre-key:' } } })).toBe(812);
    const got = await state.keys.get('pre-key', ['1', '500', '812']);
    expect(Object.keys(got).sort()).toEqual(['1', '500', '812']);
    expect(Buffer.from(got['812']!.private).equals(keys['812']!.private)).toBe(true);
  });

  it('replaces keys it already has and forgets nulled ones, in the same save', async () => {
    const baileys = await import('@whiskeysockets/baileys');
    const { state } = await loadAuthState(baileys, cipher);
    await state.keys.set({ 'pre-key': preKeys(3) });
    const replaced = preKeys(2, 9);

    await state.keys.set({ 'pre-key': { ...replaced, '3': null } });

    const got = await state.keys.get('pre-key', ['1', '2', '3']);
    expect(Object.keys(got).sort()).toEqual(['1', '2']);
    expect(Buffer.from(got['2']!.public).equals(replaced['2']!.public)).toBe(true);
    expect(await prisma.whatsAppAuth.count({ where: { key: { startsWith: 'pre-key:' } } })).toBe(2);
  });

  it('keeps a save all or nothing, however many statements it takes', async () => {
    const baileys = await import('@whiskeysockets/baileys');
    const { state } = await loadAuthState(baileys, cipher);
    // A NUL cannot be stored in a Postgres text column, so the key holding it fails its
    // statement: one well after the first 500, so the save spans more than one statement.
    const keys: Record<string, unknown> = preKeys(900);
    keys['bad\u0000key'] = { private: Buffer.from([1]), public: Buffer.from([2]) };

    await expect(state.keys.set({ 'pre-key': keys as never })).rejects.toThrow();

    expect(await prisma.whatsAppAuth.count({ where: { key: { startsWith: 'pre-key:' } } })).toBe(0);
  });

  it('hands back app-state keys as the protobuf type the library requires', async () => {
    const baileys = await import('@whiskeysockets/baileys');
    const { state } = await loadAuthState(baileys, cipher);
    await state.keys.set({ 'app-state-sync-key': { K1: { keyData: Buffer.from([4, 5, 6]) } } });

    const got = await state.keys.get('app-state-sync-key', ['K1']);

    expect(got['K1']).toBeInstanceOf(baileys.proto.Message.AppStateSyncKeyData);
    expect(Buffer.from(got['K1']!.keyData!).equals(Buffer.from([4, 5, 6]))).toBe(true);
  });

  it('keeps keys of different kinds with the same id apart', async () => {
    const baileys = await import('@whiskeysockets/baileys');
    const { state } = await loadAuthState(baileys, cipher);
    await state.keys.set({
      'pre-key': { '1': { private: Buffer.from([1]), public: Buffer.from([1]) } },
      'sender-key': { '1': Buffer.from([2]) as never },
    });

    expect(Object.keys(await state.keys.get('pre-key', ['1']))).toEqual(['1']);
    expect(Object.keys(await state.keys.get('sender-key', ['1']))).toEqual(['1']);
  });

  it('refuses to load a login written under a different secret', async () => {
    const baileys = await import('@whiskeysockets/baileys');
    await (await loadAuthState(baileys, cipher)).saveCreds();

    const other = createAuthCipher('a-different-integration-secret-also-long-enough-to-pass');

    await expect(loadAuthState(baileys, other)).rejects.toThrow(/could not be decrypted/i);
  });

  it('clears everything on unlink', async () => {
    const baileys = await import('@whiskeysockets/baileys');
    const { state, saveCreds } = await loadAuthState(baileys, cipher);
    await saveCreds();
    await state.keys.set({ 'pre-key': { '1': { private: Buffer.from([1]), public: Buffer.from([1]) } } });

    await clearAuthState();

    expect(await prisma.whatsAppAuth.count()).toBe(0);
  });
});

suite('WhatsApp: single-holder lease', () => {
  beforeAll(() => migrateTestDatabase());
  beforeEach(async () => {
    await prisma.whatsAppLease.deleteMany({});
  });
  afterAll(() => prisma.$disconnect());

  it('is given to the first to ask', async () => {
    expect(await databaseLease.acquire('a')).toBe(true);
  });

  it('is refused to a second while the first holds it', async () => {
    await databaseLease.acquire('a');

    expect(await databaseLease.acquire('b')).toBe(false);
    expect((await prisma.whatsAppLease.findUniqueOrThrow({ where: { id: 1 } })).holder).toBe('a');
  });

  it('is renewed by its holder, pushing the expiry out', async () => {
    await databaseLease.acquire('a');
    await prisma.$executeRaw`UPDATE "WhatsAppLease" SET "expiresAt" = NOW() + interval '5 seconds'`;

    expect(await databaseLease.acquire('a')).toBe(true);

    const { expiresAt } = await prisma.whatsAppLease.findUniqueOrThrow({ where: { id: 1 } });
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan((LEASE_SECONDS - 5) * 1000);
  });

  it('can be taken over once its holder has stopped renewing', async () => {
    await databaseLease.acquire('a');
    await prisma.$executeRaw`UPDATE "WhatsAppLease" SET "expiresAt" = NOW() - interval '1 second'`;

    expect(await databaseLease.acquire('b')).toBe(true);
    // And the old holder cannot quietly reclaim it.
    expect(await databaseLease.acquire('a')).toBe(false);
  });

  it('is released by its holder, so the next does not wait out the expiry', async () => {
    await databaseLease.acquire('a');

    await databaseLease.release('a');

    expect(await databaseLease.acquire('b')).toBe(true);
  });

  it('is not released by someone who does not hold it', async () => {
    await databaseLease.acquire('a');

    await databaseLease.release('b');

    expect(await databaseLease.acquire('b')).toBe(false);
  });

  it('goes to exactly one of many racing for it', async () => {
    const holders = Array.from({ length: 12 }, () => randomUUID());

    const results = await Promise.all(holders.map((holder) => databaseLease.acquire(holder)));

    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

suite('WhatsApp: who can see and do what', () => {
  let app: Express;
  let adminCookies: string[];
  let senderCookies: string[];
  let staffCookies: string[];

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));

    const role = await prisma.role.create({
      data: {
        slug: 'sender',
        name: 'Sender',
        permissions: { create: [{ permission: PERMISSIONS.WHATSAPP_SEND }] },
      },
    });
    senderCookies = await signIn(app, await createTestUser({ roleId: role.id }));
  });

  it('reports that it is off, by default', async () => {
    const response = await request(app).get('/api/whatsapp/status').set('Cookie', adminCookies).expect(200);

    expect(response.body.data).toMatchObject({ enabled: false, state: 'DISABLED', qr: null, phone: null });
  });

  it('turns away anyone who is not signed in', async () => {
    await request(app).get('/api/whatsapp/status').expect(401);
    await request(app).post('/api/whatsapp/link').expect(401);
    await request(app).post('/api/whatsapp/disconnect').expect(401);
    await request(app).post('/api/whatsapp/relink').expect(401);
    await request(app).post('/api/whatsapp/reconnect').expect(401);
  });

  it('gives the administrator the permissions through the migration, not just the catalogue', async () => {
    const admin = await prisma.role.findUniqueOrThrow({ where: { slug: 'administrator' }, include: { permissions: true } });

    const held = admin.permissions.map((row) => row.permission);
    expect(held).toContain(PERMISSIONS.WHATSAPP_MANAGE);
    expect(held).toContain(PERMISSIONS.WHATSAPP_SEND);
  });

  it('keeps staff out unless they have been given it', async () => {
    await request(app).get('/api/whatsapp/status').set('Cookie', staffCookies).expect(403);
    await request(app).post('/api/whatsapp/link').set('Cookie', staffCookies).expect(403);
    await request(app).post('/api/whatsapp/disconnect').set('Cookie', staffCookies).expect(403);
  });

  it('lets someone who may only send see the status, but not link or unlink', async () => {
    await request(app).get('/api/whatsapp/status').set('Cookie', senderCookies).expect(200);
    await request(app).post('/api/whatsapp/link').set('Cookie', senderCookies).expect(403);
    await request(app).post('/api/whatsapp/disconnect').set('Cookie', senderCookies).expect(403);
    await request(app).post('/api/whatsapp/relink').set('Cookie', senderCookies).expect(403);
    await request(app).post('/api/whatsapp/reconnect').set('Cookie', senderCookies).expect(403);
  });

  it('shows the QR code to the manager and withholds it from a sender', async () => {
    vi.spyOn(whatsapp, 'getStatus').mockReturnValue({
      enabled: true,
      state: 'WAITING_FOR_SCAN',
      qr: 'data:image/png;base64,SECRET',
      phone: null,
      connectedAt: null,
      message: null,
      retryInSeconds: null,
      attempts: null,
    });

    const manager = await request(app).get('/api/whatsapp/status').set('Cookie', adminCookies).expect(200);
    const sender = await request(app).get('/api/whatsapp/status').set('Cookie', senderCookies).expect(200);

    expect(manager.body.data.qr).toBe('data:image/png;base64,SECRET');
    expect(sender.body.data.qr).toBeNull();
    expect(JSON.stringify(sender.body)).not.toContain('SECRET');
    expect(sender.body.data.state).toBe('WAITING_FOR_SCAN');
  });

  it('answers a request to link with a clear conflict while it is switched off', async () => {
    const response = await request(app).post('/api/whatsapp/link').set('Cookie', adminCookies).expect(409);

    expect(response.body.error.message).toMatch(/switched off/i);
  });

  it('answers a request to unlink with a clear conflict while it is switched off', async () => {
    await request(app).post('/api/whatsapp/disconnect').set('Cookie', adminCookies).expect(409);
  });

  it('returns the new status after starting to link', async () => {
    const startLinking = vi.spyOn(whatsapp, 'startLinking').mockResolvedValue(undefined);
    vi.spyOn(whatsapp, 'getStatus').mockReturnValue({
      enabled: true,
      state: 'WAITING_FOR_SCAN',
      qr: null,
      phone: null,
      connectedAt: null,
      message: null,
      retryInSeconds: null,
      attempts: null,
    });

    const response = await request(app).post('/api/whatsapp/link').set('Cookie', adminCookies).expect(200);

    expect(startLinking).toHaveBeenCalledOnce();
    expect(response.body.data.state).toBe('WAITING_FOR_SCAN');
  });

  it('unlinks on request and answers with nothing', async () => {
    const unlink = vi.spyOn(whatsapp, 'unlink').mockResolvedValue(undefined);

    await request(app).post('/api/whatsapp/disconnect').set('Cookie', adminCookies).expect(204);

    expect(unlink).toHaveBeenCalledOnce();
  });

  it('answers unlink-and-link-again and try-now with a clear conflict while it is switched off', async () => {
    await request(app).post('/api/whatsapp/relink').set('Cookie', adminCookies).expect(409);
    await request(app).post('/api/whatsapp/reconnect').set('Cookie', adminCookies).expect(409);
  });

  it('unlinks and starts a new link in one step, answering with the new status', async () => {
    const relink = vi.spyOn(whatsapp, 'relink').mockResolvedValue(undefined);
    vi.spyOn(whatsapp, 'getStatus').mockReturnValue({
      enabled: true,
      state: 'CONNECTING',
      qr: null,
      phone: null,
      connectedAt: null,
      message: null,
      retryInSeconds: null,
      attempts: null,
    });

    const response = await request(app).post('/api/whatsapp/relink').set('Cookie', adminCookies).expect(200);

    expect(relink).toHaveBeenCalledOnce();
    expect(response.body.data.state).toBe('CONNECTING');
  });

  it('tries to reconnect at once on request, answering with the new status', async () => {
    const retryNow = vi.spyOn(whatsapp, 'retryNow').mockResolvedValue(undefined);
    vi.spyOn(whatsapp, 'getStatus').mockReturnValue({
      enabled: true,
      state: 'CONNECTING',
      qr: null,
      phone: '+92 ••••••4567',
      connectedAt: null,
      message: null,
      retryInSeconds: null,
      attempts: 3,
    });

    const response = await request(app).post('/api/whatsapp/reconnect').set('Cookie', adminCookies).expect(200);

    expect(retryNow).toHaveBeenCalledOnce();
    expect(response.body.data).toMatchObject({ state: 'CONNECTING', attempts: 3 });
  });
});

describe('WhatsApp: temporary upload files', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'wa-sweep-'));
  });

  async function make(name: string, ageMs: number): Promise<void> {
    const file = path.join(directory, name);
    await writeFile(file, 'x');
    const when = new Date(Date.now() - ageMs);
    await utimes(file, when, when);
  }

  const stale = STALE_AFTER_MS + 60_000;

  it('removes the library’s leftovers once they are old enough to be abandoned', async () => {
    await make('document3EB0A1B2C3D4E5F6A7B8C9-enc', stale);
    await make('document3EB0A1B2C3D4E5F6A7B8C9-original', stale);
    await make('document3EB0A1B2C3D4E5F6A7B8C9', stale);

    const removed = await sweepStaleMediaTempFiles(Date.now(), directory);

    expect(removed).toBe(3);
    expect(await readdir(directory)).toEqual([]);
    await rm(directory, { recursive: true, force: true });
  });

  it('leaves alone an upload that is still in progress', async () => {
    await make('document3EB0A1B2C3D4E5F6A7B8C9-enc', 10_000);

    expect(await sweepStaleMediaTempFiles(Date.now(), directory)).toBe(0);
    expect(await readdir(directory)).toHaveLength(1);
    await rm(directory, { recursive: true, force: true });
  });

  it('leaves alone anything that is not exactly the library’s own naming', async () => {
    const others = [
      'document3EB0A1B2C3D4E5F6A7B8C9-enc.pdf',
      'document3EB0A1B2C3D4E5F6A7-enc',
      'document3EB0a1b2c3d4e5f6a7b8c9-enc',
      'image3EB0A1B2C3D4E5F6A7B8C9-enc',
      'my-document3EB0A1B2C3D4E5F6A7B8C9',
      'notes.txt',
    ];
    for (const name of others) await make(name, stale);

    expect(await sweepStaleMediaTempFiles(Date.now(), directory)).toBe(0);
    expect((await readdir(directory)).sort()).toEqual([...others].sort());
    await rm(directory, { recursive: true, force: true });
  });

  it('does not fail when the folder is missing', async () => {
    await expect(sweepStaleMediaTempFiles(Date.now(), path.join(directory, 'nope'))).resolves.toBe(0);
    await rm(directory, { recursive: true, force: true });
  });
});
