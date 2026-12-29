import { expect, fillCart, isPhone, test } from './helpers';

const section = (page, name) => page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) }).filter({ visible: true });

test('the homepage names what it counted, and shows a product in one list only', async ({ page }) => {
  await page.goto('/');
  const shown = [];
  for (const title of [/^(Best sellers this month|Featured)$/, 'Selling faster this month', 'New in the shop']) {
    const list = section(page, title).getByRole('listitem').locator('a[href^="/product/"]');
    await expect(list.first()).toBeVisible();
    shown.push(...(await list.allTextContents()));
  }
  expect(new Set(shown).size).toBe(shown.length);
  // Nothing was ordered on this device yet.
  await expect(page.getByRole('heading', { name: 'Buy again' })).toHaveCount(0);
});

test('after an order the homepage offers it again', async ({ page }) => {
  await page.goto('/orders');
  await page.getByRole('button', { name: 'Add sample orders' }).click();
  await page.goto('/');
  const again = section(page, 'Buy again');
  await again.getByRole('button', { name: /^Add/ }).first().click();
  await expect(page.getByRole('link', { name: 'Cart, 1 item' }).filter({ visible: true })).toBeVisible();
  await page.getByRole('button', { name: 'Repeat last order' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Your cart' })).toBeVisible();
});

test('quick order: numbers typed in a list go to the cart together', async ({ page }) => {
  await page.goto('/quick-order');
  const list = page.getByRole('complementary', { name: 'Your list' });
  await expect(list.getByRole('button', { name: 'Add all to cart' })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Quantity of Spicy Nimko, Carton of 60' }).fill('2');
  // It counts while it is typed.
  await expect(list).toContainText('Rs 1,200');
  const few = page.getByRole('textbox', { name: 'Quantity of Meri Slanty, Carton of 60' });
  await few.fill('500');
  await few.blur();
  await expect(few).toHaveValue('3');
  await page.getByRole('group', { name: 'Category' }).getByRole('button', { name: 'Croakers' }).click();
  await expect(page.getByRole('list', { name: 'Products' }).getByRole('listitem')).toHaveCount(3);
  await expect(list).toContainText('Rs 3,000');
  await list.getByRole('button', { name: 'Add all to cart' }).click();
  await expect(page.getByRole('dialog', { name: 'Your cart' })).toContainText('Rs 3,000');
  await page.goto('/quick-order');
  await expect(page.getByRole('textbox', { name: 'Quantity of Spicy Nimko, Carton of 60' })).toHaveValue('');
});

test('quick order can start from the last order', async ({ page }) => {
  await page.goto('/orders');
  await page.getByRole('button', { name: 'Add sample orders' }).click();
  await page.goto('/quick-order');
  await page.getByRole('button', { name: 'Fill in my last order' }).click();
  await expect(page.getByRole('complementary', { name: 'Your list' }).getByRole('button', { name: 'Add all to cart' })).toBeEnabled();
});

test('things bought together are added in one go, without the one left out', async ({ page }) => {
  await page.goto('/product/spicy-nimko');
  const together = section(page, 'Often bought together');
  await together.getByRole('checkbox').last().uncheck();
  await together.getByRole('button', { name: 'Add all 2' }).click();
  await expect(together.getByRole('status')).toContainText('2 products added');
  await expect(page.getByRole('link', { name: 'Cart, 2 items' }).filter({ visible: true }).first()).toBeVisible();
});

test('the cart suggests what others bought with it, never what is in it', async ({ page }) => {
  await fillCart(page, { 'nimko:carton': 1 });
  await page.goto('/cart');
  const more = section(page, 'Often bought with what is in your cart');
  await expect(more.getByRole('link').filter({ visible: true }).first()).toBeVisible();
  await expect(more).not.toContainText('Spicy Nimko');
});

test('the pack chosen on a card is the one that is added', async ({ page }) => {
  await page.goto('/products?q=nimko');
  const card = page.getByRole('article');
  await card.getByRole('group', { name: 'Packs of Spicy Nimko' }).getByRole('button', { name: 'Packet' }).click();
  await expect(card).toContainText('Rs 10');
  await card.getByRole('button', { name: 'Add packet of Spicy Nimko' }).click();
  await page.goto('/cart');
  await expect(page.getByRole('list', { name: 'Items in your cart' })).toContainText('Single packet');
});

test('every page can be left through the menu', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Quick order' }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL('/quick-order');
  await expect(page.getByRole('heading', { level: 1, name: 'Quick order' })).toBeAttached();
  if (isPhone(page)) await page.getByRole('link', { name: 'Back' }).first().click();
  else await page.getByRole('banner').getByRole('link', { name: 'All products' }).click();
  await expect(page).not.toHaveURL('/quick-order');
});

test('quick order has room for the names beside three packs', async ({ page }) => {
  for (const width of [1024, 1152, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/quick-order');
    const name = page.getByRole('list', { name: 'Products' }).getByRole('link', { name: 'Spicy Nimko' });
    expect((await name.boundingBox()).height, `${width}`).toBeLessThan(30);
  }
});

test('the amount never goes over the stock, also when something else is added meanwhile', async ({ page }) => {
  // 200 packets left: 3 cartons of 60.
  await page.goto('/product/meri-slanty');
  await page.getByRole('radio', { name: /Single packet/ }).check({ force: true });
  const amount = page.getByRole('textbox', { name: 'Quantity of Meri Slanty', exact: true }).filter({ visible: true }).first();
  await amount.fill('200');
  await amount.blur();
  const other = await page.context().newPage();
  await other.goto('/');
  await other.evaluate(() => localStorage.setItem('shop-cart', JSON.stringify({ state: { items: { 'slanty:carton': 1 }, requestId: null }, version: 1 })));
  await expect(amount).toHaveValue('140');
});

test('on the smallest phone the amount stands clear of the quantity', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await fillCart(page, { 'nimko:carton': 12 });
  await page.goto('/cart');
  const line = page.getByRole('list', { name: 'Items in your cart' }).getByRole('listitem').first();
  const more = await line.getByRole('button', { name: /^One more/ }).boundingBox();
  const sum = await line.getByText('Rs 7,200', { exact: true }).boundingBox();
  expect(sum.x >= more.x + more.width || sum.y >= more.y + more.height).toBe(true);
});
