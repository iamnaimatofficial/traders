import { Prisma } from '@prisma/client';

/** Whether the database refused a row because one with the same key is already there. */
export const isDuplicate = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
