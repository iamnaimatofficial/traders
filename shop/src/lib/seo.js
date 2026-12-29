import { describeShop } from './about';
import { mark } from './pack-picture';
import { settings } from './settings';

const hidden = { index: false, follow: false };

/** Pictures with the logo and the colours of the business. See app/brand. Another logo, name or colour has another address, so a browser never keeps the old one. */
export function brandPicture(shop, size) {
  const { business, palette } = shop;
  return `/brand/${size}?v=${mark([business.name, business.logo, palette.main, palette.second, shop.about].join(' '))}`;
}

const preview = (shop) => ({
  siteName: shop.business.name,
  type: 'website',
  locale: 'en_PK',
  images: [{ url: brandPicture(shop, 'share'), width: 1200, height: 630, alt: shop.business.name }],
});

const ownTitle = ({ business }) => `${business.name}: order online`;

export const rootMetadata = (shop) => ({
  metadataBase: new URL(settings.url),
  title: { default: ownTitle(shop), template: `%s | ${shop.business.name}` },
  description: describeShop(shop),
  applicationName: shop.business.name,
  formatDetection: { telephone: false },
  robots: settings.live ? undefined : hidden,
  icons: { icon: [{ url: brandPicture(shop, 48), sizes: '48x48', type: 'image/png' }], apple: [{ url: brandPicture(shop, 180), sizes: '180x180', type: 'image/png' }] },
  openGraph: preview(shop),
  twitter: { card: 'summary_large_image' },
});

/** Title, description and address of a page that may be listed. */
export const pageMetadata = (shop, { title, description = describeShop(shop), path }) => ({
  ...(title && { title }),
  description,
  alternates: { canonical: path },
  openGraph: { ...preview(shop), title: title ?? ownTitle(shop), description, url: path },
});

/** For pages about one customer, which never belong in search results. */
export const privateMetadata = (title) => ({ title, robots: hidden });

const SCHEMA_STOCK = { in: 'InStock', low: 'LimitedAvailability', out: 'OutOfStock' };

// The POS may only answer on the shop's own computer. Next.js passes its pictures on, at an address anyone can open.
const publicPicture = (image) => new URL(image.startsWith('/') ? image : `/_next/image?url=${encodeURIComponent(image)}&w=1200&q=75`, settings.url).href;

export const productJsonLd = ({ business }, product) => ({
  '@context': 'https://schema.org',
  '@type': 'Product',
  name: product.name,
  sku: product.sku,
  image: publicPicture(product.image),
  category: product.category.name,
  offers: product.units.map((unit) => ({
    '@type': 'Offer',
    name: unit.name,
    price: unit.price,
    priceCurrency: 'PKR',
    availability: `https://schema.org/${SCHEMA_STOCK[product.stock.state]}`,
    url: new URL(`/product/${product.slug}`, settings.url).href,
    seller: { '@type': 'Organization', name: business.name },
  })),
});

export const breadcrumbJsonLd = (trail) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: trail.map(({ name, path }, index) => ({ '@type': 'ListItem', position: index + 1, name, item: new URL(path, settings.url).href })),
});
