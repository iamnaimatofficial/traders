import { settings } from './settings';

const description = 'Order nimko, slanty, croakers and more by the packet or the carton. See live stock and pay cash on delivery.';

const hidden = { index: false, follow: false };

export const rootMetadata = {
  metadataBase: new URL(settings.url),
  title: { default: `${settings.name}: snacks by the packet and carton`, template: `%s | ${settings.name}` },
  description,
  applicationName: settings.name,
  formatDetection: { telephone: false },
  robots: settings.live ? undefined : hidden,
  openGraph: { siteName: settings.name, type: 'website', locale: 'en_PK', images: [{ url: '/share.png', width: 1200, height: 630, alt: settings.name }] },
  twitter: { card: 'summary_large_image' },
};

/** Title, description and address of a page that may be listed. */
export const pageMetadata = ({ title, description: about = description, path }) => ({
  ...(title && { title }),
  description: about,
  alternates: { canonical: path },
  openGraph: { ...rootMetadata.openGraph, title: title ?? rootMetadata.title.default, description: about, url: path },
});

/** For pages about one customer, which never belong in search results. */
export const privateMetadata = (title) => ({ title, robots: hidden });

const SCHEMA_STOCK = { in: 'InStock', low: 'LimitedAvailability', out: 'OutOfStock' };

// The POS may only answer on the shop's own computer. Next.js passes its pictures on, at an address anyone can open.
const publicPicture = (image) => new URL(image.startsWith('/') ? image : `/_next/image?url=${encodeURIComponent(image)}&w=1200&q=75`, settings.url).href;

export const productJsonLd = (product) => ({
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
    seller: { '@type': 'Organization', name: settings.name },
  })),
});

export const breadcrumbJsonLd = (trail) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: trail.map(({ name, path }, index) => ({ '@type': 'ListItem', position: index + 1, name, item: new URL(path, settings.url).href })),
});
