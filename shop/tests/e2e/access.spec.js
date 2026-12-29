import AxeBuilder from '@axe-core/playwright';
import { expect, fillCart, isPhone, test } from './helpers';

const check = async (page, name) => {
  // Halfway through a change of colour nothing has its real contrast.
  await page.evaluate(() => Promise.all(document.getAnimations().filter(({ effect }) => effect?.getComputedTiming().endTime !== Infinity).map(({ finished }) => finished.catch(() => null))));
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  expect.soft(violations.map(({ id, nodes }) => `${name}: ${id} ${nodes.map((node) => node.target).join(' | ')}`)).toEqual([]);
};

test('no accessibility faults on the public pages', async ({ page }) => {
  test.setTimeout(90_000);
  const size = page.viewportSize();
  for (const path of ['/', '/products', '/products?q=zzzz', '/quick-order', '/category/croakers', '/product/meri-slanty', '/product/tandoori-kabab', '/nothing', '/orders/find']) {
    await page.setViewportSize(size);
    await page.goto(path);
    // The whole page in view: what happens to be behind the bar at the bottom until somebody scrolls is no fault.
    await page.setViewportSize({ ...size, height: await page.evaluate(() => document.documentElement.scrollHeight) });
    await check(page, path);
  }
});

test('no accessibility faults from the cart to the orders', async ({ page }) => {
  test.setTimeout(90_000);
  await fillCart(page, { 'nimko:carton': 1, 'slanty:carton': 5, 'gone:carton': 1 });
  await page.goto('/cart');
  await check(page, 'cart with problems');
  await page.evaluate(() => localStorage.setItem('shop-cart', JSON.stringify({ state: { items: { 'nimko:carton': 1 }, requestId: 'a'.repeat(32) }, version: 1 })));
  await page.goto('/products');
  await page.getByRole('link', { name: 'Cart, 1 item' }).filter({ visible: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.waitForTimeout(300);
  await check(page, 'cart panel');
  await page.goto('/checkout');
  await page.getByRole('button', { name: /^Place order/ }).click();
  await expect(page.locator('[aria-invalid="true"]').first()).toBeVisible();
  await check(page, 'checkout with errors');
  await page.goto('/orders');
  await check(page, 'no orders');
  await page.getByRole('button', { name: 'Add sample orders' }).click();
  await check(page, 'orders');
  await page.goto('/orders/TEST-000391');
  await check(page, 'cancelled order');
});

test('the keyboard alone can place an order', async ({ page }) => {
  test.skip(isPhone(page));
  const tabTo = async (role, name) => {
    const target = page.getByRole(role, { name }).filter({ visible: true }).first();
    for (let press = 0; press < 60; press += 1) {
      if (await target.evaluate((node) => node === document.activeElement).catch(() => false)) return;
      await page.keyboard.press('Tab');
    }
    throw new Error(`Tab never reached ${name}`);
  };
  await page.goto('/products');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: /Skip/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await tabTo('button', 'Add carton of Spicy Nimko');
  await page.keyboard.press('Enter');
  await page.goto('/cart');
  await tabTo('link', 'Checkout');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/checkout');
  await tabTo('textbox', 'Name or shop name');
  await page.keyboard.type('Test Store');
  await page.keyboard.press('Tab');
  await page.keyboard.type('03000000000');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Shop 1, Test Bazaar');
  await tabTo('button', /^Place order/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible();
});
