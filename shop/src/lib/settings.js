import 'server-only';

const text = (value, fallback = '') => value?.trim() || fallback;

/** What the owner can change without touching the code. See .env.example. */
export const settings = {
  live: process.env.SHOP_LIVE === 'true',
  name: text(process.env.SHOP_NAME, 'Naimat Traders'),
  phone: text(process.env.SHOP_PHONE),
  url: text(process.env.SHOP_URL, 'http://localhost:3100').replace(/\/+$/, ''),
};

const local = /^https?:\/\/(localhost|127\.|\[::1\])/.test(settings.url);
if (settings.live && local) throw new Error('SHOP_LIVE is true, so SHOP_URL must be the address customers open, such as https://shop.example.com');

/** The part that is safe and useful in the browser. */
export const publicSettings = { live: settings.live, phone: settings.phone };
