'use server';

import { getProducts } from '@/data/catalogue';
import { isId } from '@/lib/ids';
import { checkOrder, orderNumber } from '@/lib/order-check';
import { settings } from '@/lib/settings';

const text = (value) => (typeof value === 'string' ? value : '');

const readItems = (value) => {
  try {
    return JSON.parse(text(value).slice(0, 20_000));
  } catch {
    return null;
  }
};

/**
 * Checks the order on the server and gives it a number. On sample data that is all; connected to the POS, it is saved there.
 * Answers { errors } for the form, { problems } for the cart, { closed } when no order can be taken, or { order }.
 */
export async function placeOrder(_previous, form) {
  // On sample data an order goes nowhere, so a live shop must not take one. The POS connection replaces this line.
  if (settings.live) return { closed: true };

  const requestId = text(form.get('requestId'));
  if (!isId(requestId)) return { errors: { items: 'Open your cart and try again.' } };

  const result = checkOrder(
    {
      items: readItems(form.get('items')),
      expectedTotal: Number(form.get('expectedTotal')),
      ...Object.fromEntries(['how', 'name', 'phone', 'address', 'notes'].map((field) => [field, text(form.get(field))])),
    },
    await getProducts(),
  );
  if (!result.order) return result;

  const placedAt = new Date().toISOString();
  return { order: { number: await orderNumber(requestId), requestId, status: 'pending', placedAt, history: [{ status: 'pending', at: placedAt }], ...result.order } };
}
