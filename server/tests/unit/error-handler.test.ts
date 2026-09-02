import express from 'express';
import request from 'supertest';
import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';
import { AppError, forbidden, notFound, unprocessable } from '../../src/utils/app-error.js';

/** Mounts a single route that throws, so the middleware can be tested alone. */
function appThrowing(error: unknown) {
  const app = express();
  app.get('/boom', () => {
    throw error;
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('error handler', () => {
  it('renders AppError with its own status and code', async () => {
    const response = await request(appThrowing(forbidden())).get('/boom').expect(403);
    expect(response.body.error).toMatchObject({ code: 'FORBIDDEN' });
    expect(response.body.error.message).toMatch(/permission/i);
  });

  it('renders a 404 for an unmatched route', async () => {
    const response = await request(appThrowing(notFound())).get('/nothing-here').expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('turns a ZodError into a 422 with per-field messages', async () => {
    const schema = z.object({ email: z.string().email('Enter a valid email address.') });
    const error = schema.safeParse({ email: 'nope' });
    expect(error.success).toBe(false);

    const response = await request(appThrowing(error.success ? null : error.error))
      .get('/boom')
      .expect(422);

    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details.fieldErrors.email).toEqual(['Enter a valid email address.']);
  });

  it('translates a unique-constraint violation into a 409 without naming the column', async () => {
    const prismaError = new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the fields: (`email`)', {
      code: 'P2002',
      clientVersion: '6.19.0',
    });

    const response = await request(appThrowing(prismaError)).get('/boom').expect(409);
    expect(response.body.error.code).toBe('DUPLICATE_RECORD');
    expect(JSON.stringify(response.body)).not.toContain('email');
  });

  it('translates a missing-record error into a 404', async () => {
    const prismaError = new Prisma.PrismaClientKnownRequestError('Record to update not found', {
      code: 'P2025',
      clientVersion: '6.19.0',
    });
    await request(appThrowing(prismaError)).get('/boom').expect(404);
  });

  it('hides internal details behind a generic 500', async () => {
    const response = await request(appThrowing(new Error('connect ECONNREFUSED 127.0.0.1:5432')))
      .get('/boom')
      .expect(500);

    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(response.body.error.message).toBe('Something went wrong. Please try again.');
    expect(response.body.error).not.toHaveProperty('stack');
  });

  it('passes through validation details supplied by a service', async () => {
    const error = unprocessable('Your current password is incorrect.', {
      fieldErrors: { currentPassword: ['Your current password is incorrect.'] },
    });
    const response = await request(appThrowing(error)).get('/boom').expect(422);
    expect(response.body.error.details.fieldErrors.currentPassword).toHaveLength(1);
  });

  it('marks AppError instances as expected so they are not logged as crashes', () => {
    expect(new AppError(409, 'CONFLICT', 'x').expected).toBe(true);
  });
});
