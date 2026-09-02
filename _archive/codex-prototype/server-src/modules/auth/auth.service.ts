import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/errors.js';

export async function login(email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (!user || !user.active || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AppError(401, 'Email or password is incorrect.', 'INVALID_CREDENTIALS');
  }
  const token = jwt.sign({ role: user.role, email: user.email }, env.JWT_SECRET, { subject: user.id, expiresIn: '8h' });
  return { token, user: { id: user.id, name: user.name, email: user.email, role: user.role } };
}

export async function bootstrapAdmin(input: { name: string; email: string; password: string }) {
  if (await prisma.user.count()) throw new AppError(409, 'The initial administrator has already been created.', 'SETUP_COMPLETE');
  const passwordHash = await bcrypt.hash(input.password, 12);
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({ data: { name: input.name, email: input.email.toLowerCase(), passwordHash, role: UserRole.ADMIN } });
    await tx.customerType.createMany({ data: [{ name: 'Regular' }, { name: 'Wholesale' }], skipDuplicates: true });
    await tx.business.create({ data: { name: 'Naimat Traders' } });
    return { id: user.id, name: user.name, email: user.email, role: user.role };
  });
}

export async function getCurrentUser(id: string) {
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true, email: true, role: true, active: true } });
  if (!user?.active) throw new AppError(401, 'Your account is not active.', 'ACCOUNT_INACTIVE');
  return user;
}
