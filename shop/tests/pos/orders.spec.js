import { readFileSync } from 'node:fs';
import { expect, fillCart, fillDetails, isPhone, test as base } from '../e2e/helpers';
import { confirm, door, filled, logs, office, onlineOrders, orderOf, smallestOrder, step } from './office';

let visitor = 0;

// Each test is a customer of its own, so one does not use up another's tries.
const test = base.extend({
  context: async ({ context }, provide, { project }) => {
    visitor += 1;
    await context.setExtraHTTPHeaders({ 'x-forwarded-for': `203.0.${project.name === 'phone' ? 113 : 114}.${visitor}` });
    await provide(context);
  },
});

test.afterEach(() => door('up'));

const { products } = filled;
const item = (product, unit) => `${product.id}:${product[unit]}`;
const enough = { [item(products.steady, 'ctn')]: 2, [item(products.steady, 'pcs')]: 3 }; // Rs 1,110
const newId = () => crypto.randomUUID().replaceAll('-', '');

const place = (page) => page.getByRole('button', { name: /^Place order/ });
const placed = (page) => expect(page.getByRole('heading', { name: 'Order placed' })).toBeVisible();
const comeBack = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const numberOf = (page) => page.url().match(/\/orders\/([^/#]+)/)[1];
const news = (page, text) => expect(page.getByRole('heading', { level: 2, name: text }).filter({ visible: true })).toBeVisible();

/** From a filled cart to the "Order placed" page. */
async function order(page, items = enough) {
  await fillCart(page, items, newId());
  await page.goto('/checkout');
  await fillDetails(page);
  await place(page).click();
  await placed(page);
  return numberOf(page);
}

test('the shop shows what the POS has, and nothing it must keep to itself', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('This shop is not open yet. Please do not order.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Featured' })).toBeVisible();
  const card = page.getByRole('article').filter({ hasText: 'Spicy Nimko' }).first();
  await expect(card).toContainText('Rs 540');
  await expect(card).toContainText('Rs 9 a piece');
  await expect(card.getByRole('group').getByRole('button')).toHaveCount(2);
  const picture = card.locator('img');
  await expect.poll(() => picture.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);

  await page.goto('/products?q=cola');
  await expect(page.getByRole('article').filter({ hasText: 'Empty Shelf Cola' })).toContainText('Out of stock');
  const html = await (await page.request.get('/products')).text();
  for (const secret of ['Secret Product', 'Private Name In The Books', 'purchasePrice', '600000', process.env.POS_KEY ?? 'browser-test-key']) expect(html).not.toContain(secret);
});

