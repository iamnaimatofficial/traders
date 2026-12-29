import { expect, fillCart, fillDetails, isPhone, test } from './helpers';

const place = (page) => page.getByRole('button', { name: /^Place order/ });

/** Changes what the browser says the total is, for the next order only: to the server that is a price that changed. */
const pretendTotal = (page, from, to) =>
  page.route(
    '**/checkout',
    async (route) => {
      const request = route.request();
      if (request.method() !== 'POST') return route.fallback();
      await route.continue({ postData: request.postData().replace(new RegExp(`(name="[\\d_]*expectedTotal"\r\n\r\n)${from}`), `$1${to}`) });
    },
    { times: 1 },
  );

test('from a product to a placed order that can be tracked and cancelled', async ({ page }) => {
  await page.goto('/product/spicy-nimko');
  await page.getByRole('button', { name: /^Add to cart Rs/ }).click();
  await page.getByRole('link', { name: /^See cart/ }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Checkout' }).click();
  await fillDetails(page);
  await place(page).click();
  await expect(page).toHaveURL(/\/orders\/TEST-\d{6}\/placed$/);
  await expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible();
  await expect(page.locator('#main').filter({ visible: true })).toContainText('Rs 600');

  await page.getByRole('link', { name: 'Track order' }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/orders\/TEST-\d{6}$/);
  await page.getByRole('button', { name: 'Cancel order' }).click();
  await page.getByRole('button', { name: 'Yes, cancel it' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2 }).filter({ visible: true }).filter({ hasText: /cancel/i })).toBeVisible();
});

test('missing details are named, and the first one gets the cursor', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 1 });
  await page.goto('/checkout');
  await page.getByLabel('Name or shop name').fill('Test Store');
  await page.getByLabel('Phone number').fill('123');
  await place(page).click();
  await expect(page.getByLabel('Phone number')).toBeFocused();
  await expect(page.getByLabel('Phone number')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Delivery address')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Name or shop name')).toHaveValue('Test Store');
  await page.getByRole('radio', { name: /I will collect/ }).check({ force: true });
  await expect(page.getByLabel('Delivery address')).toHaveCount(0);
});

test('pressing twice makes one order, and the cart is then empty', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 1 });
  await page.goto('/checkout');
  await fillDetails(page);
  await place(page).dblclick();
  await expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible();
  const saved = await page.evaluate(() => [JSON.parse(localStorage.getItem('shop-orders')).state.orders.length, Object.keys(JSON.parse(localStorage.getItem('shop-cart')).state.items).length]);
  expect(saved).toEqual([1, 0]);
});

test('without internet nothing is lost, and it can be sent again', async ({ page, context }) => {
  await fillCart(page, { 'nimko:carton': 1 });
  await page.goto('/checkout');
  await fillDetails(page);
  await page.setViewportSize({ width: page.viewportSize().width, height: 640 });
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await context.setOffline(true);
  await place(page).click();
  await expect(page.getByText('We could not confirm your order.')).toBeInViewport();
  await expect(page.getByLabel('Name or shop name')).toHaveValue('Test Store');
  await context.setOffline(false);
  await place(page).click();
  await expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible();
});

test('the server sets the price: a changed total must be agreed to', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 1 });
  await page.goto('/checkout');
  await fillDetails(page);
  await pretendTotal(page, 600, 500);
  await place(page).click();
  await expect(page.getByText('A price has changed.')).toBeInViewport();
  await place(page).click();
  await expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible();
});

test('details are remembered for the next order, and order again fills the cart', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 2 });
  await page.goto('/checkout');
  await fillDetails(page);
  await place(page).click();
  await expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible();
  await page.goto('/orders');
  if (isPhone(page)) await page.getByRole('link', { name: /^TEST-/ }).click();
  await page.getByRole('button', { name: 'Order again' }).filter({ visible: true }).click();
  await expect(page.getByRole('dialog', { name: 'Your cart' })).toContainText('Rs 1,200');
  await page.getByRole('dialog').getByRole('link', { name: 'Checkout' }).click();
  await expect(page.getByLabel('Name or shop name')).toHaveValue('Test Store');
  await expect(page.getByLabel('Delivery address')).toHaveValue('Shop 1, Test Bazaar');
});

test('sample orders show every status, and only a pending one can be cancelled', async ({ page }) => {
  await page.goto('/orders');
  await expect(page.getByText('No orders yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Add sample orders' }).click();
  for (const status of ['Dispatched', 'Processing', 'Confirmed', 'Delivered', 'Cancelled']) {
    await expect(page.getByRole('listitem').filter({ hasText: status }).filter({ visible: true }).first()).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
});

test('an order is found by its number and phone, not by the number alone', async ({ page }) => {
  await page.goto('/orders');
  await page.getByRole('button', { name: 'Add sample orders' }).click();
  await page.goto('/orders/find');
  await page.getByLabel('Order number').fill('test-000412');
  await page.getByLabel('Phone number').fill('03111111111');
  await page.getByRole('button', { name: 'Find the order' }).click();
  await expect(page.getByText('We could not find that order.')).toBeVisible();
  await page.getByLabel('Phone number').fill('+92 300 0000000');
  await page.getByRole('button', { name: 'Find the order' }).click();
  await expect(page).toHaveURL('/orders/TEST-000412');
});

test('an order that is not on this device is explained', async ({ page }) => {
  await page.goto('/orders/TEST-999999');
  await expect(page.getByText('That order is not on this device.')).toBeVisible();
});

test('a new cart forgets the price notice of the old one', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 1 });
  await page.goto('/checkout');
  await fillDetails(page);
  await pretendTotal(page, 600, 500);
  await place(page).click();
  await expect(page.getByText('A price has changed.')).toBeInViewport();
  await page.getByRole('link', { name: /^(Change|Back to cart)$/ }).filter({ visible: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'One more Spicy Nimko, Carton of 60' }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Checkout' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('A price has changed.')).toHaveCount(0);
  await expect(page.getByLabel('Name or shop name')).toHaveValue('Test Store');
  await place(page).click();
  await expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible();
  await expect(page.locator('#main').filter({ visible: true })).toContainText('Rs 1,200');
});

test('a question left open is closed after Back', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 1 });
  await page.goto('/checkout');
  await fillDetails(page);
  await place(page).click();
  await page.getByRole('link', { name: 'Track order' }).filter({ visible: true }).click();
  await page.getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await page.goForward();
  await expect(page.getByRole('button', { name: 'Cancel order' })).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('an old order without what is no longer sold can be ordered again', async ({ page }) => {
  await page.goto('/orders');
  await page.getByRole('button', { name: 'Add sample orders' }).click();
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('shop-orders'));
    saved.state.orders[0].lines[0].key = 'gone:carton';
    localStorage.setItem('shop-orders', JSON.stringify(saved));
  });
  await page.goto('/orders/TEST-000418');
  await page.getByRole('button', { name: 'Order again' }).filter({ visible: true }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Checkout' })).toBeVisible();
});
