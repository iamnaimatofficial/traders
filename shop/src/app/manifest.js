import { getShop } from '@/data/catalogue';
import { brandPicture } from '@/lib/seo';

/** Lets a customer put the shop on the phone's home screen. */
export default async function manifest() {
  const shop = await getShop();
  return {
    name: shop.business.name,
    short_name: shop.business.name,
    start_url: '/',
    display: 'standalone',
    background_color: '#f7f8fa',
    theme_color: shop.palette.main,
    icons: [192, 512].map((size) => ({ src: brandPicture(shop, size), sizes: `${size}x${size}`, type: 'image/png' })),
  };
}
