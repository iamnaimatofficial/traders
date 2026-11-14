import { describe, expect, it } from 'vitest';
// The config belongs to the Node-side TypeScript project, so it is read as text
// rather than imported: the type scale it declares is what `cn` must recognise.
import tailwindConfigSource from '../../tailwind.config.ts?raw';
import { cn } from './cn';

/** The keys of `theme.extend.fontSize`, read from the config itself. */
function configuredFontSizes(): string[] {
  const block = /fontSize:\s*\{([\s\S]*?)\n\s*\},/.exec(tailwindConfigSource)?.[1] ?? '';
  return [...block.matchAll(/^\s*'?([\w-]+)'?\s*:/gm)].map((match) => match[1] as string);
}

describe('cn', () => {
  it('keeps every size in the type scale beside a text colour', () => {
    // tailwind-merge knows only Tailwind's stock sizes and takes any other
    // `text-*` for a colour, so `text-h1 text-ink` used to collapse to
    // `text-ink` and every headline figure lost its size.
    const sizes = configuredFontSizes();
    expect(sizes.length).toBeGreaterThan(0);

    for (const size of sizes) {
      expect(cn(`text-${size}`, 'text-ink')).toBe(`text-${size} text-ink`);
    }
  });

  it('lets a later size replace an earlier one', () => {
    expect(cn('text-body', 'text-caption')).toBe('text-caption');
  });

  it('lets a later colour replace an earlier one', () => {
    expect(cn('text-ink', 'text-danger')).toBe('text-danger');
  });
});
