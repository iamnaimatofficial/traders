import { readFileSync } from 'node:fs';

/** What run.mjs put in the POS. */
export const filled = JSON.parse(process.env.POS_FILLED);

/** The office's side: the POS as its own web pages use it. */
export async function office(method, url, body) {
  const isForm = body instanceof FormData;
  const response = await fetch(`${filled.pos}/api${url}`, { method, headers: { cookie: filled.cookies, ...(!isForm && { 'content-type': 'application/json' }) }, body: isForm ? body : body && JSON.stringify(body) });
  if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${await response.text()}`);
  return (await response.json()).data;
}

export const onlineOrders = () => office('GET', '/bookings?source=online&state=all&pageSize=100');

export const orderOf = async (number) => {
  const { id } = (await onlineOrders()).find((order) => order.number === number);
  return office('GET', `/bookings/${id}`);
};

export async function confirm(number) {
  const { id } = await orderOf(number);
  await office('PATCH', `/bookings/${id}`, { customerId: filled.customer });
  await office('POST', `/bookings/${id}/approve`, { mode: 'confirm' });
}

export const step = async (number, name) => office('POST', `/bookings/${(await orderOf(number)).id}/step`, { step: name });

export const smallestOrder = async (amount) => office('PUT', '/business', { ...(await office('GET', '/business')), onlineMinimumOrder: amount });

/** Shuts the shop's way to the POS, or opens it. See run.mjs. */
export const door = (mode) => fetch(filled.door, { method: 'POST', body: mode });

export const logs = () => [process.env.POS_LOG, process.env.SHOP_LOG].map((file) => readFileSync(file, 'utf8')).join('\n');
