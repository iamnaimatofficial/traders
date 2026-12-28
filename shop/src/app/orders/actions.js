'use server';

import { askForCustomer } from '@/data/pos';
import { fromPos } from '@/lib/pos-orders';
import { settings } from '@/lib/settings';

const text = (value) => (typeof value === 'string' ? value.slice(0, 100) : '');
const asKey = (order) => ({ number: text(order?.number), secret: text(order?.secret) });
const MOST = 50;

/** How these orders stand now. An order opens only with its secret; one that does not is left out. */
export async function readOrders(keys) {
  if (!settings.pos || !Array.isArray(keys)) return { failed: true };
  try {
    return { orders: (await askForCustomer('orders/read', { orders: keys.slice(0, MOST).map(asKey) })).map(fromPos) };
  } catch {
    return { failed: true };
  }
}

/** Answers { order }, { missing }, { wait } after too many tries, or { failed }. */
export async function findOrder(wanted) {
  if (!settings.pos) return { failed: true };
  try {
    const { order, secret } = await askForCustomer('orders/find', { number: text(wanted?.number), phone: text(wanted?.phone) });
    return { order: { ...fromPos(order), secret } };
  } catch ({ status }) {
    if (status === 429) return { wait: true };
    return status === 404 || status === 422 ? { missing: true } : { failed: true };
  }
}

/** Answers { order }, { late } when the shop has started on it, or { failed }. */
export async function cancelOrder(key) {
  if (!settings.pos) return { failed: true };
  try {
    return { order: fromPos(await askForCustomer('orders/cancel', asKey(key))) };
  } catch ({ status }) {
    return status === 409 ? { late: true } : { failed: true };
  }
}
