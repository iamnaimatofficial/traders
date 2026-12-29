import { formatDateKey } from '@/lib/format';
import type { DesignItem, Ink } from './shop-design.api';

/**
 * How a banner looks and when it shows.
 *
 * The online shop follows the same rules in `shop/src/lib/banner.js`, and the server
 * checks the same things before it publishes. Change them together.
 */

export const NAVY = '#10273A';
export const YELLOW = '#F5C542';
export const WHITE = '#FFFFFF';

export const COLOURS = [
  { value: NAVY, label: 'Navy' },
  { value: '#24496E', label: 'Blue' },
  { value: YELLOW, label: 'Yellow' },
  { value: '#176B42', label: 'Green' },
  { value: '#B3261E', label: 'Red' },
  { value: WHITE, label: 'White' },
];

/** Relative luminance, from WCAG 2. */
function luminance(colour: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const part = parseInt(colour.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrast(one: string, other: string): number {
  const [light = 0, dark = 0] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

type Coloured = { bg: string; ink: Ink };

export function inkOf({ bg, ink }: Coloured): string {
  if (ink === 'white') return WHITE;
  if (ink === 'dark') return NAVY;
  return contrast(WHITE, bg) >= contrast(NAVY, bg) ? WHITE : NAVY;
}

export const isHardToRead = (item: Coloured) => contrast(inkOf(item), item.bg) < 4.5;

export const buttonColours = (item: Coloured) =>
  inkOf(item) === WHITE ? { background: YELLOW, color: NAVY } : { background: NAVY, color: WHITE };

/** The edge the packs stand on. Yellow, unless it would vanish into the background. */
export const shelfOf = (bg: string) => (contrast(bg, YELLOW) < 1.6 ? NAVY : YELLOW);

type Dated = Pick<DesignItem, 'on' | 'from' | 'until'>;

export const isLive = ({ on, from, until }: Dated, today: string) => on && !(from && today < from) && !(until && today > until);

export function stateOf({ on, from, until }: Dated, today: string): string {
  if (!on) return 'Off';
  if (until && today > until) return 'Ended';
  if (from && today < from) return `Starts ${formatDateKey(from)}`;
  return until ? `Until ${formatDateKey(until)}` : 'On';
}

export type ItemProblems = Partial<Record<'heading' | 'products' | 'picture' | 'alt' | 'opens' | 'until', string>>;

/** What still has to be done before this can be published. Something that is off may be half finished. */
export function problemsOf(item: DesignItem): ItemProblems {
  const problems: ItemProblems = {};
  if (item.from && item.until && item.from > item.until) problems.until = 'The last day is before the first.';
  if (!item.on) return problems;
  if (item.style === 'picture') {
    if (!item.picture) problems.picture = 'Choose a picture.';
    if (!item.heading.trim() && !item.alt.trim()) problems.alt = 'Write what the picture says.';
  } else if (!item.heading.trim()) problems.heading = 'Write a heading.';
  if (item.style === 'products' && item.products.length === 0) problems.products = 'Choose at least one product.';
  if (item.opens.to === 'product' && !item.opens.id) problems.opens = 'Choose the product it opens.';
  if (item.opens.to === 'category' && !item.opens.id) problems.opens = 'Choose the category it opens.';
  return problems;
}

/** Off at first, so a half-written offer cannot be published by accident. */
export const newItem = (): DesignItem => ({
  id: crypto.randomUUID(),
  on: false,
  style: 'plain',
  heading: 'New offer',
  text: '',
  button: 'See products',
  opens: { to: 'products', id: null },
  pos: 'left',
  bg: '#B3261E',
  ink: 'auto',
  products: [],
  picture: null,
  phonePicture: null,
  alt: '',
  from: null,
  until: null,
});
