import type { Request, Response } from 'express';
import { created, ok } from '../../utils/http.js';
import { validated } from '../../middleware/validate.js';
import { shopCatalogue } from './catalogue.service.js';
import * as orders from './shop-order.service.js';
import type { cancelOrderSchema, checkCartSchema, findOrderSchema, placeOrderSchema, readOrdersSchema } from './shop.schema.js';

export async function catalogue(_req: Request, res: Response): Promise<void> {
  ok(res, await shopCatalogue());
}

export async function checkCart(req: Request, res: Response): Promise<void> {
  ok(res, await orders.checkCart(validated<{ body: typeof checkCartSchema }>(req).body.items));
}

export async function placeOrder(req: Request, res: Response): Promise<void> {
  const { replayed, ...opened } = await orders.placeOrder(validated<{ body: typeof placeOrderSchema }>(req).body);
  if (replayed) ok(res, opened);
  else created(res, opened);
}

export async function readOrders(req: Request, res: Response): Promise<void> {
  ok(res, await orders.readOrders(validated<{ body: typeof readOrdersSchema }>(req).body.orders));
}

export async function findOrder(req: Request, res: Response): Promise<void> {
  ok(res, await orders.findOrder(validated<{ body: typeof findOrderSchema }>(req).body));
}

export async function cancelOrder(req: Request, res: Response): Promise<void> {
  ok(res, await orders.cancelOrder(validated<{ body: typeof cancelOrderSchema }>(req).body));
}
