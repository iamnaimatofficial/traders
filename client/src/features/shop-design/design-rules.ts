import { formatDateKey } from '@/lib/format';
import type { DesignItem, Ink, ShopDesign, ShopLook } from './shop-design.api';

/**
 * How a banner looks and when it shows.
 *
 * The online shop follows the same rules in `shop/src/lib/banner.js` and `palette.js`, and the server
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

/** The colours of the shop as they are shown, after they were made readable. */
export interface Palette {
  main: string;
  /** Small words on the main colour. */
  onMain: string;
  /** Dark words. */
  ink: string;
  second: string;
}

/** Until the owner chooses. */
export const OWN_LOOK: ShopLook = { main: NAVY, second: YELLOW, about: '' };
const OWN: Palette = { main: NAVY, onMain: '#C3D0DC', ink: NAVY, second: YELLOW };

/** `share` of the way from one colour to another. */
function mix(one: string, other: string, share: number): string {
  const mixed = [1, 3, 5].map((at) => {
    const [from, to] = [one, other].map((colour) => parseInt(colour.slice(at, at + 2), 16)) as [number, number];
    return Math.round(from + (to - from) * share).toString(16).padStart(2, '0');
  });
  return `#${mixed.join('')}`.toUpperCase();
}

/** As little of the other colour as makes it easy to read. */
function until(colour: string, other: string, isGood: (mixed: string) => boolean): string {
  for (let share = 0; share < 1; share += 0.04) {
    const mixed = mix(colour, other, share);
    if (isGood(mixed)) return mixed;
  }
  return other;
}

/** The main colour gets darker, and the second lighter, when words on it could not be read. */
export function paletteOf(look: Pick<ShopLook, 'main' | 'second'>): Palette {
  const [wanted, accent] = [look.main.toUpperCase(), look.second.toUpperCase()];
  if (wanted === NAVY && accent === YELLOW) return OWN;
  const main = until(wanted, '#000000', (colour) => contrast(WHITE, colour) >= 5.5);
  const ink = until(main, '#000000', (colour) => contrast(WHITE, colour) >= 12);
  return {
    main,
    onMain: until(mix(main, WHITE, 0.75), WHITE, (colour) => contrast(colour, main) >= 4.5),
    ink,
    second: until(accent, WHITE, (colour) => contrast(ink, colour) >= 5),
  };
}

/**
 * Other colours for the shop. The top line, banners and posters that were published in a
 * colour of the shop, and not painted since, change with it.
 */
export function withLook(now: ShopDesign, from: ShopDesign, next: Partial<ShopLook>): Partial<ShopDesign> {
  const look = { ...now.look, ...next };
  const [old, before, after] = [from.look, now.look, look].map(paletteOf) as [Palette, Palette, Palette];
  const repaint = <Part extends { bg: string }>(part: Part, was: { bg: string } | undefined): Part => {
    const same = (['main', 'second'] as const).find((name) => was?.bg.toUpperCase() === old[name] && part.bg.toUpperCase() === before[name]);
    return same ? { ...part, bg: after[same] } : part;
  };
  const repaintAll = (list: 'banners' | 'posters') => now[list].map((item) => repaint(item, from[list].find(({ id }) => id === item.id)));
  return { look, line: repaint(now.line, from.line), banners: repaintAll('banners'), posters: repaintAll('posters') };
}

/** What the bottom of the shop says until the owner writes something: "Snacks, Jams and Imli, with live prices and stock." */
export function sellsWhat(products: { category: { name: string } }[]): string {
  const counts = new Map<string, number>();
  for (const { category } of products) counts.set(category.name, (counts.get(category.name) ?? 0) + 1);
  const names = [...counts].sort(([, a], [, b]) => b - a).slice(0, 3).map(([name]) => name);
  const last = names.pop();
  if (!last) return '';
  return `${names.length > 0 ? `${names.join(', ')} and ${last}` : last}, with live prices and stock.`;
}

type Coloured = { bg: string; ink: Ink };

export function inkOf({ bg, ink }: Coloured, palette = OWN): string {
  if (ink === 'white') return WHITE;
  if (ink === 'dark') return palette.ink;
  return contrast(WHITE, bg) >= contrast(palette.ink, bg) ? WHITE : palette.ink;
}

export const isHardToRead = (item: Coloured, palette = OWN) => contrast(inkOf(item, palette), item.bg) < 4.5;

export const buttonColours = (item: Coloured, palette = OWN) =>
  inkOf(item, palette) === WHITE ? { background: palette.second, color: palette.ink } : { background: palette.main, color: WHITE };

/** The edge the packs stand on: the second colour, unless it would vanish into the background. */
export const shelfOf = (bg: string, palette = OWN) => (contrast(bg, palette.second) < 1.6 ? palette.main : palette.second);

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
