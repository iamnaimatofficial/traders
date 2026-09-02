import { Router } from 'express';
import { PaymentPartyType } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { asyncRoute } from '../../utils/errors.js';
import { recordPayment } from './payment.service.js';

export const paymentsRouter = Router();
paymentsRouter.use(requireAuth);
paymentsRouter.get('/', asyncRoute(async (req, res) => {
  const q = z.object({ partyType: z.nativeEnum(PaymentPartyType).optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional() }).parse(req.query);
  const data = await prisma.payment.findMany({ where: { ...(q.partyType ? { partyType: q.partyType } : {}), ...(q.from || q.to ? { date: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}) }, include: { customer: { select: { name: true } }, supplier: { select: { companyName: true } }, createdBy: { select: { name: true } } }, orderBy: { date: 'desc' }, take: 200 });
  res.json({ data });
}));
const paymentSchema = z.object({ partyType: z.nativeEnum(PaymentPartyType), partyId: z.string().uuid(), amount: z.coerce.number().positive(), date: z.coerce.date().optional(), paymentMethod: z.enum(['Cash', 'Bank', 'Other']), reference: z.string().trim().max(100).optional(), notes: z.string().trim().max(500).optional() });
paymentsRouter.post('/', asyncRoute(async (req, res) => res.status(201).json({ data: await recordPayment(paymentSchema.parse(req.body), req.user!.id) })));
