import { expect, test } from '@playwright/test';
import { filled } from './office';

// This shop was built while the POS had no online shop (run.mjs), as when SHOP_API_KEY is not set yet.
test.use({ baseURL: filled.awayShop });

const door = (mode) => fetch(filled.awayDoor, { method: 'POST', body: mode });
const away = (page) => page.getByRole('heading', { name: 'The shop is not available right now.' });
const product = '/product/mango-juice-t-3';

test('a shop built without the POS says so on every page, keeps the cart, and opens by itself', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'Once this shop has opened, it does not close again.');
  test.setTimeout(100_000);
  const key = `${filled.products.steady.id}:${filled.products.steady.pcs}`;
  await page.addInitScript((item) => localStorage.getItem('shop-cart') ?? localStorage.setItem('shop-cart', JSON.stringify({ state: { items: { [item]: 120 } }, version: 1 })), key);

  for (const path of ['/', '/products', '/category/cold-drinks', '/cart', '/checkout', '/orders', '/orders/find', product]) {
    await page.goto(path);
    await expect(away(page), path).toBeVisible();
    await expect(page).not.toHaveTitle(/not found/i);
    await expect(page.locator('meta[name=robots][content=noindex]').first()).toBeAttached();
  }
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(away(page)).toBeVisible();

  await door('up');
  await expect(page.getByRole('heading', { name: 'Mango Juice' })).toBeVisible({ timeout: 25_000 });
  await expect(away(page)).toHaveCount(0);
  await page.goto('/cart');
  await expect(page.getByRole('heading', { name: 'Your cart' })).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText('Spicy Nimko').first()).toBeVisible();

  // Open once is open: the POS going away now leaves the products on the page.
  await door('off');
  await page.waitForTimeout(32_000);
  for (let visit = 0; visit < 3; visit += 1) {
    await page.goto(product);
    await expect(page.getByRole('heading', { name: 'Mango Juice' })).toBeVisible();
    await page.waitForTimeout(1_000);
  }
});
