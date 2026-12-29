import { describe, expect, it } from 'vitest';
import { formatDateKey } from '@/lib/format';
import { buttonColours, contrast, inkOf, isLive, newItem, paletteOf, problemsOf, sellsWhat, shelfOf, stateOf, withLook } from './design-rules';
import type { ShopDesign } from './shop-design.api';

const TODAY = '2026-12-28';
const item = (overrides: object = {}) => ({ ...newItem(), on: true, ...overrides });

describe('the colours of a banner', () => {
  it('measures contrast as WCAG does', () => {
    expect(contrast('#FFFFFF', '#000000')).toBeCloseTo(21);
    expect(contrast('#10273A', '#10273A')).toBeCloseTo(1);
  });

  it('writes in whichever of white and navy reads better, unless told', () => {
    expect(inkOf({ bg: '#10273A', ink: 'auto' })).toBe('#FFFFFF');
    expect(inkOf({ bg: '#F5C542', ink: 'auto' })).toBe('#10273A');
    expect(inkOf({ bg: '#FFFFFF', ink: 'white' })).toBe('#FFFFFF');
    expect(inkOf({ bg: '#10273A', ink: 'dark' })).toBe('#10273A');
  });

  it('automatic can be read on every colour there is', () => {
    for (let red = 0; red < 256; red += 15)
      for (let green = 0; green < 256; green += 15)
        for (let blue = 0; blue < 256; blue += 15) {
          const bg = `#${[red, green, blue].map((part) => part.toString(16).padStart(2, '0')).join('')}`;
          expect(contrast(inkOf({ bg, ink: 'auto' }), bg), bg).toBeGreaterThan(3.85);
        }
  });

  it('keeps the button and the shelf apart from the background', () => {
    expect(buttonColours({ bg: '#10273A', ink: 'auto' })).toEqual({ background: '#F5C542', color: '#10273A' });
    expect(buttonColours({ bg: '#F5C542', ink: 'auto' })).toEqual({ background: '#10273A', color: '#FFFFFF' });
    expect(shelfOf('#10273A')).toBe('#F5C542');
    expect(shelfOf('#F5C542')).toBe('#10273A');
    expect(shelfOf('#FFFFFF')).toBe('#F5C542');
  });
});

describe('the colours of the whole shop', () => {
  const OWN = { main: '#10273A', second: '#F5C542', about: '' };
  const GREEN = { main: '#176B42', second: '#FFD84D', about: '' };

  it('are used as chosen while they can be read', () => {
    expect(paletteOf(GREEN)).toMatchObject({ main: '#176B42', second: '#FFD84D' });
    expect(paletteOf(OWN)).toEqual({ main: '#10273A', onMain: '#C3D0DC', ink: '#10273A', second: '#F5C542' });
  });

  it('get darker or lighter until they can', () => {
    for (const colour of ['#FFFFFF', '#FFEE00', '#808080', '#000000', '#FF0000', '#00FF00', '#0000FF']) {
      const { main, onMain, ink, second } = paletteOf({ main: colour, second: colour });
      expect(contrast('#FFFFFF', main), colour).toBeGreaterThanOrEqual(4.5);
      expect(contrast(onMain, main), colour).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ink, second), colour).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('are the same as the shop works out', () => {
    // From shop/src/lib/palette.js. A difference here means one of the two was changed alone.
    expect(paletteOf({ main: '#FF7A00', second: '#0044CC' })).toEqual({ main: '#A34E00', onMain: '#F0E3D6', ink: '#552900', second: '#85A5E7' });
  });

  it('go into the banners too', () => {
    const palette = paletteOf(GREEN);
    expect(buttonColours({ bg: '#FFFFFF', ink: 'auto' }, palette)).toEqual({ background: '#176B42', color: '#FFFFFF' });
    expect(buttonColours({ bg: '#111111', ink: 'auto' }, palette)).toEqual({ background: '#FFD84D', color: palette.ink });
    expect(shelfOf('#111111', palette)).toBe('#FFD84D');
  });

  it('take along what was in the colour of the shop, and nothing else', () => {
    const line = { on: true, text: 'Hello', pos: 'left', bg: '#10273a', ink: 'auto' } as const;
    const [navy, red, yellow] = ['#10273A', '#B3261E', '#F5C542'].map((bg) => item({ bg })) as [ReturnType<typeof newItem>, ReturnType<typeof newItem>, ReturnType<typeof newItem>];
    const from: ShopDesign = { look: OWN, line, banners: [navy, red], posters: [yellow] };
    const colours = ({ line: top, banners, posters }: ShopDesign) => [top, ...banners, ...posters].map(({ bg }) => bg);

    const viaRed = { ...from, ...withLook(from, from, { main: '#B3261E' }) };
    expect(colours(viaRed)).toEqual(['#B3261E', '#B3261E', '#B3261E', '#F5C542']);
    const green = { ...viaRed, ...withLook(viaRed, from, GREEN) };
    expect(green.look).toEqual(GREEN);
    expect(colours(green)).toEqual(['#176B42', '#176B42', '#B3261E', '#FFD84D']);

    const repainted = { ...from, line: { ...line, bg: '#FFFFFF' } };
    expect(withLook(repainted, from, GREEN).line?.bg).toBe('#FFFFFF');
  });

  it('says what there is to buy, the largest categories first', () => {
    const products = ['Snacks', 'Jams', 'Snacks', 'Imli', 'Imli', 'Imli', 'Tea'].map((name) => ({ category: { name } }));
    expect(sellsWhat(products)).toBe('Imli, Snacks and Jams, with live prices and stock.');
    expect(sellsWhat([])).toBe('');
  });
});

describe('when a banner is shown', () => {
  it.each([
    [{ on: false }, 'Off', false],
    [{}, 'On', true],
    [{ from: '2026-12-29' }, `Starts ${formatDateKey('2026-12-29')}`, false],
    [{ from: '2026-12-28' }, 'On', true],
    [{ until: '2026-12-28' }, `Until ${formatDateKey('2026-12-28')}`, true],
    [{ until: '2026-12-27' }, 'Ended', false],
  ])('%o is %s', (overrides, state, live) => {
    expect(stateOf(item(overrides), TODAY)).toBe(state);
    expect(isLive(item(overrides), TODAY)).toBe(live);
  });
});

describe('what must be there before it can be published', () => {
  it.each([
    [{ heading: ' ' }, { heading: 'Write a heading.' }],
    [{ style: 'products' }, { products: 'Choose at least one product.' }],
    [{ style: 'picture', heading: '' }, { picture: 'Choose a picture.', alt: 'Write what the picture says.' }],
    [{ style: 'picture', heading: '', picture: '/a.webp', alt: 'Eid offer' }, {}],
    [{ opens: { to: 'product', id: null } }, { opens: 'Choose the product it opens.' }],
    [{ from: '2026-12-10', until: '2026-12-09' }, { until: 'The last day is before the first.' }],
    [{ on: false, heading: '' }, {}],
    [{ on: false, from: '2026-12-10', until: '2026-12-09' }, { until: 'The last day is before the first.' }],
  ])('%o', (overrides, problems) => {
    expect(problemsOf(item(overrides) as ReturnType<typeof newItem>)).toEqual(problems);
  });
});
