import { Router } from 'express';
import { Prisma, StockDirection, StockMovementType } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { asyncRoute } from '../../utils/errors.js';
import { postStockTransaction } from './stock.service.js';

export const stockRouter = Router();
stockRouter.use(requireAuth);

stockRouter.get('/', asyncRoute(async (req, res) => {
  const search = z.string().trim().max(100).catch('').parse(req.query.search);
  const products = await prisma.product.findMany({
    where: { active: true, ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { sku: { contains: search, mode: 'insensitive' } }] } : {}) },
    select: { id: true, name: true, sku: true, unit: true, currentStock: true, minimumStock: true, category: { select: { name: true } } },
    orderBy: { name: 'asc' },
  });
  res.json({ data: products.map((product) => ({ ...product, status: product.currentStock.lte(0) ? 'OUT_OF_STOCK' : product.currentStock.lte(product.minimumStock) ? 'LOW_STOCK' : 'IN_STOCK' })) });
}));

stockRouter.get('/history/:productId', asyncRoute(async (req, res) => {
  const productId = z.string().uuid().parse(req.params.productId);
  const entries = await prisma.stockTransaction.findMany({ where: { productId }, include: { createdBy: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
  res.json({ data: entries });
}));

const movementSchema = z.object({
  productId: z.string().uuid(), quantity: z.coerce.number().positive(), direction: z.nativeEnum(StockDirection).default(StockDirection.IN),
  movementType: z.enum([StockMovementType.OPENING, StockMovementType.ENTRY, StockMovementType.RETURN, StockMovementType.ADJUSTMENT]), notes: z.string().max(500).optional(),
});

stockRouter.post('/movements', asyncRoute(async (req, res) => {
  const input = movementSchema.parse(req.body);
  const entry = await prisma.$transaction((tx) => postStockTransaction(tx, { ...input, createdById: req.user!.id }), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  res.status(201).json({ data: entry });
}));
