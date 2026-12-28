import { z } from 'zod';
import { buildCart, cleanItems } from './cart-lines';

const text = (longest, tooLong) => z.string().trim().max(longest, tooLong);

const mobile = z
  .string()
  .transform((typed) => typed.replace(/[\s()-]/g, '').replace(/^(\+92|0092|92)(?=3)/, '0'))
  .pipe(z.string().regex(/^03\d{9}$/, 'Enter a mobile number like 0321 1234567.'));

const typed = z
  .object({
    how: z.enum(['deliver', 'collect'], 'Choose delivery or collection.'),
    name: text(100, 'Keep the name under 100 letters.').min(1, 'Enter your name or shop name.'),
    phone: mobile,
    address: text(300, 'Keep the address under 300 letters.'),
    notes: text(300, 'Keep the notes under 300 letters.'),
  })
  .superRefine((value, context) => {
    if (value.how === 'deliver' && !value.address) context.addIssue({ code: 'custom', path: ['address'], message: 'Enter the address for delivery.' });
  });

const ORDER = ['items', 'how', 'name', 'phone', 'address', 'notes'];

const firstErrors = (issues) => {
  const found = {};
  for (const { path, message } of issues) found[path[0]] ??= message;
  return Object.fromEntries(ORDER.filter((field) => field in found).map((field) => [field, found[field]]));
};

/** What the customer typed: { errors }, or { items, details } ready to use. */
export function checkDetails(input) {
  const items = cleanItems(input.items);
  const parsed = typed.safeParse(input);
  const errors = parsed.success ? {} : firstErrors(parsed.error.issues);
  if (parsed.success === false && !errors.address && input.how === 'deliver' && !String(input.address ?? '').trim()) errors.address = 'Enter the address for delivery.';
  if (!Object.keys(items).length) errors.items = 'Your cart is empty.';
  if (Object.keys(errors).length) return { errors };

  const { address, ...rest } = parsed.data;
  return { items, details: { ...rest, address: rest.how === 'deliver' ? address : '' } };
}

/** Checks an order against today's products. Prices and stock come from `products`, never from the browser. */
export function checkOrder(input, products, minimumOrder = 0) {
  const { errors, items, details } = checkDetails(input);
  if (errors) return { errors };

  const cart = buildCart(items, products, minimumOrder);
  if (cart.problems.length) return { problems: cart.problems };
  if (input.expectedTotal !== undefined && input.expectedTotal !== cart.total) return { problems: [{ kind: 'price', total: cart.total }] };

  return {
    order: {
      ...details,
      lines: cart.lines.map(({ key, product, unit, quantity, sum }) => ({
        key,
        name: product.name,
        unitName: unit.word,
        price: unit.price,
        quantity,
        sum,
      })),
      total: cart.total,
    },
  };
}

/** The same request always gets the same number, so sending an order twice cannot make two. */
export async function orderNumber(requestId) {
  const hash = new DataView(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(requestId)));
  return `TEST-${String(hash.getUint32(0) % 1_000_000).padStart(6, '0')}`;
}
