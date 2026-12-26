import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { PERMISSIONS } from '../roles/permissions.js';
import * as controller from './gps.controller.js';
import {
  checkInSchema,
  checkOutSchema,
  endSessionSchema,
  historyQuerySchema,
  locationBatchSchema,
  orderLocationSchema,
  saveCustomerLocationSchema,
  startSessionSchema,
} from './gps.schema.js';

/** The order bookers' Android app. See docs/FIELD-APP-API.md. */
export const gpsRouter: Router = Router();

gpsRouter.use(authenticate);

// The office looking at the bookers.
const LOCATE = requirePermission(PERMISSIONS.STAFF_LOCATE);
gpsRouter.get('/staff', LOCATE, asyncHandler(controller.staffBoard));
gpsRouter.get(
  '/staff/:id/day',
  LOCATE,
  validate({ params: idParamSchema, query: historyQuerySchema }),
  asyncHandler(controller.staffDay),
);

// Everything below is a booker's own.
gpsRouter.use(requirePermission(PERMISSIONS.ORDERS_BOOK));

gpsRouter.post('/session/start', validate({ body: startSessionSchema }), asyncHandler(controller.startSession));
gpsRouter.post('/session/end', validate({ body: endSessionSchema }), asyncHandler(controller.endSession));

gpsRouter.post('/location/batch', validate({ body: locationBatchSchema }), asyncHandler(controller.saveBatch));
gpsRouter.get('/my-location', asyncHandler(controller.myLocation));
gpsRouter.get('/my-history', validate({ query: historyQuerySchema }), asyncHandler(controller.myHistory));

gpsRouter.post('/customer-visit/check-in', validate({ body: checkInSchema }), asyncHandler(controller.checkIn));
gpsRouter.post('/customer-visit/check-out', validate({ body: checkOutSchema }), asyncHandler(controller.checkOut));

gpsRouter.get('/customer-locations', asyncHandler(controller.listCustomerLocations));
gpsRouter.put(
  '/customers/:id/location',
  validate({ params: idParamSchema, body: saveCustomerLocationSchema }),
  asyncHandler(controller.saveCustomerLocation),
);
gpsRouter.post('/order-location', validate({ body: orderLocationSchema }), asyncHandler(controller.saveOrderLocation));
