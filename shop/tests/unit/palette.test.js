import { describe, expect, test } from 'vitest';
import { OWN, contrast, cssColours, paletteOf } from '@/lib/palette';

const WHITE = '#FFFFFF';
const EVERY = ['00', '33', '66', '99', 'CC', 'FF'];
const colours = EVERY.flatMap((red) => EVERY.flatMap((green) => EVERY.map((blue) => `#${red}${green}${blue}`)));

describe('the colours of the shop, from the two the owner chose', () => {
  test('without a choice they are the shop’s own, and nothing is written over', () => {
    expect(paletteOf(null)).toEqual(OWN);
    expect(paletteOf({ main: '#10273a', second: '#f5c542' })).toEqual(OWN);
    expect(cssColours(OWN)).toEqual({});
  });

  test('a colour that can be read stays as it was chosen', () => {
    expect(paletteOf({ main: '#176B42', second: '#FFD84D' })).toMatchObject({ main: '#176B42', second: '#FFD84D' });
  });

  test('whatever is chosen, every word can be read', () => {
    for (const colour of colours) {
      const { main, mainSoft, onMain, blue, ink, second, secondSoft, tint } = paletteOf({ main: colour, second: colour });
      const pairs = { 'white on main': [WHITE, main], 'white on main, pointed at': [WHITE, mainSoft], 'footer on main': [onMain, main], 'link on white': [blue, WHITE], 'link on tint': [blue, tint], 'white on blue': [WHITE, blue], 'main on tint': [main, tint], 'text on second': [ink, second], 'text on second, pointed at': [ink, secondSoft], 'text on tint': [ink, tint] };
      for (const [what, [one, other]] of Object.entries(pairs)) expect.soft(contrast(one, other), `${what}, from ${colour}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('they go to the page under the names the styles use', () => {
    expect(cssColours(paletteOf({ main: '#176B42', second: '#FFD84D' }))).toMatchObject({ '--color-navy': '#176B42', '--color-yellow': '#FFD84D' });
  });

  test('nonsense from an old or strange POS is the shop’s own', () => {
    for (const none of [undefined, {}, { main: 'red', second: '#F5C542' }, { main: 'url(x)', second: 3 }]) expect(paletteOf(none)).toEqual(OWN);
  });
});
