import { settings } from '@/lib/settings';

// Search engines may open every page, so that they see the "noindex" on the ones that must not be listed.
// Until the shop is live they are asked to stay away altogether.
export default function robots() {
  return settings.live ? { rules: { userAgent: '*', allow: '/' }, sitemap: `${settings.url}/sitemap.xml` } : { rules: { userAgent: '*', disallow: '/' } };
}
