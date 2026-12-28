import { expect, test as base } from '@playwright/test';

/** Every test fails if the page reports an error. */
export const test = base.extend({
  page: async ({ page }, provide) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => message.type() === 'error' && !/Failed to load resource/.test(message.text()) && errors.push(message.text()));
    await provide(page);
    expect(errors).toEqual([]);
  },
});

export { expect };

export const isPhone = (page) => page.viewportSize().width < 1024;

/** Puts things in the cart before the page opens. Only once, so a later page load keeps what the test did. */
export const fillCart = (page, items, requestId = 'a'.repeat(32)) =>
  page.addInitScript(
    ([state]) => {
      if (!localStorage.getItem('shop-cart')) localStorage.setItem('shop-cart', JSON.stringify({ state, version: 1 }));
    },
    [{ items, requestId }],
  );

export const fillDetails = async (page) => {
  await page.getByLabel('Name or shop name').fill('Test Store');
  await page.getByLabel('Phone number').fill('0300 0000000');
  await page.getByLabel('Delivery address').fill('Shop 1, Test Bazaar');
};
