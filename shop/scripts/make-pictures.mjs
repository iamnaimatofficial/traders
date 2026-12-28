// Draws the home-screen icons and the picture shown when a link is shared: node scripts/make-pictures.mjs
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const icon = readFileSync('src/app/icon.svg', 'utf8').replace('rx="14"', 'rx="0"');
const pack = (id, style) => `<img src="data:image/svg+xml;base64,${readFileSync(`public/products/${id}.svg`).toString('base64')}" style="position:absolute;${style}">`;
const share = `<div style="position:relative;width:1200px;height:630px;overflow:hidden;background:#131624;color:#fff;font-family:Inter,Segoe UI,sans-serif">
  <div style="position:absolute;left:72px;top:72px;display:flex;align-items:center;gap:18px;font-size:34px;font-weight:700"><span style="width:64px">${readFileSync('src/app/icon.svg', 'utf8')}</span>Naimat Traders</div>
  <div style="position:absolute;left:72px;top:210px;width:560px;font-size:76px;line-height:82px;font-weight:800;letter-spacing:-.03em">Fill your snack shelf in a few taps.</div>
  <div style="position:absolute;left:72px;top:492px;font-size:30px;color:#b9bfd6">Live stock. Cash on delivery.</div>
  ${pack('bugles', 'left:640px;bottom:-60px;width:260px;transform:rotate(-8deg)')}${pack('slim', 'left:930px;bottom:-60px;width:260px;transform:rotate(8deg)')}${pack('straw', 'left:765px;bottom:-50px;width:310px')}
</div>`;

const browser = await chromium.launch({ channel: 'chrome' });
const draw = async (path, width, height, html) => {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100%}</style>${html}`);
  await page.screenshot({ path });
};
await Promise.all([draw('public/share.png', 1200, 630, share), draw('public/icon-192.png', 192, 192, icon), draw('public/icon-512.png', 512, 512, icon), draw('src/app/apple-icon.png', 180, 180, icon)]);
await browser.close();
