import { z } from 'zod';
import { localDateField } from '../../utils/query.js';

/**
 * What the owner may decide about the online shop's look.
 *
 * Checked when it is published, and once more when it is read back, because an old
 * design stays in the database when the program changes.
 */

export const MAX_BANNERS = 5;
export const MAX_POSTERS = 3;
const PRODUCTS_ON_BANNER = 5;
const PRODUCTS_ON_POSTER = 2;

const words = (longest: number) => z.string().trim().max(longest, `Use ${longest} letters or fewer.`);
const position = z.enum(['left', 'center', 'right']);
const colour = z.string().regex(/^#[0-9a-f]{6}$/i, 'Choose a colour.');
const ink = z.enum(['auto', 'white', 'dark']);
const day = localDateField.refine((value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}, 'Choose a day that exists.');

const lineSchema = z
  .object({ on: z.boolean(), text: words(120), pos: position, bg: colour, ink })
  .refine(({ on, text }) => !on || text, { message: 'Write the text, or turn the line off.', path: ['text'] });

/** The shop makes the main colour darker, or the second lighter, when words on it could not be read. */
const lookSchema = z.object({ main: colour, second: colour, about: words(160) });

const itemSchema = (mostProducts: number) =>
  z
    .object({
      id: z.uuid(),
      on: z.boolean(),
      style: z.enum(['products', 'picture', 'plain']),
      heading: words(60),
      text: words(120),
      button: words(24),
      opens: z.object({ to: z.enum(['products', 'quick', 'category', 'product']), id: z.uuid().nullable() }),
      pos: position,
      bg: colour,
      ink,
      products: z.array(z.uuid()).max(mostProducts, `Choose ${mostProducts} products or fewer.`),
      picture: z.string().max(500).nullable(),
      phonePicture: z.string().max(500).nullable(),
      alt: words(160),
      from: day.nullable(),
      until: day.nullable(),
    })
    .superRefine((item, context) => {
      const wrong = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message });
      if (item.from && item.until && item.from > item.until) wrong('until', 'The last day is before the first.');
      // Something that is off may be half finished.
      if (!item.on) return;
      if (item.style === 'picture') {
        if (!item.picture) wrong('picture', 'Choose a picture.');
        if (!item.heading && !item.alt) wrong('alt', 'Write what the picture says.');
      } else if (!item.heading) wrong('heading', 'Write a heading.');
      if (item.style === 'products' && item.products.length === 0) wrong('products', 'Choose at least one product.');
      if (item.opens.to === 'category' && !item.opens.id) wrong('opens', 'Choose the category it opens.');
      if (item.opens.to === 'product' && !item.opens.id) wrong('opens', 'Choose the product it opens.');
    });

export const designSchema = z
  .object({
    /** Absent in a design from before the shop had colours of its own. */
    look: lookSchema.optional(),
    line: lineSchema,
    banners: z.array(itemSchema(PRODUCTS_ON_BANNER)).max(MAX_BANNERS, `At most ${MAX_BANNERS} banners.`),
    posters: z.array(itemSchema(PRODUCTS_ON_POSTER)).max(MAX_POSTERS, `At most ${MAX_POSTERS} offer posters.`),
  })
  .refine(({ banners, posters }) => new Set([...banners, ...posters].map(({ id }) => id)).size === banners.length + posters.length, {
    message: 'The same banner is there twice.',
  });

export const publishSchema = z.object({ version: z.number().int().min(0), content: designSchema });

export type Look = z.infer<typeof lookSchema>;
export type Design = z.infer<typeof designSchema>;
export type DesignItem = Design['banners'][number];
