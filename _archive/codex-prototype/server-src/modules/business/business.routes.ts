import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { asyncRoute } from '../../utils/errors.js';
import multer from 'multer';
import { saveBusinessLogo } from '../storage/storage.service.js';

export const businessRouter = Router();
businessRouter.use(requireAuth);

businessRouter.get('/', asyncRoute(async (_req, res) => {
  const business = await prisma.business.findFirst();
  res.json({ data: business });
}));

const settingsSchema = z.object({
  name: z.string().trim().min(2).max(150), logoPath: z.string().nullable().optional(), address: z.string().max(500).nullable().optional(),
  phone: z.string().max(50).nullable().optional(), invoicePrefix: z.string().trim().min(1).max(12), currency: z.string().trim().min(2).max(8),
  defaultCustomerTypeId: z.string().uuid().nullable().optional(), defaultPaymentMethod: z.string().trim().min(2).max(30), lowStockThreshold: z.coerce.number().nonnegative(),
});

businessRouter.put('/', requireRole(UserRole.ADMIN), asyncRoute(async (req, res) => {
  const input = settingsSchema.parse(req.body);
  const current = await prisma.business.findFirst();
  const business = current ? await prisma.business.update({ where: { id: current.id }, data: input }) : await prisma.business.create({ data: input });
  res.json({ data: business });
}));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });
businessRouter.post('/logo', requireRole(UserRole.ADMIN), upload.single('logo'), asyncRoute(async (req, res) => {
  if (!req.file) { res.status(422).json({ error: { code: 'FILE_REQUIRED', message: 'Choose a logo image.' } }); return; }
  const logoPath = await saveBusinessLogo(req.file);
  const business = await prisma.business.findFirst();
  if (!business) { res.status(409).json({ error: { code: 'BUSINESS_NOT_CONFIGURED', message: 'Save business settings before uploading a logo.' } }); return; }
  await prisma.business.update({ where: { id: business.id }, data: { logoPath } });
  res.status(201).json({ data: { logoPath } });
}));
