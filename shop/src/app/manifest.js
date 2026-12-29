import { settings } from '@/lib/settings';

/** Lets a customer put the shop on the phone's home screen. */
export default function manifest() {
  return {
    name: settings.name,
    short_name: settings.name,
    start_url: '/',
    display: 'standalone',
    background_color: '#f7f8fa',
    theme_color: '#10273a',
    icons: [192, 512].map((size) => ({ src: `/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png' })),
  };
}
