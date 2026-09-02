import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { UserRole } from '@prisma/client';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';

type SessionPayload = { sub: string; role: UserRole; email: string };

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.naimat_session as string | undefined;
  if (!token) return next(new AppError(401, 'Please sign in to continue.', 'UNAUTHENTICATED'));
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as SessionPayload;
    req.user = { id: payload.sub, role: payload.role, email: payload.email };
    next();
  } catch {
    next(new AppError(401, 'Your session is invalid or has expired.', 'INVALID_SESSION'));
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) return next(new AppError(403, 'You do not have permission for this action.', 'FORBIDDEN'));
    next();
  };
}
