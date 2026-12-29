import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { OWN } from '@/lib/palette';

const shop = { business: { name: 'Madina Cloth House', logo: 'https://pos.example/uploads/a.webp', address: '', hours: '', phones: [] }, palette: OWN, about: '', products: [], categories: [] };
vi.mock('server-only', () => ({}));
vi.mock('@/data/catalogue', () => ({ getShop: async () => shop }));

const { GET } = await import('@/app/brand/[size]/route');
const { brandPicture } = await import('@/lib/seo');
/** Only the POS is made up: the library that draws reads a file of its own with fetch. */
const real = globalThis.fetch;
const answering = (answers) => vi.stubGlobal('fetch', vi.fn((address, ...rest) => (String(address).startsWith('https://pos.example') ? answers() : real(address, ...rest))));
const get = (size, address = brandPicture(shop, size)) => GET(new Request(`https://shop.example${address}`), { params: Promise.resolve({ size }) });
const pixel = async (answer) => [...(await sharp(Buffer.from(await answer.arrayBuffer())).removeAlpha().extract({ left: 24, top: 24, width: 1, height: 1 }).raw().toBuffer())];

describe('the icon of the shop', () => {
  let logo;
  beforeEach(async () => {
    logo = await sharp({ create: { width: 90, height: 90, channels: 3, background: '#B3261E' } }).png().toBuffer();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.unstubAllGlobals());

  test('is the logo, and is kept for good', async () => {
    answering(async () => new Response(logo));
    const answer = await get('48');
    expect(answer.headers.get('cache-control')).toContain('immutable');
    expect(await pixel(answer)).toEqual([0xb3, 0x26, 0x1e]);
  });

  test.each([
    ['cannot be reached', async () => { throw new TypeError('fetch failed'); }],
    ['is no picture', async () => new Response('<h1>Not found</h1>')],
  ])('is not kept while the logo %s, so it is right again soon', async (_, answers) => {
    answering(answers);
    for (const size of ['48', 'share']) {
      const answer = await get(size);
      expect([answer.status, answer.headers.get('content-type')]).toEqual([200, 'image/png']);
      expect(answer.headers.get('cache-control')).not.toContain('immutable');
    }
  });

  test('a made-up address costs no work', async () => {
    const asked = vi.fn();
    vi.stubGlobal('fetch', asked);
    const answer = await get('share', '/brand/share?v=other');
    expect([answer.status, answer.headers.get('location')]).toEqual([302, brandPicture(shop, 'share')]);
    expect(answer.headers.get('cache-control')).not.toContain('immutable');
    expect((await get('9999', '/brand/9999')).status).toBe(404);
    expect(asked).not.toHaveBeenCalled();
  });
});
