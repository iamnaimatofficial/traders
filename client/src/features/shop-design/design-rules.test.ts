import { describe, expect, it } from 'vitest';
import { formatDateKey } from '@/lib/format';
import { buttonColours, contrast, inkOf, isLive, newItem, problemsOf, shelfOf, stateOf } from './design-rules';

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
