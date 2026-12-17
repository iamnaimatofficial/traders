import { describe, expect, it } from 'vitest';
import { DEFAULT_BRAND_NAME, DEFAULT_BRAND_TAGLINE, initialsOf, resolveBrand } from './brand-config';

describe('resolveBrand', () => {
  it('falls back to the built-in name when nothing is set', () => {
    expect(resolveBrand({})).toEqual({
      name: DEFAULT_BRAND_NAME,
      shortName: 'NT',
      tagline: DEFAULT_BRAND_TAGLINE,
    });
  });

  it('reads the three settings', () => {
    expect(
      resolveBrand({ VITE_APP_NAME: 'Hassan Hardware', VITE_APP_SHORT_NAME: 'hh', VITE_APP_TAGLINE: 'Billing and stock' }),
    ).toEqual({ name: 'Hassan Hardware', shortName: 'hh', tagline: 'Billing and stock' });
  });

  it('treats blank and whitespace-only values as not set', () => {
    // An empty `VITE_APP_NAME=` line, or a Docker build argument left empty.
    expect(resolveBrand({ VITE_APP_NAME: '', VITE_APP_SHORT_NAME: '   ', VITE_APP_TAGLINE: '' })).toEqual(resolveBrand({}));
  });

  it('trims and collapses whitespace', () => {
    expect(resolveBrand({ VITE_APP_NAME: '  Hassan   Hardware \n' }).name).toBe('Hassan Hardware');
  });

  it('derives the tile letters from the name when no short name is given', () => {
    expect(resolveBrand({ VITE_APP_NAME: 'Hassan Hardware' }).shortName).toBe('HH');
    expect(resolveBrand({ VITE_APP_NAME: 'Al Noor Electric Store' }).shortName).toBe('AN');
  });

  it('keeps the name, short name and tagline within their limits', () => {
    const brand = resolveBrand({
      VITE_APP_NAME: 'N'.repeat(100),
      VITE_APP_SHORT_NAME: 'ABCDEFGH',
      VITE_APP_TAGLINE: 'T'.repeat(100),
    });
    expect(brand.name).toHaveLength(60);
    expect(brand.shortName).toBe('ABCD');
    expect(brand.tagline).toHaveLength(60);
  });

  it('ignores values that are not text', () => {
    expect(resolveBrand({ VITE_APP_NAME: 42, VITE_APP_SHORT_NAME: true, VITE_APP_TAGLINE: null })).toEqual(resolveBrand({}));
  });
});

describe('initialsOf', () => {
  it('uses the first letter of the first two words', () => {
    expect(initialsOf('Naimat Traders')).toBe('NT');
    expect(initialsOf('  hassan   hardware  store ')).toBe('HH');
  });

  it('uses the first two letters of a single word', () => {
    expect(initialsOf('Hassan')).toBe('HA');
  });

  it('is empty for an empty name', () => {
    expect(initialsOf('   ')).toBe('');
  });
});
