import { expect, fillCart, isPhone, test } from './helpers';

test('the search narrows the list as you type, and the address keeps it', async ({ page }) => {
  await page.goto('/products');
  await page.getByRole('searchbox').filter({ visible: true }).fill('nimko');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Results for “nimko”');
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole('article')).toHaveCount(1);
});

test('a search from the home page opens the results', async ({ page }) => {
  await page.goto('/');
  const box = page.getByRole('searchbox').filter({ visible: true });
  await box.fill('croakers');
  await box.press('Enter');
  await expect(page).toHaveURL(/\/products\?q=croakers/);
  await expect(page.getByRole('article').filter({ visible: true })).toHaveCount(3);
});

test('Enter searches the list for words typed on another page', async ({ page }) => {
  test.skip(isPhone(page));
  await page.goto('/');
  await page.getByRole('searchbox').filter({ visible: true }).fill('nimko');
  await page.getByRole('navigation').getByRole('link', { name: 'All products' }).first().click();
  await expect(page).toHaveURL('/products');
  await page.getByRole('searchbox').filter({ visible: true }).press('Enter');
  await expect(page).toHaveURL(/q=nimko/);
});

test('filters left open are closed after Back', async ({ page }) => {
  test.skip(!isPhone(page));
  await page.goto('/');
  await page.getByRole('link', { name: 'Products', exact: true }).click();
  await page.getByRole('button', { name: 'Filters' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goForward();
  await expect(page.getByRole('button', { name: 'Filters' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('nothing found offers the way back', async ({ page }) => {
  await page.goto('/products?q=zzzz');
  await expect(page.getByText('No products match.')).toBeVisible();
  await page.getByRole('link', { name: 'Show all products' }).click();
  await expect(page.getByRole('article')).toHaveCount(15);
  await expect(page.getByRole('searchbox').filter({ visible: true })).toHaveValue('');
});

test('filters and sorting change the list', async ({ page }) => {
  await page.goto('/products');
  if (isPhone(page)) await page.getByRole('button', { name: 'Filters' }).click();
  await page.getByLabel('In stock only').filter({ visible: true }).click();
  await page.getByLabel('Rs 20 pack').filter({ visible: true }).click();
  if (isPhone(page)) await page.getByRole('button', { name: /^Show \d+ products$/ }).click();
  await page.getByLabel('Sort by').selectOption('name');
  await expect(page).toHaveURL(/sort=name/);
  await expect(page.getByRole('article').first()).toContainText('3 Idiots');
  for (const card of await page.getByRole('article').all()) await expect(card).toContainText('Rs 960');
});

test('changing filters starts no animation, because taps are lost while one is prepared', async ({ page }) => {
  await page.addInitScript(() => {
    window.animations = 0;
    const start = Document.prototype.startViewTransition;
    Document.prototype.startViewTransition = function (...args) {
      window.animations += 1;
      return start.apply(this, args);
    };
  });
  await page.goto('/products?sort=name');
  // Sorted, so the page is ready to be used.
  await expect(page.getByRole('article').first()).toContainText('3 Idiots');
  await page.getByLabel('Sort by').selectOption('high');
  await expect(page).toHaveURL(/sort=high/);
  await page.getByLabel('Sort by').selectOption('low');
  await expect(page).toHaveURL(/sort=low/);
  await expect(page.getByRole('article').first()).not.toContainText('3 Idiots');
  expect(await page.evaluate(() => window.animations)).toBe(0);
});

test('the filter button works after coming back from a product', async ({ page }) => {
  test.skip(!isPhone(page));
  await page.goto('/products');
  await page.getByRole('button', { name: 'Filters' }).click();
  await page.getByRole('button', { name: /^Show/ }).click();
  await page.getByRole('link', { name: 'Spicy Nimko' }).click();
  await expect(page).toHaveURL('/product/spicy-nimko');
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Filters' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('adding on a card turns into a quantity, and back at zero', async ({ page }) => {
  await page.goto('/category/nimko-and-papar');
  await page.getByRole('button', { name: 'Add carton of Spicy Nimko' }).click();
  await expect(page.getByRole('link', { name: 'Cart, 1 item' }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'One more Spicy Nimko' })).toBeFocused();
  await page.getByRole('button', { name: 'One less Spicy Nimko' }).click();
  await expect(page.getByRole('button', { name: 'Add carton of Spicy Nimko' })).toBeFocused();
});

test('a card never goes past the stock', async ({ page }) => {
  await page.goto('/category/slanty-and-sticks');
  await page.getByRole('button', { name: 'Add carton of Meri Slanty' }).click();
  const box = page.getByRole('textbox', { name: 'Quantity of Meri Slanty' });
  await box.fill('500');
  await box.press('Enter');
  await expect(box).toHaveValue('3');
  await expect(page.getByRole('button', { name: 'One more Meri Slanty' })).toBeDisabled();
});

test('a product out of stock cannot be added', async ({ page }) => {
  await page.goto('/product/tandoori-kabab');
  await expect(page.locator('#main').getByText('Out of stock').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Add to cart Rs/ })).toHaveCount(0);
});

test('cartons and packets share one stock on the product page', async ({ page }) => {
  await fillCart(page, { 'slanty:carton': 3 });
  await page.goto('/product/meri-slanty');
  await page.getByRole('radio', { name: /Single packet/ }).check({ force: true });
  const box = page.getByRole('textbox', { name: 'Quantity of Meri Slanty' }).first();
  await box.fill('500');
  await box.press('Enter');
  await expect(box).toHaveValue('20');
  await page.getByRole('button', { name: /^Add to cart Rs 200/ }).click();
  await page.goto('/cart');
  await expect(page.locator('#main')).toContainText('Rs 2,000');
  await expect(page.getByRole('link', { name: 'Checkout' })).toBeVisible();
});

// The first visit is streamed, so its status is 200. The noindex tag is what keeps the page out of Google.
test('an unknown product says so, and is kept out of Google', async ({ page }) => {
  await page.goto('/product/nothing-here');
  await expect(page.locator('meta[name="robots"][content="noindex"]').first()).toBeAttached();
  await expect(page.getByRole('heading', { name: 'We could not find that product.' })).toBeVisible();
});

test('the list is in the page without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/products');
  await expect(page.getByRole('article')).toHaveCount(15);
  await context.close();
});

// On a phone Chrome widens the page to fit what sticks out, so everything is compared with the width that was set.
const sticksOut = (page, width) =>
  page.evaluate((limit) => {
    const found = [];
    for (const node of document.querySelectorAll('body *')) {
      const box = node.getBoundingClientRect();
      if (!box.width || box.right <= limit + 0.5) continue;
      let parent = node;
      let hidden = false;
      while ((parent = parent.parentElement)) hidden ||= getComputedStyle(parent).overflowX !== 'visible';
      if (!hidden) found.push(`${node.tagName} ${String(node.className.baseVal ?? node.className).slice(0, 50)} to ${Math.round(box.right)}`);
    }
    return found.slice(0, 3);
  }, width);

test('nothing is wider than the screen', async ({ page }) => {
  test.setTimeout(60_000);
  await fillCart(page, { 'nimko:carton': 22, 'slanty:carton': 5, 'gone:carton': 1 });
  await page.goto('/orders');
  await page.getByRole('button', { name: 'Add sample orders' }).click();
  for (const width of isPhone(page) ? [320, 360, 390, 768] : [1024, 1280, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['/', '/products', '/quick-order', '/product/fisho-bugles-sweet-and-spicy', '/product/spicy-nimko', '/product/meri-slanty', '/cart', '/checkout', '/orders', '/orders/TEST-000418', '/orders/TEST-000391']) {
      await page.goto(path);
      expect.soft(await sticksOut(page, width), `${path} at ${width}`).toEqual([]);
    }
  }
});

test('every page has its own title', async ({ page }) => {
  const titles = [];
  for (const path of ['/', '/products', '/quick-order', '/category/croakers', '/product/meri-slanty', '/cart', '/checkout', '/orders', '/orders/find']) {
    await page.goto(path);
    titles.push(await page.title());
  }
  for (const title of titles) expect(title).toContain('Online shop');
  expect(new Set(titles).size).toBe(titles.length);
});

test('the icons and the picture beside a shared link are drawn for this shop', async ({ page }) => {
  await page.goto('/');
  const links = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((all) => all.map((link) => link.getAttribute('href')));
  const { icons } = await (await page.request.get('/manifest.webmanifest')).json();
  const share = new URL(await page.locator('meta[property="og:image"]').first().getAttribute('content'));
  const pictures = [...links, ...icons.map(({ src }) => src), `${share.pathname}${share.search}`];
  expect(pictures).toHaveLength(5);
  for (const address of pictures) {
    const answer = await page.request.get(address);
    expect([answer.status(), answer.headers()['content-type']], address).toEqual([200, 'image/png']);
    expect(answer.headers()['cache-control'], address).toContain('immutable');
  }
  // A made-up address is not kept for good, and a size that is not used does not exist.
  expect((await page.request.get('/brand/48?v=other', { maxRedirects: 0 })).headers()['cache-control']).not.toContain('immutable');
  expect((await page.request.get('/brand/9999')).status()).toBe(404);
});

test('the picture grows from its card into the product page', async ({ page }) => {
  await page.goto('/products');
  await page.evaluate(() => {
    window.grown = [];
    const watch = () => {
      for (const { effect } of document.getAnimations()) if (/view-transition-group\(/.test(effect?.pseudoElement ?? '')) window.grown.push(effect.pseudoElement);
      requestAnimationFrame(watch);
    };
    watch();
  });
  const link = page.getByRole('link', { name: 'Spicy Nimko' });
  await link.hover();
  await page.waitForTimeout(400);
  await link.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Spicy Nimko' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.grown.some((name) => name.includes('product-nimko')))).toBe(true);
});

test('the bottom bar is for phones and the category links are for computers', async ({ page }) => {
  await page.goto('/');
  const phone = isPhone(page);
  await expect(page.getByRole('link', { name: 'Home', exact: true }).filter({ visible: true })).toHaveCount(phone ? 1 : 0);
  await expect(page.getByRole('banner').getByRole('link', { name: 'Nimko and papar' }).filter({ visible: true })).toHaveCount(phone ? 0 : 1);
});

test('a SKU finds its product, and prices sort from low to high', async ({ page }) => {
  await page.goto('/products');
  const box = page.getByRole('searchbox').filter({ visible: true });
  await box.fill('WOOW-MS-003');
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('article')).toContainText('Meri Slanty');
  await box.fill('');
  await page.getByLabel('Sort by').selectOption('high');
  await expect(page.getByRole('article').first()).toContainText('Rs 960');
  await page.getByLabel('Sort by').selectOption('low');
  await expect(page.getByRole('article').first()).toContainText('Rs 600');
  await page.reload();
  await expect(page.getByLabel('Sort by')).toHaveValue('low');
});

test('the product page adds up as the quantity changes', async ({ page }) => {
  await page.goto('/product/spicy-nimko');
  await page.getByRole('button', { name: 'One more Spicy Nimko' }).click();
  await expect(page.getByRole('button', { name: 'Add to cart Rs 1,200' })).toBeVisible();
});
