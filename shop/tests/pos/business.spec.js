import sharp from 'sharp';
import { expect, isPhone, test } from '../e2e/helpers';
import { office } from './office';

const ABOUT = 'Cloth by the metre, and by the bale.';

/** The office changes whose shop this is, and puts it back afterwards. */
async function another(change) {
  const { name, address, phones, ...rest } = await office('GET', '/business');
  const { version, content } = await office('GET', '/shop-design');
  await change({ business: { ...rest, name, address, phones }, version, content });
  return async () => {
    await office('PUT', '/business', { ...rest, name, address, phones });
    await office('DELETE', '/business/logo');
    const now = await office('GET', '/shop-design');
    await office('PUT', '/shop-design', { version: now.version, content });
  };
}

test('another business gets its own name, logo, phones, address and colours, everywhere', async ({ page }, { project, retry }) => {
  // Its own name each time, so what the shop still remembers of the run before is not taken for this one.
  const NAME = `Al-Madina Cloth House & Tailoring Materials (${project.name} ${retry})`;
  test.setTimeout(150_000);
  const logo = new FormData();
  const drawn = await sharp({ create: { width: 600, height: 200, channels: 3, background: '#176B42' } }).png().toBuffer();
  logo.append('logo', new Blob([drawn], { type: 'image/png' }), 'logo.png');
  const putBack = await another(async ({ business, version, content }) => {
    const phones = [{ label: 'Owner at home', number: '061 4512345' }, { label: null, number: '0300 7654321' }];
    await office('PUT', '/business', { ...business, name: NAME, address: 'Main Bazaar\nMultan', phones });
    await office('POST', '/business/logo', logo);
    await office('PUT', '/shop-design', { version, content: { ...content, look: { main: '#176B42', second: '#FFD84D', about: ABOUT } } });
  });
  try {
    // The shop asks the POS again after 30 seconds.
    await expect(async () => {
      await page.goto('/');
      await expect(page).toHaveTitle(`${NAME}: order online`, { timeout: 1_000 });
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-navy').trim())).toBe('#176B42');
    }).toPass({ timeout: 90_000, intervals: [3_000] });

    const header = page.getByRole('link', { name: NAME }).filter({ visible: true }).first();
    await expect(header).toBeVisible();
    const picture = header.locator('img');
    await expect.poll(() => picture.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator('a[href="tel:0614512345"]').filter({ visible: true }).first()).toBeVisible();
    await expect(page.locator('a[href="tel:03007654321"]').filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText('Main Bazaar').filter({ visible: true })).toHaveCount(1);
    if (!isPhone(page)) await expect(page.getByText(ABOUT)).toBeVisible();

    const html = await (await page.request.get('/')).text();
    for (const old of ['Naimat Traders', 'Owner at home']) expect(html).not.toContain(old);
    expect(await page.locator('meta[name="theme-color"]').getAttribute('content')).toBe('#176B42');
    expect(await page.locator('meta[name="description"]').getAttribute('content')).toBe(ABOUT);

    // The icon is the logo: green in the middle, white around it.
    const icon = await page.request.get(await page.locator('link[rel="icon"]').getAttribute('href'));
    expect([icon.status(), icon.headers()['content-type']]).toEqual([200, 'image/png']);
    expect(icon.headers()['cache-control']).toContain('immutable');
    const { data, info } = await sharp(await icon.body()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([48, 48]);
    const pixel = (x, y) => [...data.subarray((y * 48 + x) * 3, (y * 48 + x) * 3 + 3)];
    expect(pixel(2, 2)).toEqual([255, 255, 255]);
    expect(Math.abs(pixel(24, 24)[1] - 0x6b)).toBeLessThan(8);

    // The first to ask after a change still gets the old one, as with every page.
    const manifest = async () => (await page.request.get('/manifest.webmanifest')).json();
    await expect.poll(manifest, { timeout: 15_000 }).toMatchObject({ name: NAME, theme_color: '#176B42' });
    const share = new URL(await page.locator('meta[property="og:image"]').first().getAttribute('content'));
    const shared = await page.request.get(`${share.pathname}${share.search}`);
    expect([shared.status(), shared.headers()['content-type']]).toEqual([200, 'image/png']);

    await expect(async () => {
      await page.goto('/products');
      await expect(page).toHaveTitle(`All products | ${NAME}`, { timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
  } finally {
    await putBack();
  }
  expect((await office('GET', '/business')).name).toBe('Naimat Traders');
});

test('while the logo cannot be had, the letters of the name stand in', async ({ page }) => {
  test.setTimeout(150_000);
  const logo = new FormData();
  logo.append('logo', new Blob([await sharp({ create: { width: 90, height: 90, channels: 3, background: '#B3261E' } }).png().toBuffer()], { type: 'image/png' }), 'logo.png');
  const putBack = await another(() => office('POST', '/business/logo', logo));
  try {
    await page.route(/_next\/image\?url=.*business|_next\/image\?url=.*logo/i, (route) => route.abort());
    await expect(async () => {
      const html = await (await page.request.get('/')).text();
      expect(html).toContain('<title>Naimat Traders');
      expect(html).toMatch(/_next\/image\?url=[^"]*(business|logo)/i);
    }).toPass({ timeout: 90_000, intervals: [3_000] });
    await page.goto('/');
    await expect(page.getByText('NT', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  } finally {
    await putBack();
  }
});
