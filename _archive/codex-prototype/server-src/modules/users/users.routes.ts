import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { asyncRoute, AppError } from '../../utils/errors.js';

export const usersRouter = Router();
usersRouter.use(requireAuth, requireRole(UserRole.ADMIN));

usersRouter.get('/', asyncRoute(async (_req, res) => {
  const users = await prisma.user.findMany({ select: { id: true, name: true, email: true, role: true, active: true, createdAt: true }, orderBy: { name: 'asc' } });
  res.json({ data: users });
}));

const userSchema = z.object({ name: z.string().trim().min(2).max(100), email: z.string().email(), password: z.string().min(8).optional(), role: z.nativeEnum(UserRole), active: z.boolean().default(true) });

usersRouter.post('/', asyncRoute(async (req, res) => {
  const input = userSchema.extend({ password: z.string().min(8) }).parse(req.body);
  const { password, ...data } = input;
  const user = await prisma.user.create({ data: { ...data, email: data.email.toLowerCase(), passwordHash: await bcrypt.hash(password, 12) }, select: { id: true, name: true, email: true, role: true, active: true } });
  res.status(201).json({ data: user });
}));

usersRouter.patch('/:id', asyncRoute(async (req, res) => {
  const input = userSchema.partial().parse(req.body);
  if (req.user!.id === req.params.id && input.active === false) throw new AppError(422, 'You cannot deactivate your own account.');
  const { password, ...data } = input;
  const user = await prisma.user.update({ where: { id: z.string().uuid().parse(req.params.id) }, data: { ...data, email: data.email?.toLowerCase(), ...(password ? { passwordHash: await bcrypt.hash(password, 12) } : {}) }, select: { id: true, name: true, email: true, role: true, active: true } });
  res.json({ data: user });
}));
