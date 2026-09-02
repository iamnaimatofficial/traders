import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { asyncRoute } from '../../utils/errors.js';
import { createCustomer, createProduct, createSupplier } from './master.service.js';

const text = z.string().trim().min(1).max(150);
const optionalText = z.string().trim().max(500).optional();
const active = z.boolean().default(true);

function listQuery(query: unknown) {
  return z.object({ search: z.string().trim().max(100).default(''), active: z.enum(['true', 'false', 'all']).default('true'), page: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).parse(query);
}

export const customerTypesRouter = Router();
customerTypesRouter.use(requireAuth);
customerTypesRouter.get('/', asyncRoute(async (req, res) => {
  const q = listQuery(req.query); const where = { ...(q.search ? { name: { contains: q.search, mode: 'insensitive' as const } } : {}), ...(q.active === 'all' ? {} : { active: q.active === 'true' }) };
  const [data, total] = await prisma.$transaction([prisma.customerType.findMany({ where, orderBy: { name: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }), prisma.customerType.count({ where })]);
  res.json({ data, meta: { total, page: q.page, pageSize: q.pageSize } });
}));
customerTypesRouter.post('/', requireRole(UserRole.ADMIN), asyncRoute(async (req, res) => res.status(201).json({ data: await prisma.customerType.create({ data: z.object({ name: text, active }).parse(req.body) }) })));
customerTypesRouter.patch('/:id', requireRole(UserRole.ADMIN), asyncRoute(async (req, res) => res.json({ data: await prisma.customerType.update({ where: { id: z.string().uuid().parse(req.params.id) }, data: z.object({ name: text.optional(), active: z.boolean().optional() }).parse(req.body) }) })));

export const categoriesRouter = Router();
categoriesRouter.use(requireAuth);
categoriesRouter.get('/', asyncRoute(async (req, res) => { const q = listQuery(req.query); const where = { ...(q.search ? { name: { contains: q.search, mode: 'insensitive' as const } } : {}), ...(q.active === 'all' ? {} : { active: q.active === 'true' }) }; const [data, total] = await prisma.$transaction([prisma.category.findMany({ where, orderBy: { name: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }), prisma.category.count({ where })]); res.json({ data, meta: { total, page: q.page, pageSize: q.pageSize } }); }));
categoriesRouter.post('/', requireRole(UserRole.ADMIN), asyncRoute(async (req, res) => res.status(201).json({ data: await prisma.category.create({ data: z.object({ name: text, description: optionalText, active }).parse(req.body) }) })));
categoriesRouter.patch('/:id', requireRole(UserRole.ADMIN), asyncRoute(async (req, res) => res.json({ data: await prisma.category.update({ where: { id: z.string().uuid().parse(req.params.id) }, data: z.object({ name: text.optional(), description: optionalText, active: z.boolean().optional() }).parse(req.body) }) })));

const customerSchema = z.object({ name: text, phone: z.string().trim().max(50).optional(), address: optionalText, typeId: z.string().uuid(), openingBalance: z.coerce.number().nonnegative().default(0), creditLimit: z.coerce.number().nonnegative().optional(), notes: optionalText, active });
export const customersRouter = Router();
customersRouter.use(requireAuth);
customersRouter.get('/', asyncRoute(async (req, res) => { const q = listQuery(req.query); const where = { ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' as const } }, { phone: { contains: q.search, mode: 'insensitive' as const } }] } : {}), ...(q.active === 'all' ? {} : { active: q.active === 'true' }) }; const [data, total] = await prisma.$transaction([prisma.customer.findMany({ where, include: { type: true }, orderBy: { name: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }), prisma.customer.count({ where })]); res.json({ data, meta: { total, page: q.page, pageSize: q.pageSize } }); }));
customersRouter.post('/', asyncRoute(async (req, res) => res.status(201).json({ data: await createCustomer(customerSchema.parse(req.body), req.user!.id) })));
customersRouter.patch('/:id', asyncRoute(async (req, res) => res.json({ data: await prisma.customer.update({ where: { id: z.string().uuid().parse(req.params.id) }, data: customerSchema.omit({ openingBalance: true }).partial().parse(req.body), include: { type: true } }) })));
customersRouter.get('/:id/ledger', asyncRoute(async (req, res) => { const id = z.string().uuid().parse(req.params.id); const [entries, aggregate] = await prisma.$transaction([prisma.customerTransaction.findMany({ where: { customerId: id }, orderBy: { createdAt: 'desc' } }), prisma.customerTransaction.aggregate({ where: { customerId: id }, _sum: { amount: true } })]); res.json({ data: { entries, balance: aggregate._sum.amount ?? 0 } }); }));

const productSchema = z.object({ name: text, sku: z.string().trim().min(1).max(80), barcode: z.string().trim().max(80).optional(), categoryId: z.string().uuid(), unit: z.string().trim().min(1).max(20).default('pcs'), purchasePrice: z.coerce.number().nonnegative(), sellingPrice: z.coerce.number().nonnegative(), wholesalePrice: z.coerce.number().nonnegative().optional(), openingStock: z.coerce.number().nonnegative().default(0), minimumStock: z.coerce.number().nonnegative().default(0), description: optionalText, active });
export const productsRouter = Router();
productsRouter.use(requireAuth);
productsRouter.get('/', asyncRoute(async (req, res) => { const q = listQuery(req.query); const where = { ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' as const } }, { sku: { contains: q.search, mode: 'insensitive' as const } }] } : {}), ...(q.active === 'all' ? {} : { active: q.active === 'true' }) }; const [data, total] = await prisma.$transaction([prisma.product.findMany({ where, include: { category: true }, orderBy: { name: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }), prisma.product.count({ where })]); res.json({ data, meta: { total, page: q.page, pageSize: q.pageSize } }); }));
productsRouter.post('/', asyncRoute(async (req, res) => res.status(201).json({ data: await createProduct(productSchema.parse(req.body), req.user!.id) })));
productsRouter.patch('/:id', asyncRoute(async (req, res) => res.json({ data: await prisma.product.update({ where: { id: z.string().uuid().parse(req.params.id) }, data: productSchema.omit({ openingStock: true }).partial().parse(req.body), include: { category: true } }) })));

const supplierSchema = z.object({ companyName: text, contactPerson: z.string().trim().max(150).optional(), phone: z.string().trim().max(50).optional(), address: optionalText, openingBalance: z.coerce.number().nonnegative().default(0), notes: optionalText, active });
export const suppliersRouter = Router();
suppliersRouter.use(requireAuth);
suppliersRouter.get('/', asyncRoute(async (req, res) => { const q = listQuery(req.query); const where = { ...(q.search ? { OR: [{ companyName: { contains: q.search, mode: 'insensitive' as const } }, { contactPerson: { contains: q.search, mode: 'insensitive' as const } }] } : {}), ...(q.active === 'all' ? {} : { active: q.active === 'true' }) }; const [data, total] = await prisma.$transaction([prisma.supplier.findMany({ where, orderBy: { companyName: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }), prisma.supplier.count({ where })]); res.json({ data, meta: { total, page: q.page, pageSize: q.pageSize } }); }));
suppliersRouter.post('/', asyncRoute(async (req, res) => res.status(201).json({ data: await createSupplier(supplierSchema.parse(req.body), req.user!.id) })));
suppliersRouter.patch('/:id', asyncRoute(async (req, res) => res.json({ data: await prisma.supplier.update({ where: { id: z.string().uuid().parse(req.params.id) }, data: supplierSchema.omit({ openingBalance: true }).partial().parse(req.body) }) })));
suppliersRouter.get('/:id/ledger', asyncRoute(async (req, res) => { const id = z.string().uuid().parse(req.params.id); const [entries, aggregate] = await prisma.$transaction([prisma.supplierTransaction.findMany({ where: { supplierId: id }, orderBy: { createdAt: 'desc' } }), prisma.supplierTransaction.aggregate({ where: { supplierId: id }, _sum: { amount: true } })]); res.json({ data: { entries, balance: aggregate._sum.amount ?? 0 } }); }));
