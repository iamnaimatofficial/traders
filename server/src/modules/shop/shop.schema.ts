import { z } from 'zod';
import { moneyField } from '../../utils/numeric.js';
import { nameField, optionalText } from '../../utils/query.js';

/** What the online shop sends. No price is in it but the total the customer saw, which is only compared. */

const id = (message: string) => z.string().guid(message);

const items = z
  .array(
    z.object({
      productId: id('That product is not valid.'),
      unitId: id('That unit is not valid.'),
      quantity: z.number().int('Order whole numbers only.').min(1, 'Order at least one.').max(9999, 'Order at most 9,999 of one item.'),
    }),
  )
  .min(1, 'Your cart is empty.')
  .max(100, 'An order may hold at most 100 items.')
  .refine((lines) => new Set(lines.map((line) => `${line.productId}:${line.unitId}`)).size === lines.length, {
    message: 'Each product and unit may appear only once.',
  });

/** A Pakistani mobile number however it was typed, kept as 03xxxxxxxxx. */
const mobile = z
  .string()
  .max(40, 'Enter a mobile number like 0321 1234567.')
  .transform((typed) => typed.replace(/\D/g, '').replace(/^(0092|92)(?=3)/, '0'))
  .pipe(z.string().regex(/^03\d{9}$/, 'Enter a mobile number like 0321 1234567.'));

/** An order number however it was typed. */
export const orderNumberOf = (typed: unknown) => (typeof typed === 'string' ? typed.trim().toUpperCase().slice(0, 40) : '');
const number = z.string().transform(orderNumberOf);
const secret = z.string().max(100);

export const checkCartSchema = z.object({ items });

export const placeOrderSchema = z
  .object({
    /** One per cart, made on the customer's device, so sending it twice orders it once. */
    requestId: id('That request identifier is not valid.'),
    items,
    expectedTotal: moneyField('Total'),
    delivery: z.enum(['DELIVER', 'COLLECT'], 'Choose delivery or collection.'),
    name: nameField('Name', { min: 1, max: 100 }),
    phone: mobile,
    address: optionalText(300, 'Address'),
    notes: optionalText(300, 'Notes'),
  })
  .refine(({ delivery, address }) => delivery === 'COLLECT' || Boolean(address), {
    path: ['address'],
    message: 'Enter the address for delivery.',
  });

export const readOrdersSchema = z.object({ orders: z.array(z.object({ number, secret })).max(50) });
export const findOrderSchema = z.object({ number, phone: mobile });
export const cancelOrderSchema = z.object({ number, secret });

export type CartItem = z.infer<typeof checkCartSchema>['items'][number];
export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;
export type OrderKey = z.infer<typeof cancelOrderSchema>;
export type FindOrderInput = z.infer<typeof findOrderSchema>;
