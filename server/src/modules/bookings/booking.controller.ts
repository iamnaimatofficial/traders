import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { unauthenticated } from '../../utils/app-error.js';
import { created, noContent, ok } from '../../utils/http.js';
import type { idParamSchema } from '../../utils/query.js';
import { approveBooking } from './booking.approval.js';
import * as service from './booking.service.js';
import { setOrderStep } from './booking.steps.js';
import type {
  approveBookingSchema,
  bookingSummaryQuerySchema,
  createBookingSchema,
  listBookingsQuerySchema,
  orderStepSchema,
  rejectBookingSchema,
  updateBookingSchema,
} from './booking.schema.js';

function actorOf(req: Request): service.Actor {
  if (!req.user) throw unauthenticated();
  return req.user;
}

export async function create(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof createBookingSchema }>(req);
  const result = await service.createBooking(body, actorOf(req));
  // 200 for a repeat: nothing new was made.
  if (result.replayed) ok(res, result.booking);
  else created(res, result.booking);
}

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listBookingsQuerySchema }>(req);
  const { rows, meta } = await service.listBookings(query, actorOf(req));
  ok(res, rows, meta);
}

export async function daySummary(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof bookingSummaryQuerySchema }>(req);
  ok(res, await service.bookingDaySummary(query, actorOf(req)));
}

export async function pendingCount(_req: Request, res: Response): Promise<void> {
  ok(res, { count: await service.countWaitingBookings() });
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getBooking(params.id, actorOf(req)));
}

export async function update(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updateBookingSchema }>(req);
  ok(res, await service.updateBooking(params.id, body, actorOf(req)));
}

export async function remove(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  await service.deleteBooking(params.id, actorOf(req));
  noContent(res);
}

export async function approve(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof approveBookingSchema }>(req);
  ok(res, await approveBooking(params.id, body, actorOf(req)));
}

export async function reject(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof rejectBookingSchema }>(req);
  ok(res, await service.rejectBooking(params.id, body.reason, actorOf(req)));
}

export async function setStep(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof orderStepSchema }>(req);
  ok(res, await setOrderStep(params.id, body.step, actorOf(req)));
}
