import 'server-only';

const text = (value, fallback = '') => value?.trim() || fallback;
const address = (value, fallback) => text(value, fallback).replace(/\/+$/, '');

const pos = { url: address(process.env.POS_URL), key: text(process.env.POS_KEY), pictures: address(process.env.PICTURES_URL) };
if (Boolean(pos.url) !== Boolean(pos.key)) throw new Error(`The POS needs both settings: ${pos.url ? 'POS_KEY' : 'POS_URL'} is empty.`);

/** What the owner can change without touching the code. See .env.example. */
export const settings = {
  live: process.env.SHOP_LIVE === 'true',
  // Only for what Business details in the POS leaves empty. See lib/business.js.
  name: text(process.env.SHOP_NAME),
  phone: text(process.env.SHOP_PHONE),
  address: text(process.env.SHOP_ADDRESS),
  hours: text(process.env.SHOP_HOURS),
  url: address(process.env.SHOP_URL, 'http://localhost:3100'),
  /** null: the shop shows samples, and orders go nowhere. */
  pos: pos.url ? pos : null,
};

const local = /^https?:\/\/(localhost|127\.|\[::1\])/.test(settings.url);
if (settings.live && local) throw new Error('SHOP_LIVE is true, so SHOP_URL must be the address customers open, such as https://shop.example.com');
if (settings.live && !settings.pos) throw new Error('SHOP_LIVE is true, so POS_URL and POS_KEY must be filled in: without the POS no order would reach the shop.');
if (settings.live && pos.key.startsWith('test-')) throw new Error('SHOP_LIVE is true, but POS_KEY is the test key from .env.example, which anyone can read. Make a secret one, and set it as SHOP_API_KEY on the POS server too.');

/** The part that is safe and useful in the browser. */
export const publicSettings = { live: settings.live, connected: Boolean(settings.pos) };
