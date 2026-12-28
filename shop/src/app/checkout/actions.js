'use server';

import { revalidateTag, updateTag } from 'next/cache';
import { getShop } from '@/data/catalogue';
import { askForCustomer } from '@/data/pos';
import { buildCart, cleanItems } from '@/lib/cart-lines';
import { isId } from '@/lib/ids';
import { checkDetails, checkOrder, orderNumber } from '@/lib/order-check';
import { asGuid, fromPos, readProblems, toItems } from '@/lib/pos-orders';
import { settings } from '@/lib/settings';

const text = (value) => (typeof value === 'string' ? value : '');

const readItems = (value) => {
  try {
    return JSON.parse(text(value).slice(0, 20_000));
  } catch {
    return null;
  }
};

const OPEN_AGAIN = 'Open your cart and try again.';

/** The first thing the POS says about each field. What it says about an item belongs to the cart. */
function namedErrors(fieldErrors) {
  const errors = {};
  for (const [field, [message]] of Object.entries(fieldErrors)) {
    if (['name', 'phone', 'address', 'notes'].includes(field)) errors[field] = message;
    else errors.items ??= field.startsWith('items') ? message : OPEN_AGAIN;
  }
  return errors;
}

async function sendToPos(input, requestId) {
  const { errors, items, details } = checkDetails(input);
  if (errors) return { errors };
  const { how, ...rest } = details;
  try {
    const { order, secret } = await askForCustomer('orders', {
      requestId: asGuid(requestId),
      items: toItems(items),
      expectedTotal: input.expectedTotal.toFixed(2),
      delivery: how === 'collect' ? 'COLLECT' : 'DELIVER',
      ...rest,
    });
    // Not `updateTag`: that throws every prepared page away, and none could open if the POS stopped just now.
    revalidateTag('products', 'max');
    return { order: { ...fromPos(order), requestId, secret } };
  } catch (error) {
    if (error.details?.problems) {
      updateTag('products');
      return { problems: readProblems(error.details.problems) };
    }
    if (error.details?.fieldErrors) return { errors: namedErrors(error.details.fieldErrors) };
    if (error.status === 429) return { wait: true };
    // Nothing about the customer: this is kept in a log.
    console.error('An order was not confirmed by the POS:', error.status ?? error.name, error.message);
    return { failed: true };
  }
}

/**
 * Sends the order to the POS, which sets the prices, holds the stock and gives the number. On samples it goes nowhere.
 * Answers { errors } for the form, { problems } for the cart, { wait } after too many, { failed } when it is not known
 * whether the order arrived, or { order }. The same `requestId` sent again gives the same order.
 */
export async function placeOrder(_previous, form) {
  const requestId = text(form.get('requestId'));
  if (!isId(requestId)) return { errors: { items: OPEN_AGAIN } };

  const input = {
    items: readItems(form.get('items')),
    expectedTotal: Number(form.get('expectedTotal')) || 0,
    ...Object.fromEntries(['how', 'name', 'phone', 'address', 'notes'].map((field) => [field, text(form.get(field))])),
  };
  if (settings.pos) return sendToPos(input, requestId);

  const { products, minimumOrder } = await getShop();
  const result = checkOrder(input, products, minimumOrder);
  if (!result.order) return result;
  const placedAt = new Date().toISOString();
  return { order: { number: await orderNumber(requestId), requestId, status: 'pending', placedAt, history: [{ status: 'pending', at: placedAt }], ...result.order } };
}

const sameProblem = (one) => (other) => one.kind === other.kind && one.key === other.key && one.left === other.left;

const smallest = (problems) => problems.find(({ kind }) => kind === 'minimum')?.minimum ?? 0;

/** What is wrong with this cart right now. The page may be half a minute behind; if it is, it gets today's products too. */
export async function checkCart(cart) {
  const items = cleanItems(cart);
  const wanted = toItems(items);
  if (!settings.pos || wanted.length === 0) return [];
  try {
    const answer = await askForCustomer('cart/check', { items: wanted });
    const problems = readProblems(answer.problems);
    const { products, minimumOrder } = await getShop();
    const shown = buildCart(items, products, minimumOrder);
    // What the page already shows, or can never show, is no reason to ask for all products again.
    const changed = problems.some((problem) => problem.kind !== 'minimum' && problem.left !== null && !shown.problems.some(sameProblem(problem)));
    if (changed || Number(answer.total) !== shown.total || smallest(problems) !== smallest(shown.problems)) updateTag('products');
    return problems;
  } catch {
    // The POS checks again when the order is placed, so the customer can go on.
    return [];
  }
}