test('banners published in the POS reach the shop, with prices from the POS', async ({ page }, { project }) => {
  test.setTimeout(100_000);
  const heading = `Snacks for ${project.name} شاپ`;
  const { version, content } = await office('GET', '/shop-design');
  const item = { id: crypto.randomUUID(), on: true, style: 'products', heading, text: 'By the carton', button: 'See Nimko', opens: { to: 'product', id: products.steady.id }, pos: 'left', bg: '#24496E', ink: 'auto', products: [products.steady.id, products.hidden.id], picture: null, phonePicture: null, alt: '', from: null, until: null };
  const poster = { ...item, id: crypto.randomUUID(), heading: `Offer ${project.name}`, button: '', products: [products.steady.id], opens: { to: 'quick', id: null } };
  const off = { ...item, id: crypto.randomUUID(), heading: 'Still being written', on: false };
  const photo = new FormData();
  photo.append('picture', new Blob([readFileSync('tests/pos/offer.png')], { type: 'image/png' }), 'offer.png');
  const { url } = await office('POST', '/shop-design/pictures', photo);
  const pictured = { ...item, id: crypto.randomUUID(), style: 'picture', heading: '', text: 'Until Friday', button: '', products: [], picture: url, alt: 'Snacks on a shelf', opens: { to: 'quick', id: null } };
  await office('PUT', '/shop-design', { version, content: { ...content, line: { on: true, text: `Eid Mubarak ${project.name}`, pos: 'center', bg: '#176B42', ink: 'auto' }, banners: [item, off, pictured], posters: [poster] } });
  // The shop asks the POS again after 30 seconds.
  await expect(async () => {
    await page.goto('/');
    await expect(page.getByText(`Eid Mubarak ${project.name}`)).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 75_000, intervals: [3_000] });
  const offers = page.getByRole('region', { name: 'Offers of the shop' });
  await expect(offers.getByRole('heading', { name: heading })).toBeVisible();
  await expect(offers).toContainText('Rs 540');
  await expect(offers).toContainText('1 of 2');
  await expect(page.getByText('Still being written')).toHaveCount(0);

  // Without a heading or a button, the picture itself is the way in.
  await offers.getByRole('button', { name: 'Next banner' }).click();
  await expect(offers).toContainText('2 of 2');
  await expect(offers.getByRole('button', { name: 'Play' })).toBeVisible();
  await offers.getByRole('link', { name: 'Snacks on a shelf' }).click();
  await expect(page).toHaveURL('/quick-order');
  await page.goto('/');
  // Pressing Play is enough to make them move again, also while the button still has the focus.
  await offers.getByRole('button', { name: 'Pause' }).click();
  await offers.getByRole('button', { name: 'Play' }).click();
  await page.mouse.move(5, 5);
  await expect(offers).toContainText('2 of 2', { timeout: 9_000 });
  await offers.getByRole('button', { name: 'Banner before' }).click();
  const html = await (await page.request.get('/')).text();
  for (const secret of ['Still being written', products.hidden.id]) expect(html).not.toContain(secret);
  const pack = offers.locator('img').first();
  await expect.poll(() => pack.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole('link', { name: new RegExp(`Offer ${project.name}`) }).click();
  await expect(page).toHaveURL('/quick-order');
  await page.goBack();
  await offers.getByRole('link', { name: 'See Nimko' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Spicy Nimko' })).toBeVisible();
});

test('only the photo of a product can be asked from the shop', async ({ page }) => {
  await page.goto('/');
  const address = await page.locator(`img[src^="/pack/${products.steady.id}"]`).first().getAttribute('src');
  const own = await page.request.get(address);
  expect([own.status(), own.headers()['content-type']]).toEqual([200, 'image/webp']);
  expect(own.headers()['cache-control']).toContain('immutable');
  // A made-up mark costs no work, and nothing keeps the answer for good.
  const madeUp = await page.request.get(`${address}x`, { maxRedirects: 0 });
  expect(madeUp.status()).toBe(302);
  expect(madeUp.headers()['cache-control']).not.toContain('immutable');
  for (const id of ['nothing', products.hidden.id, encodeURIComponent('http://127.0.0.1:4012/api/health')]) expect((await page.request.get(`/pack/${id}`)).status()).toBe(404);
});

test('one unit shows its price, and three units show three', async ({ page }) => {
  await page.goto('/products?q=mango');
  await page.getByRole('link', { name: 'Mango Juice' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mango Juice' })).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.locator('#main').filter({ visible: true })).toContainText('Single pieceRs 1,250.50');
  await page.goto('/products?q=party');
  await page.getByRole('link', { name: 'Party Mix' }).click();
  await expect(page.getByRole('radio')).toHaveCount(3);
  await page.getByRole('radio', { name: /Single piece/ }).check({ force: true });
  await expect(page.getByRole('button', { name: /^Add to cart/ }).filter({ visible: true }).first()).toContainText('Rs 12.50');
});

test('a long list comes in parts, and starts again when it is narrowed', async ({ page }) => {
  await page.goto('/products');
  const cards = page.locator('#main').getByRole('article').filter({ visible: true });
  await expect(cards).toHaveCount(40);
  await page.getByRole('button', { name: 'Show more products' }).click();
  await expect(cards).not.toHaveCount(40);
  await expect(page.getByRole('button', { name: 'Show more products' })).toHaveCount(0);
  // The customer goes on from the first new product, also with a keyboard.
  await expect(cards.nth(40).getByRole('link').first()).toBeFocused();
  await page.getByLabel('Sort by').selectOption('name');
  await expect(cards).toHaveCount(40);
  await page.goto('/products?q=soap%204');
  await expect(cards).toHaveCount(10);
  await expect(page.getByRole('button', { name: 'Show more products' })).toHaveCount(0);
});

test('many categories with long names', async ({ page }) => {
  await page.goto('/');
  if (isPhone(page)) {
    const name = page.locator('#main').getByRole('link', { name: 'Spices, pickles and cooking oil' }).getByText('Spices, pickles and cooking oil');
    expect((await name.boundingBox()).width).toBeGreaterThan(40);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } else {
    // The menu is made anew as the page wakes up, and has no size at that moment.
    const height = async () => (await page.getByRole('navigation', { name: 'Categories' }).first().boundingBox())?.height;
    await expect.poll(height).toBeGreaterThan(40);
    await expect.poll(height).toBeLessThan(60);
  }
});

test('an order reaches the office, and every step comes back', async ({ page }) => {
  const number = await order(page);
  expect(await orderOf(number)).toMatchObject({ source: 'ONLINE', state: 'PENDING', total: '1110', newCustomer: { name: 'Test Store', phone: '03000000000', address: 'Shop 1, Test Bazaar' } });
  await expect(page.locator('#main').filter({ visible: true })).toContainText('2 cartons at Rs 540');

  await page.getByRole('link', { name: 'Track order' }).filter({ visible: true }).click();
  await news(page, 'The shop is checking your order.');
  await confirm(number);
  await comeBack(page);
  await news(page, 'The shop accepted your order.');
  await expect(page.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
  for (const [name, text] of [['PROCESSING', 'Your items are being packed.'], ['DELIVERED', 'You received it.']]) {
    await step(number, name);
    await comeBack(page);
    await news(page, text);
  }
});

test('an open order asks again every minute', async ({ page }) => {
  await page.clock.install();
  const number = await order(page);
  await page.getByRole('link', { name: 'Track order' }).filter({ visible: true }).click();
  await news(page, 'The shop is checking your order.');
  await confirm(number);
  await page.clock.fastForward(61_000);
  await news(page, 'The shop accepted your order.');
});

test('the last carton is sold to somebody else', async ({ page }, { project }) => {
  const last = products[`last-${project.name}`];
  await fillCart(page, { [item(last, 'ctn')]: 1 }, newId());
  await page.goto('/checkout');
  await fillDetails(page);
  await office('POST', '/stock/movements', { productId: last.id, movementType: 'ADJUSTMENT', direction: 'OUT', quantity: '20' });
  await place(page).click();
  await expect(page.getByText('Something in your cart has changed.')).toBeInViewport();
  expect((await onlineOrders()).filter((each) => each.total === '1200')).toHaveLength(0);
  await page.getByRole('link', { name: 'Look at your cart' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'We have none left.' })).toBeVisible();

  // And a customer who only now opens the same cart is told at once.
  await page.goto('/cart');
  await expect(page.getByRole('alert').filter({ hasText: 'We have none left.' })).toBeVisible();
});

test('more than there is of something that is not low', async ({ page }, { project }) => {
  const many = products[`many-${project.name}`];
  await fillCart(page, { [item(many, 'pcs')]: 301 }, newId());
  await page.goto('/cart');
  // How much there is stays the shop's own business while there is plenty.
  await expect(page.getByText('We do not have 301. Choose fewer.')).toBeVisible();
  await expect(page.locator('#main').getByText('300', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Checkout' })).toBeDisabled();
  await page.getByLabel(`Quantity of ${many.name}`, { exact: false }).getByRole('button').first().click();
  await expect(page.getByRole('link', { name: 'Checkout' })).toBeVisible();
});

test('a price raised in the POS must be agreed to', async ({ page }, { project }) => {
  const product = products[`price-${project.name}`];
  await fillCart(page, { [item(product, 'ctn')]: 1 }, newId());
  await page.goto('/checkout');
  await fillDetails(page);
  await expect(place(page)).toBeVisible();
  await office('PATCH', `/products/${product.id}`, { units: [{ unitId: product.ctn, conversion: '60', sellingPrice: '1600' }] });
  await place(page).click();
  await expect(page.getByText('A price has changed. The total is now Rs 1,600.')).toBeInViewport();
  await place(page).click();
  await placed(page);
  expect((await orderOf(numberOf(page))).total).toBe('1600');
});

test('the smallest order, on the cart and at the last moment', async ({ page }) => {
  await fillCart(page, { [item(products.steady, 'pcs')]: 65 }, newId());
  await page.goto('/cart');
  await expect(page.getByText('Add Rs 350 more. The smallest order is Rs 1,000.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Checkout' })).toBeDisabled();
  await page.getByLabel('Quantity of Spicy Nimko', { exact: false }).getByRole('textbox').fill('111');
  await page.keyboard.press('Enter');
  await page.getByRole('link', { name: 'Checkout' }).click();
  await fillDetails(page);
  await smallestOrder('2000');
  try {
    await place(page).click();
    await expect(page.getByText('Add Rs 890 more. The smallest order is Rs 2,000.').filter({ visible: true })).toBeVisible();
  } finally {
    await smallestOrder('1000');
  }
  // What was typed is not lost with it.
  await page.goto('/products');
  await page.goto('/cart');
  await page.getByRole('link', { name: 'Checkout' }).click();
  await expect(page.getByLabel('Name or shop name')).toHaveValue('Test Store');
});

test('while the POS is away the shop stays open, and an order is made once', async ({ page }) => {
  await fillCart(page, enough, newId());
  await page.goto('/checkout');
  await fillDetails(page);
  const before = (await onlineOrders()).length;
  await door('down');
  await place(page).click();
  await expect(page.getByText('We could not confirm your order.')).toBeInViewport();
  const elsewhere = await page.context().newPage();
  for (const path of ['/', '/products', '/orders']) expect((await elsewhere.goto(path)).status()).toBe(200);
  await expect(elsewhere.getByText('This page did not open.')).toHaveCount(0);
  await elsewhere.close();
  await door('up');
  await place(page).click();
  await placed(page);
  expect(await onlineOrders()).toHaveLength(before + 1);
});

test('long after the last order, every page still opens without the POS', async ({ page }) => {
  test.setTimeout(100_000);
  await order(page);
  await door('down');
  await page.waitForTimeout(32_000);
  for (const path of ['/', '/category/cold-drinks', `/product/mango-juice-t-3`, '/cart', '/orders/find', '/category/rice-flour-and-pulses']) {
    expect((await page.goto(path)).status(), path).toBe(200);
    await expect(page.getByText('This page did not open.')).toHaveCount(0);
  }
});

test('a connection that hangs does not hold the customer forever', async ({ page }) => {
  await page.clock.install();
  await fillCart(page, enough, newId());
  await page.goto('/checkout');
  await fillDetails(page);
  await page.getByLabel('Notes').fill('Ring the bell');
  const before = (await onlineOrders()).length;
  // Never let go of: taking the route away would send the waiting order after all.
  let hangs = true;
  await page.route('**/checkout', (route) => (hangs && route.request().method() === 'POST' ? undefined : route.continue()));
  await place(page).click();
  await expect(page.getByRole('button', { name: /^Placing your order/ })).toBeVisible();
  await page.clock.fastForward(26_000);
  await expect(page.getByText('We could not confirm your order.')).toBeInViewport();
  hangs = false;
  await page.getByRole('button', { name: 'Open this page again' }).click();
  await expect(page.getByLabel('Name or shop name')).toHaveValue('Test Store');
  await place(page).click();
  await placed(page);
  expect(await onlineOrders()).toHaveLength(before + 1);
  expect((await orderOf(numberOf(page))).notes).toBe('Ring the bell');
});

test('a unit taken off a product while its page is open', async ({ page }, { project }) => {
  test.skip(isPhone(page), 'On a phone the cart is a page of its own.');
  const product = products[`unit-${project.name}`];
  await page.goto('/products?q=taken');
  await page.getByRole('link', { name: product.name }).click();
  await expect(page.getByRole('radio')).toHaveCount(2);
  await page.getByRole('button', { name: /^Add to cart/ }).filter({ visible: true }).first().click();
  await office('PATCH', `/products/${product.id}`, { units: [] });
  await page.getByRole('banner').getByRole('link', { name: /cart/i }).click();
  await expect(page.getByText('no longer sold here.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove it from the cart' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByText('This page did not open.')).toHaveCount(0);
  await expect(page.locator('#main').filter({ visible: true })).toContainText('Single pieceRs 10');
});

test('a phone number cannot slip into the address before the page is ready', async ({ page }) => {
  expect(await (await page.request.get('/orders/find')).text()).toMatch(/<button[^>]* disabled=""[^>]*>Find the order/);
});

test('details put right after a lost answer reach the office', async ({ page }) => {
  await fillCart(page, enough, newId());
  await page.goto('/checkout');
  await fillDetails(page);
  await door('lose');
  await place(page).click();
  await expect(page.getByText('We could not confirm your order.')).toBeInViewport();
  await page.getByLabel('Delivery address').fill('Shop 99, New Bazaar');
  await place(page).click();
  await placed(page);
  expect((await orderOf(numberOf(page))).newCustomer.address).toBe('Shop 99, New Bazaar');
});

test('an answer that is lost on the way back does not make two orders', async ({ page }) => {
  await fillCart(page, enough, newId());
  await page.goto('/checkout');
  await fillDetails(page);
  const before = (await onlineOrders()).length;
  await door('lose');
  await place(page).click();
  await expect(page.getByText('We could not confirm your order.')).toBeInViewport();
  expect(await onlineOrders()).toHaveLength(before + 1);
  await place(page).click();
  await placed(page);
  expect(await onlineOrders()).toHaveLength(before + 1);
  expect(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('shop-cart')).state.items).length)).toBe(0);
});

test('details the POS does not accept are named', async ({ page }) => {
  await fillCart(page, enough, newId());
  await page.goto('/checkout');
  await page.getByLabel('Name or shop name').fill('Test Store');
  await page.getByLabel('Phone number').fill('123');
  await place(page).click();
  await expect(page.getByText('Enter a mobile number like 0321 1234567.')).toBeVisible();
  await expect(page.getByText('Enter the address for delivery.')).toBeVisible();
});

test('a saved link opens the order somewhere else, and keeps its secret to itself', async ({ page, context, browser }) => {
  if (!isPhone(page)) await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(() => {
    navigator.share = undefined;
    navigator.clipboard.writeText = async (text) => void (window.copied = text);
  });
  const number = await order(page);
  await page.getByRole('button', { name: 'Save this order link' }).click();
  await expect(page.getByText('Link copied.')).toBeVisible();
  const link = await page.evaluate(() => window.copied);
  const [address, secret] = link.split('#');
  expect(address).toMatch(new RegExp(`/orders/${number}$`));
  expect(secret.length).toBeGreaterThan(30);

  const clean = await browser.newContext({ viewport: page.viewportSize() });
  const other = await clean.newPage();
  await other.goto(link);
  await news(other, 'The shop is checking your order.');
  await expect(other).toHaveURL(new RegExp(`/orders/${number}$`));
  await other.reload();
  await news(other, 'The shop is checking your order.');
  await clean.close();
  const written = logs();
  expect(written).toContain(`/api/shop/orders`);
  for (const kept of [secret, '03000000000', '0300 0000000']) expect(written).not.toContain(kept);
});

test('an order is found by number and phone, with few tries', async ({ page, browser }, { project }) => {
  const number = await order(page);
  const clean = await browser.newContext({ viewport: page.viewportSize(), extraHTTPHeaders: { 'x-forwarded-for': project.name === 'phone' ? '198.51.100.1' : '198.51.100.2' } });
  const other = await clean.newPage();
  await other.goto('/orders/find');
  const find = async (phone) => {
    await other.getByLabel('Order number').fill(number.toLowerCase());
    await other.getByLabel('Phone number').fill(phone);
    await other.getByRole('button', { name: 'Find the order' }).click();
  };
  const miss = async () => {
    await find('0311 1111111');
    await expect(other.getByRole('button', { name: 'Find the order' })).toBeEnabled();
  };
  await miss();
  await expect(other.getByText('We could not find that order.')).toBeVisible();
  await find('+92 300 0000000');
  await expect(other).toHaveURL(`/orders/${number}`);
  await news(other, 'The shop is checking your order.');

  await other.goto('/orders/find');
  for (let tries = 3; tries <= 10; tries += 1) await miss();
  await expect(other.getByText('We could not find that order.')).toBeVisible();
  await miss();
  await expect(other.getByText('Too many tries.')).toBeVisible();
  await clean.close();
});

test('cancelling works until the office starts', async ({ page }) => {
  const number = await order(page);
  await page.goto(`/orders/${number}`);
  await page.getByRole('button', { name: 'Cancel order' }).click();
  await page.getByRole('button', { name: 'Yes, cancel it' }).click();
  await news(page, 'You cancelled this order.');
  expect((await orderOf(number)).state).not.toBe('PENDING');
});

test('cancelling too late says to call the shop', async ({ page }) => {
  const number = await order(page);
  await page.goto(`/orders/${number}`);
  await page.getByRole('button', { name: 'Cancel order' }).click();
  await confirm(number);
  await page.getByRole('button', { name: 'Yes, cancel it' }).click();
  await expect(page.getByText('The shop has already started on this order. Call the shop to cancel it.')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await news(page, 'The shop accepted your order.');
});

test('what the office changes or refuses, the customer sees', async ({ page }) => {
  const number = await order(page);
  const { id } = await orderOf(number);
  await office('PATCH', `/bookings/${id}`, { items: [{ productId: products.steady.id, unitId: products.steady.ctn, quantity: '1', unitPrice: '540', discountType: 'AMOUNT', discountValue: '0' }], discount: '40' });
  await page.goto(`/orders/${number}`);
  await expect(page.getByText('The shop changed this order.')).toBeVisible();
  const main = page.locator('#main').filter({ visible: true });
  await expect(main).toContainText('Rs 500');
  await expect(main).toContainText('Discount');
  await office('POST', `/bookings/${id}/reject`, { reason: 'We are closed for Eid' });
  await comeBack(page);
  await news(page, 'The shop cancelled this order.');
  await expect(main).toContainText('We are closed for Eid');
});
