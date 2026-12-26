import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { unauthenticated } from '../../utils/app-error.js';
import { created, ok } from '../../utils/http.js';
import type { Actor } from '../bookings/booking.service.js';
import type { idParamSchema } from '../../utils/query.js';
import type {
  checkInSchema,
  checkOutSchema,
  endSessionSchema,
  historyQuerySchema,
  locationBatchSchema,
  orderLocationSchema,
  saveCustomerLocationSchema,
  startSessionSchema,
} from './gps.schema.js';
import * as locations from './location.service.js';
import * as staff from './staff.service.js';
import * as tracking from './tracking.service.js';
import * as visits from './visit.service.js';

function actorOf(req: Request): Actor {
  if (!req.user) throw unauthenticated();
  return req.user;
}

export async function staffBoard(_req: Request, res: Response): Promise<void> {
  ok(res, await staff.staffBoard());
}

export async function staffDay(req: Request, res: Response): Promise<void> {
  const { params, query } = validated<{ params: typeof idParamSchema; query: typeof historyQuerySchema }>(req);
  ok(res, await staff.staffDay(params.id, query.date));
}

export async function startSession(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof startSessionSchema }>(req);
  const { replayed, ...result } = await tracking.startSession(body, actorOf(req));
  // 200 for a repeat: nothing new was made.
  if (replayed) ok(res, result);
  else created(res, result);
}

export async function endSession(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof endSessionSchema }>(req);
  ok(res, await tracking.endSession(body, actorOf(req)));
}

export async function saveBatch(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof locationBatchSchema }>(req);
  ok(res, await tracking.saveBatch(body, actorOf(req)));
}

export async function myLocation(req: Request, res: Response): Promise<void> {
  ok(res, await tracking.myLocation(actorOf(req)));
}

export async function myHistory(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof historyQuerySchema }>(req);
  ok(res, await tracking.myHistory(query.date, actorOf(req)));
}

export async function checkIn(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof checkInSchema }>(req);
  const { visit, replayed } = await visits.checkIn(body, actorOf(req));
  if (replayed) ok(res, visit);
  else created(res, visit);
}

export async function checkOut(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof checkOutSchema }>(req);
  ok(res, await visits.checkOut(body, actorOf(req)));
}

export async function listCustomerLocations(req: Request, res: Response): Promise<void> {
  ok(res, await locations.listCustomerLocations(actorOf(req)));
}

export async function saveCustomerLocation(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof saveCustomerLocationSchema }>(req);
  ok(res, await locations.saveCustomerLocation(params.id, body, actorOf(req)));
}

export async function saveOrderLocation(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof orderLocationSchema }>(req);
  ok(res, await locations.saveOrderLocation(body, actorOf(req)));
}
