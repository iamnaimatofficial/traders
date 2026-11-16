import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { asUnavailable } from './picture-browser.js';
import type { PictureLanguage } from './picture.js';

/**
 * The pictures' typefaces, as `@font-face` rules with the fonts inside them.
 *
 * Sora for every figure and for English; Noto Nastaliq Urdu for Urdu, which a system
 * font would set in the wrong script style. Both ship with the API as npm packages, so
 * a picture never depends on what is installed on the machine or on the network.
 *
 * Read from disk once per language and kept: the Urdu set is about 600 KB of text, the
 * same on every picture.
 */

const require = createRequire(import.meta.url);

interface Face {
  family: string;
  /** The woff2 file for a weight, as its package exports it. */
  file: (weight: number) => string;
  weights: readonly number[];
}

const SORA: Face = {
  family: 'Sora',
  file: (weight) => `@fontsource/sora/files/sora-latin-${weight}-normal.woff2`,
  weights: [400, 600, 700, 800],
};

const NASTALIQ: Face = {
  family: 'Noto Nastaliq Urdu',
  file: (weight) => `@fontsource/noto-nastaliq-urdu/files/noto-nastaliq-urdu-arabic-${weight}-normal.woff2`,
  weights: [400, 600, 700],
};

const FACES: Record<PictureLanguage, readonly Face[]> = { en: [SORA], ur: [SORA, NASTALIQ] };

async function faceCss(face: Face): Promise<string> {
  const rules = await Promise.all(
    face.weights.map(async (weight) => {
      const font = await readFile(require.resolve(face.file(weight)));
      // `block`: text waits for its own face rather than flashing a fallback into the picture.
      return `@font-face{font-family:'${face.family}';font-style:normal;font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${font.toString('base64')}) format('woff2');}`;
    }),
  );
  return rules.join('\n');
}

const cache = new Map<PictureLanguage, Promise<string>>();

/** The `@font-face` rules a picture in this language needs. */
export function fontCss(language: PictureLanguage): Promise<string> {
  let css = cache.get(language);
  if (!css) {
    // A font package missing (the app updated without its dependencies installed) is said
    // plainly, as the browser library missing is.
    css = Promise.all(FACES[language].map(faceCss)).then(
      (parts) => parts.join('\n'),
      (error: unknown) => Promise.reject(asUnavailable(error)),
    );
    // A failed read is not remembered: the next picture tries again.
    css.catch(() => cache.delete(language));
    cache.set(language, css);
  }
  return css;
}
