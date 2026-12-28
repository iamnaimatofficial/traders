import { Router } from 'express';
import { refreshStorageUsage } from '../../middleware/storage-usage.js';
import { notFound } from '../../utils/app-error.js';
import { asyncHandler } from '../../utils/http.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './shop.controller.js';
import { requireShopKey, shopLimiter } from './shop-access.js';
import { cancelOrderSchema, checkCartSchema, findOrderSchema, orderNumberOf, placeOrderSchema, readOrdersSchema } from './shop.schema.js';

/**
 * What the online shop's server may ask. Nobody signs in here: the key opens the door,
 * and an order is opened by its own secret.
 *
 * Mounted before the general request limit, which counts by address (see
 * `shopClientAddress`), so everything under this path has a limit of its own.
 */
export const shopRouter = Router();

shopRouter.use(requireShopKey);
shopRouter.use((_req, res, next) => {
  // Order secrets and customers' details travel here. Nothing between may keep a copy.
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const reading = shopLimiter('read', 600, 15);

// No limit: only the shop's own server asks this, for all customers together. A limit here would shut the shop for everyone.
shopRouter.get('/catalogue', refreshStorageUsage, asyncHandler(controller.catalogue));
shopRouter.post('/cart/check', reading, validate({ body: checkCartSchema }), asyncHandler(controller.checkCart));
shopRouter.post('/orders', shopLimiter('place', 30, 60), validate({ body: placeOrderSchema }), asyncHandler(controller.placeOrder));
shopRouter.post('/orders/read', reading, validate({ body: readOrdersSchema }), asyncHandler(controller.readOrders));
shopRouter.post('/orders/cancel', reading, validate({ body: cancelOrderSchema }), asyncHandler(controller.cancelOrder));
// Order numbers follow each other, so what stops a stranger is the phone: few tries for one number, from anywhere.
shopRouter.post(
  '/orders/find',
  shopLimiter('find', 20, 15),
  shopLimiter('find-number', 10, 60, (req) => orderNumberOf(req.body?.number)),
  validate({ body: findOrderSchema }),
  asyncHandler(controller.findOrder),
);

shopRouter.use((_req, _res, next) => next(notFound('The requested endpoint does not exist.')));
