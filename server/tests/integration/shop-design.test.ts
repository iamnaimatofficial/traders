import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { Express } from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/config/prisma.js';
import { SKIP_REASON, createBusinessRecord, createTestUser, databaseAvailable, migrateTestDatabase, resetDatabase, signIn, testApp } from '../helpers/database.js';
import { createCategoryRecord, createProductRecord } from '../helpers/master-data.js';
import { SHOP_KEY, setShopKey, shopGet } from '../helpers/shop.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const SAME_ID = '11111111-1111-4111-8111-111111111111';
const LINE = { on: true, text: 'Cash on delivery', pos: 'left', bg: '#10273A', ink: 'auto' };
const item = (overrides: object = {}) => ({
  id: randomUUID(), on: true, style: 'plain', heading: 'Eid offer', text: '', button: 'See products', opens: { to: 'products', id: null },
  pos: 'left', bg: '#B3261E', ink: 'auto', products: [], picture: null, phonePicture: null, alt: '', from: null, until: null, ...overrides,
});
const design = (overrides: object = {}) => ({ line: LINE, banners: [], posters: [], ...overrides });

/** The owner's banners and offers, from the POS to the online shop. */
suite('the design of the online shop', () => {
  let app: Express;
  let owner: string[];
  let categoryId: string;

  beforeAll(() => {
    migrateTestDatabase();
    setShopKey(SHOP_KEY);
    app = testApp();
  });
  afterAll(async () => {
    setShopKey(undefined);
    await rm(env.UPLOAD_ROOT, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    owner = await signIn(app, await createTestUser({ name: 'Naimat', role: 'administrator' }));
    categoryId = (await createCategoryRecord({ name: 'Snacks' })).id;
  });

  const read = (cookies = owner) => request(app).get('/api/shop-design').set('Cookie', cookies);
  const publish = (content: object, version = 0, cookies = owner) => request(app).put('/api/shop-design').set('Cookie', cookies).send({ version, content });
  const inShop = async () => (await shopGet(app, '/catalogue').expect(200)).body.data.design;
  const product = async (data: object = {}, overrides: object = {}) => {
    const { id } = await createProductRecord(categoryId, { currentStock: '100', sellingPrice: '10', ...overrides });
    await prisma.product.update({ where: { id }, data: { showOnline: true, ...data } });
    return id;
  };
  const picture = (colour = '#cc3366', width = 2400) => sharp({ create: { width, height: 780, channels: 3, background: colour } }).png().toBuffer();
  const upload = async (colour?: string, cookies = owner) =>
    request(app).post('/api/shop-design/pictures').set('Cookie', cookies).attach('picture', await picture(colour), { filename: 'eid.png', contentType: 'image/png' });

  it('is only for who manages the business', async () => {
    const staff = await signIn(app, await createTestUser({ role: 'staff' }));
    await read(staff).expect(403);
    await publish(design(), 0, staff).expect(403);
    expect((await upload(undefined, staff)).status).toBe(403);
    await request(app).get('/api/shop-design').expect(401);
  });

  it('starts with a top line that says the smallest order, and the shop is told of no design', async () => {
    const { body } = await read().expect(200);
    expect(body.data).toMatchObject({ version: 0, updatedAt: null, updatedBy: null, uploadsEnabled: true, content: { banners: [], posters: [] } });
    expect(body.data.content.line).toMatchObject({ on: true, text: 'Cash on delivery. Smallest order Rs 1,000.' });
    expect(body.data.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await inShop()).toBeNull();
  });

  it('is published as a whole, and read back as it was', async () => {
    const content = design({ banners: [item(), item({ on: false, heading: '' })], posters: [item({ heading: 'Jam by the carton' })] });
    const { body } = await publish(content).expect(200);
    expect(body.data).toMatchObject({ version: 1, content, updatedBy: 'Naimat' });
    expect((await read()).body.data).toMatchObject({ version: 1, content });

    const shop = await inShop();
    expect(shop.line).toEqual({ text: 'Cash on delivery', pos: 'left', bg: '#10273A', ink: 'auto' });
    expect(shop.banners).toHaveLength(1);
    expect(Object.keys(shop.banners[0]).sort()).toEqual(['alt', 'bg', 'button', 'heading', 'id', 'ink', 'opens', 'phonePicture', 'picture', 'pos', 'products', 'style', 'text']);
    expect(shop.posters.map(({ heading }: { heading: string }) => heading)).toEqual(['Jam by the carton']);
  });

  it('refuses the second of two people who changed the same version', async () => {
    await publish(design({ banners: [item({ heading: 'First' })] })).expect(200);
    for (const version of [0, 7]) {
      const { body } = await publish(design({ banners: [item({ heading: 'Second' })] }), version).expect(409);
      expect(body.error.message).toContain('Reload');
    }
    expect((await read()).body.data.content.banners[0].heading).toBe('First');
    await publish(design(), 1).expect(200);
  });

  it('lets only one of two people publish at the same moment', async () => {
    const answers = await Promise.all([publish(design()), publish(design())]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    const again = await Promise.all([publish(design(), 1), publish(design(), 1)]);
    expect(again.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it.each([
    ['six banners', { banners: Array.from({ length: 6 }, () => item()) }],
    ['four posters', { posters: Array.from({ length: 4 }, () => item()) }],
    ['a heading that is too long', { banners: [item({ heading: 'x'.repeat(61) })] }],
    ['a colour that is not one', { banners: [item({ bg: 'red;background:url(//x)' })] }],
    ['no heading on words alone', { banners: [item({ heading: ' ' })] }],
    ['no product where products are shown', { banners: [item({ style: 'products' })] }],
    ['six products on a banner', { banners: [item({ style: 'products', products: Array.from({ length: 6 }, () => randomUUID()) })] }],
    ['three products on a poster', { posters: [item({ style: 'products', products: Array.from({ length: 3 }, () => randomUUID()) })] }],
    ['no picture where one is shown', { banners: [item({ style: 'picture' })] }],
    ['a picture from another website', { banners: [item({ style: 'picture', picture: 'https://elsewhere.example/x.png' })] }],
    ['a button without the category it opens', { banners: [item({ opens: { to: 'category', id: null } })] }],
    ['an end before the start', { banners: [item({ from: '2026-12-10', until: '2026-12-09' })] }],
    ['a day that does not exist', { banners: [item({ from: '2026-02-31' })] }],
    ['a top line without words', { line: { ...LINE, text: '' } }],
    ['the same banner twice', { banners: [item({ id: SAME_ID }), item({ id: SAME_ID })] }],
  ])('refuses %s', async (_, content) => {
    const { status, body } = await publish(design(content));
    expect(status).toBe(422);
    expect(body.error.message).toBeTruthy();
    expect((await read()).body.data.version).toBe(0);
  });

  describe('the colours of the shop and the words about it', () => {
    const NAVY_AND_YELLOW = { main: '#10273A', second: '#F5C542', about: '' };
    const GREEN = { main: '#176B42', second: '#FFD84D', about: 'Cloth by the metre and the suit.' };

    it('start as navy and yellow, and reach the shop once published', async () => {
      expect((await read()).body.data.content.look).toEqual(NAVY_AND_YELLOW);
      await publish(design({ look: GREEN })).expect(200);
      expect((await read()).body.data.content.look).toEqual(GREEN);
      expect((await inShop()).look).toEqual(GREEN);
    });

    it('a design from before there were colours is still read, with navy and yellow', async () => {
      await prisma.shopDesign.create({ data: { id: 1, content: design({ banners: [item({ heading: 'From before' })] }) } });
      const { content } = (await read()).body.data;
      expect(content.look).toEqual(NAVY_AND_YELLOW);
      expect(content.banners[0].heading).toBe('From before');
      expect((await inShop()).look).toEqual(NAVY_AND_YELLOW);
    });

    it('stay when a page opened before the update publishes without them', async () => {
      await publish(design({ look: GREEN })).expect(200);
      await publish(design({ banners: [item()] }), 1).expect(200);
      expect((await inShop()).look).toEqual(GREEN);
    });

    it.each([
      ['a colour that is none', { ...GREEN, main: 'green' }],
      ['words that are too long', { ...GREEN, about: 'x'.repeat(161) }],
    ])('are refused with %s', async (_what, look) => {
      await publish(design({ look })).expect(422);
    });
  });

  it('keeps an unfinished banner while it is off', async () => {
    await publish(design({ line: { ...LINE, on: false, text: '' }, banners: [item({ on: false, style: 'picture', heading: '' })] })).expect(200);
    expect(await inShop()).toMatchObject({ line: null, banners: [], posters: [] });
  });

  it('shows a banner from its first day to its last, by the clock of the shop', async () => {
    const timezone = 'Pacific/Kiritimati'; // 14 hours ahead, so its day is often not the server's.
    await prisma.business.updateMany({ data: { timezone } });
    const { today } = (await read()).body.data;
    expect(today).toBe(new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date()));
    const day = (offset: number) => new Date(Date.parse(today) + offset * 86_400_000).toISOString().slice(0, 10);
    await publish(design({ banners: [
      item({ heading: 'today', from: today, until: today }),
      item({ heading: 'ended', until: day(-1) }),
      item({ heading: 'soon', from: day(1) }),
      item({ heading: 'always' }),
      item({ heading: 'off', on: false }),
    ] })).expect(200);
    expect((await inShop()).banners.map(({ heading }: { heading: string }) => heading)).toEqual(['today', 'always']);
  });

  it('leaves out products that cannot be bought now, and a banner that has none left', async () => {
    const [here, hidden, empty] = [await product(), await product({ showOnline: false }), await product({}, { currentStock: '0' })];
    await publish(design({ banners: [
      item({ style: 'products', heading: 'some', products: [hidden, empty, here, randomUUID()] }),
      item({ style: 'products', heading: 'none', products: [hidden, empty] }),
    ] })).expect(200);
    const { banners } = await inShop();
    expect(banners).toHaveLength(1);
    expect(banners[0].products).toEqual([here]);
  });

  it('opens all products when what the button opened is not in the shop', async () => {
    const [here, hidden] = [await product(), await product({ showOnline: false })];
    const other = (await createCategoryRecord({ name: 'Empty' })).id;
    const opens = [{ to: 'category', id: categoryId }, { to: 'category', id: other }, { to: 'product', id: here }, { to: 'product', id: hidden }, { to: 'quick', id: null }];
    await publish(design({ banners: opens.map((each) => item({ opens: each })) })).expect(200);
    const all = { to: 'products', id: null };
    expect((await inShop()).banners.map((each: { opens: object }) => each.opens)).toEqual([opens[0], all, opens[2], all, opens[4]]);
  });

  it.each([['nonsense', { banners: 'x' }], ['an older shape', {}]])('a design the server cannot read (%s) is no design, not an error', async (_, content) => {
    await prisma.shopDesign.create({ data: { content } });
    expect(await inShop()).toBeNull();
    const { body } = await read().expect(200);
    expect(body.data).toMatchObject({ version: 1, content: { banners: [], posters: [] } });
    await publish(design(), 1).expect(200);
  });

  it('the shop stays open while the database has not been updated yet', async () => {
    const id = await product();
    await prisma.$executeRaw`ALTER TABLE "ShopDesign" RENAME TO "ShopDesignAway"`;
    try {
      const { body } = await shopGet(app, '/catalogue').expect(200);
      expect(body.data.design).toBeNull();
      expect(body.data.products[0].id).toBe(id);
    } finally {
      await prisma.$executeRaw`ALTER TABLE "ShopDesignAway" RENAME TO "ShopDesign"`;
    }
  });

  describe('its pictures', () => {
    const fileOf = (url: string) => path.join(env.UPLOAD_ROOT, url.replace('/uploads/', ''));
    const shows = (url: string) => design({ banners: [item({ style: 'picture', heading: '', picture: url, alt: 'Eid offer, 10% off' })] });
    const yesterday = () => prisma.shopPicture.updateMany({ data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });

    it('are uploaded first and shown once published', async () => {
      const { status, body } = await upload();
      expect(status).toBe(200);
      expect(body.data.url).toMatch(/^\/uploads\/banners\/[0-9a-f-]+\.png$/);
      expect(existsSync(fileOf(body.data.url))).toBe(true);
      await publish(shows(body.data.url)).expect(200);
      expect((await inShop()).banners[0]).toMatchObject({ picture: body.data.url, alt: 'Eid offer, 10% off', heading: '' });
    });

    it('need words, on them or about them', async () => {
      const { url } = (await upload()).body.data;
      await publish(design({ banners: [item({ style: 'picture', heading: '', picture: url })] })).expect(422);
      await publish(design({ banners: [item({ style: 'picture', heading: 'Eid offer', picture: url })] })).expect(200);
    });

    it('must be pictures', async () => {
      const answer = await request(app).post('/api/shop-design/pictures').set('Cookie', owner).attach('picture', Buffer.from('<svg/>'), { filename: 'x.png', contentType: 'image/png' });
      expect(answer.status).toBe(422);
      expect((await request(app).post('/api/shop-design/pictures').set('Cookie', owner)).status).toBe(422);
      expect(await prisma.shopPicture.count()).toBe(0);
    });

    it('go when nothing shows them, but not while a customer’s page may still', async () => {
      const [first, second, unused] = [(await upload('#111111')).body.data.url, (await upload('#222222')).body.data.url, (await upload('#333333')).body.data.url];
      await publish(shows(first)).expect(200);
      // Uploaded today: somebody may be about to publish it.
      expect(existsSync(fileOf(unused))).toBe(true);
      await yesterday();
      await publish(shows(second), 1).expect(200);
      expect([first, second, unused].map((url) => existsSync(fileOf(url)))).toEqual([true, true, false]);
      await publish(shows(second), 2).expect(200);
      expect([first, second].map((url) => existsSync(fileOf(url)))).toEqual([false, true]);
      expect((await prisma.shopPicture.findMany()).map(({ url }) => url)).toEqual([second]);
    });
  });
});
