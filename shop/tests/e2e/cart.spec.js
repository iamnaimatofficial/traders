import { expect, fillCart, isPhone, test } from './helpers';

test('the cart opens over the page, and Back closes it', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 2 });
  await page.goto('/products');
  await page.getByRole('link', { name: 'Cart, 1 item' }).filter({ visible: true }).click();
  const panel = page.getByRole('dialog', { name: 'Your cart' });
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL('/cart');
  await page.goBack();
  await expect(panel).toHaveCount(0);
  await expect(page).toHaveURL('/products');

  await page.getByRole('link', { name: 'Cart, 1 item' }).filter({ visible: true }).click();
  await expect(panel).toBeVisible();
  await page.getByRole('button', { name: 'Close cart' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page).toHaveURL('/products');
});

test('going to checkout and home from the panel leaves no panel behind', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 2 });
  await page.goto('/');
  await page.getByRole('link', { name: 'Cart, 1 item' }).filter({ visible: true }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Checkout' }).click();
  await expect(page).toHaveURL('/checkout');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Place order/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog', { name: 'Your cart' })).toBeVisible();
  await page.getByRole('button', { name: 'Close cart' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the cart is a full page after a reload, and keeps its items', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 2 });
  await page.goto('/cart');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'One more Spicy Nimko, Carton of 60' }).click();
  await expect(page.locator('#main')).toContainText('Rs 1,800');
  await page.reload();
  await expect(page.locator('#main')).toContainText('Rs 1,800');
});

test('stock that fell and products that left must be settled first', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 1, 'slanty:carton': 5, 'gone:carton': 1 });
  await page.goto('/cart');
  await expect(page.getByRole('button', { name: 'Checkout' })).toBeDisabled();
  await page.getByRole('button', { name: 'Change to 3' }).click();
  await page.getByRole('button', { name: 'Remove it from the cart' }).click();
  await expect(page.getByRole('link', { name: 'Checkout' })).toBeVisible();
});

test('removing the last item shows an empty cart', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 1 });
  await page.goto('/cart');
  await page.getByRole('button', { name: 'Remove Spicy Nimko, Carton of 60' }).click();
  await expect(page.getByText('Your cart is empty.')).toBeVisible();
});

test('two open tabs show the same cart', async ({ page, context }) => {
  await page.goto('/products');
  const other = await context.newPage();
  await other.goto('/products');
  await other.getByRole('button', { name: 'Add carton of Spicy Nimko' }).click();
  await expect(page.getByRole('link', { name: 'Cart, 1 item' }).filter({ visible: true })).toBeVisible();
});

test('the panel keeps the keyboard inside and closes with Escape', async ({ page }) => {
  test.skip(isPhone(page));
  await fillCart(page, { 'nimko:carton': 2 });
  await page.goto('/products');
  await page.getByRole('link', { name: 'Cart, 1 item' }).filter({ visible: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  for (let press = 0; press < 12; press += 1) await page.keyboard.press('Tab');
  expect(await page.evaluate(() => Boolean(document.activeElement.closest('[role="dialog"]')) || document.activeElement.hasAttribute('data-base-ui-focus-guard') || document.activeElement === document.body)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL('/products');
});

test('minus takes one packet even when the cartons beside it are over the stock', async ({ page }) => {
  await fillCart(page, { 'slanty:carton': 5, 'slanty:packet': 20 });
  await page.goto('/cart');
  await page.getByRole('button', { name: 'One less Meri Slanty, Single packet' }).click();
  await expect(page.getByRole('textbox', { name: 'Quantity of Meri Slanty, Single packet' })).toHaveValue('19');
});

test('the way back from checkout does not go round in a circle', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 1 });
  await page.goto('/checkout');
  await page.getByRole('link', { name: isPhone(page) ? 'Back to your cart' : 'Back to cart' }).filter({ visible: true }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Continue shopping' }).click();
  await expect(page).toHaveURL('/products');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the cart link does nothing on the cart page', async ({ page }) => {
  test.skip(isPhone(page));
  await fillCart(page, { 'nimko:carton': 1 });
  await page.goto('/cart');
  await page.getByRole('banner').getByRole('link', { name: 'Cart, 1 item' }).click();
  await page.waitForTimeout(400);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL('/cart');
});
