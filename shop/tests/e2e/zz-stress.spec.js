import { expect, test } from '@playwright/test';
for (let round = 0; round < 24; round += 1)
  test(`sorting right after filters ${round}`, async ({ page }) => {
    await page.addInitScript(() => {
      window.log = [];
      for (const name of ['pushState', 'replaceState']) {
        const real = History.prototype[name];
        History.prototype[name] = function (...args) { window.log.push(`${Math.round(performance.now())} ${name} ${args[2]}`); return real.apply(this, args); };
      }
      document.addEventListener('change', (event) => window.log.push(`${Math.round(performance.now())} change ${event.target.tagName} ${event.target.value} react:${Object.keys(event.target).some((key) => key.startsWith('__react'))}`), true);
    });
    const slow = await page.context().newCDPSession(page);
    await slow.send('Emulation.setCPUThrottlingRate', { rate: [1, 4, 8][round % 3] });
    await page.goto('/products');
    await page.getByLabel('In stock only').filter({ visible: true }).click();
    await page.getByLabel('Rs 20 packets').filter({ visible: true }).click();
    await page.getByLabel('Sort by').selectOption('name');
    try { await expect(page).toHaveURL(/sort=name/); } catch (error) { console.log(round, page.url(), JSON.stringify(await page.evaluate(() => window.log), null, 1)); throw error; }
  });
