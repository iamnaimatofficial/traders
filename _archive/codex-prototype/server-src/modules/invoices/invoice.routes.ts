import { Router } from 'express';
import { InvoiceStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { asyncRoute } from '../../utils/errors.js';
import { cancelInvoice, createInvoice } from './invoice.service.js';
import { renderInvoicePdf } from './invoice-document.service.js';

export const invoicesRouter = Router();
invoicesRouter.use(requireAuth);

invoicesRouter.get('/', asyncRoute(async (req, res) => {
  const q = z.object({ search: z.string().trim().max(100).default(''), status: z.nativeEnum(InvoiceStatus).optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional(), page: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query);
  const where = { ...(q.status ? { status: q.status } : {}), ...(q.from || q.to ? { date: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}), ...(q.search ? { OR: [{ invoiceNumber: { contains: q.search, mode: 'insensitive' as const } }, { customer: { name: { contains: q.search, mode: 'insensitive' as const } } }] } : {}) };
  const [data, total] = await prisma.$transaction([prisma.invoice.findMany({ where, include: { customer: { select: { id: true, name: true } }, items: true }, orderBy: { date: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }), prisma.invoice.count({ where })]);
  res.json({ data, meta: { total, page: q.page, pageSize: q.pageSize } });
}));

invoicesRouter.get('/:id', asyncRoute(async (req, res) => res.json({ data: await prisma.invoice.findUniqueOrThrow({ where: { id: z.string().uuid().parse(req.params.id) }, include: { customer: true, items: true, createdBy: { select: { name: true } } } }) })));

const invoiceSchema = z.object({ customerId: z.string().uuid(), date: z.coerce.date().optional(), items: z.array(z.object({ productId: z.string().uuid(), quantity: z.coerce.number().positive(), unitPrice: z.coerce.number().nonnegative() })).min(1).max(100), discount: z.coerce.number().nonnegative().default(0), paidAmount: z.coerce.number().nonnegative().default(0), notes: z.string().trim().max(500).optional() });
invoicesRouter.post('/', asyncRoute(async (req, res) => res.status(201).json({ data: await createInvoice(invoiceSchema.parse(req.body), req.user!.id) })));
invoicesRouter.post('/:id/cancel', asyncRoute(async (req, res) => res.json({ data: await cancelInvoice(z.string().uuid().parse(req.params.id), req.user!.id) })));

invoicesRouter.get('/:id/pdf', asyncRoute(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const [invoice, business] = await Promise.all([
    prisma.invoice.findUnique({ where: { id }, include: { customer: true, items: true } }),
    prisma.business.findFirst(),
  ]);
  if (!invoice || !business) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Invoice or business settings were not found.' } }); return; }
  const pdf = await renderInvoicePdf(invoice, business);
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.pdf"`); res.send(pdf);
}));
