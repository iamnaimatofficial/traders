// The colours of the shop, from the two the owner chooses on the Shop banners page of the POS.
// That page shows them first, with the same rules, in client/src/features/shop-design/design-rules.ts. Change them together.

export const WHITE = '#FFFFFF';
const BLACK = '#000000';

/** Used until the owner chooses. They are written in globals.css too. */
export const OWN = {
  main: '#10273A',
  mainSoft: '#1D3E59',
  onMain: '#C3D0DC',
  mainEdge: '#7F95A8',
  blue: '#24496E',
  ink: '#10273A',
  second: '#F5C542',
  secondSoft: '#FFD45C',
  tint: '#EAF0F6',
};

/** The parts that follow from the owner's choice, under the names the styles use. */
const STYLES = { main: 'navy', mainSoft: 'navy-soft', onMain: 'on-navy', mainEdge: 'navy-edge', blue: 'blue', ink: 'ink', second: 'yellow', secondSoft: 'yellow-soft', tint: 'tint' };

const parts = (colour) => [1, 3, 5].map((at) => Number.parseInt(colour.slice(at, at + 2), 16));

/** Relative luminance, from WCAG 2. */
function luminance(colour) {
  const [red, green, blue] = parts(colour).map((part) => {
    const share = part / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrast(one, other) {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/** `share` of the way from one colour to another. */
function mix(one, other, share) {
  const to = parts(other);
  const mixed = parts(one).map((part, at) => Math.round(part + (to[at] - part) * share));
  return `#${mixed.map((part) => part.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** As little of the other colour as makes it easy to read. */
function until(colour, other, isGood) {
  for (let share = 0; share < 1; share += 0.04) {
    const mixed = mix(colour, other, share);
    if (isGood(mixed)) return mixed;
  }
  return other;
}

const isColour = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

/** Every colour of the shop. The main one gets darker, and the second lighter, when words on it could not be read. */
export function paletteOf(chosen) {
  if (!isColour(chosen?.main) || !isColour(chosen.second)) return OWN;
  const [wanted, accent] = [chosen.main.toUpperCase(), chosen.second.toUpperCase()];
  if (wanted === OWN.main && accent === OWN.second) return OWN;

  const main = until(wanted, BLACK, (colour) => contrast(WHITE, colour) >= 5.5);
  const lighter = mix(main, WHITE, 0.12);
  const canBeLighter = contrast(WHITE, lighter) >= 5.5;
  const ink = until(main, BLACK, (colour) => contrast(WHITE, colour) >= 12);
  const second = until(accent, WHITE, (colour) => contrast(ink, colour) >= 5);
  return {
    main,
    mainSoft: canBeLighter ? lighter : mix(main, BLACK, 0.16),
    onMain: until(mix(main, WHITE, 0.75), WHITE, (colour) => contrast(colour, main) >= 4.5),
    mainEdge: mix(main, WHITE, 0.5),
    blue: canBeLighter ? lighter : main,
    ink,
    second,
    secondSoft: mix(second, WHITE, 0.2),
    tint: mix(main, WHITE, 0.92),
  };
}

/** For the page's root element. Nothing for the shop's own colours, which the styles already have. */
export const cssColours = (palette) =>
  palette.main === OWN.main && palette.second === OWN.second ? {} : Object.fromEntries(Object.entries(STYLES).map(([part, name]) => [`--color-${name}`, palette[part]]));
