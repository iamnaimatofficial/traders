import type { UserRole } from '@prisma/client';

declare global {
  namespace Express {
    /** Set by the `authenticate` middleware; present on every protected route. */
    interface Request {
      user?: {
        id: string;
        name: string;
        email: string;
        role: UserRole;
      };
    }
  }
}

export {};
