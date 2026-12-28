import { settings } from '@/lib/settings';

/** Lets a customer put the shop on the phone's home screen. */
export default function manifest() {
  return {
    name: settings.name,
    short_name: settings.name,
    start_url: '/',
    display: 'standalone',
    background_color: '#f2f4f9',
    theme_color: '#131624',
    icons: [192, 512].map((size) => ({ src: `/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png' })),
  };
}
