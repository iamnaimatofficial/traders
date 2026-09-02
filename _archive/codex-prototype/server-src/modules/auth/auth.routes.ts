import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { requireAuth } from '../../middleware/auth.js';
import { asyncRoute } from '../../utils/errors.js';
import { bootstrapAdmin, getCurrentUser, login } from './auth.service.js';

export const authRouter = Router();
const credentials = z.object({ email: z.string().email(), password: z.string().min(8) });

authRouter.post('/setup', asyncRoute(async (req, res) => {
  const input = credentials.extend({ name: z.string().trim().min(2).max(100) }).parse(req.body);
  res.status(201).json({ data: await bootstrapAdmin(input) });
}));

authRouter.post('/login', asyncRoute(async (req, res) => {
  const input = credentials.parse(req.body);
  const result = await login(input.email, input.password);
  res.cookie('naimat_session', result.token, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    maxAge: 8 * 60 * 60 * 1000,
    path: '/',
  });
  res.json({ data: result.user });
}));

authRouter.post('/logout', (_req, res) => {
  res.clearCookie('naimat_session', { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'lax', path: '/' });
  res.status(204).end();
});

authRouter.get('/me', requireAuth, asyncRoute(async (req, res) => {
  res.json({ data: await getCurrentUser(req.user!.id) });
}));
