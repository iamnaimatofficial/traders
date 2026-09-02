import { describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { AppError } from '../../src/utils/app-error.js';
import { issueSessionToken, sessionTtlMs, verifySessionToken } from '../../src/modules/auth/session.js';
import { env } from '../../src/config/env.js';

describe('session tokens', () => {
  const payload = { sub: '11111111-1111-4111-8111-111111111111', role: UserRole.ADMIN, tokenVersion: 3 };

  it('round-trips subject, role and token version', () => {
    const verified = verifySessionToken(issueSessionToken(payload));
    expect(verified).toEqual(payload);
  });

  it('rejects a token signed with a different secret', () => {
    const foreign = jwt.sign({ role: UserRole.ADMIN, tokenVersion: 0 }, 'a-different-secret-of-sufficient-length', {
      subject: payload.sub,
      issuer: 'naimat-traders',
    });
    expect(() => verifySessionToken(foreign)).toThrowError(AppError);
  });

  it('rejects a token issued by a different issuer', () => {
    const foreign = jwt.sign({ role: UserRole.ADMIN, tokenVersion: 0 }, env.JWT_SECRET, {
      subject: payload.sub,
      issuer: 'someone-else',
    });
    expect(() => verifySessionToken(foreign)).toThrowError(AppError);
  });

  it('rejects an expired token', () => {
    const expired = jwt.sign({ role: UserRole.STAFF, tokenVersion: 0 }, env.JWT_SECRET, {
      subject: payload.sub,
      issuer: 'naimat-traders',
      expiresIn: '-1s',
    });
    expect(() => verifySessionToken(expired)).toThrowError(AppError);
  });

  it('rejects a well-signed token whose payload is the wrong shape', () => {
    // A token missing tokenVersion would otherwise sail past verification and
    // then compare `undefined` against the stored version.
    const malformed = jwt.sign({ role: UserRole.ADMIN }, env.JWT_SECRET, {
      subject: payload.sub,
      issuer: 'naimat-traders',
    });
    expect(() => verifySessionToken(malformed)).toThrowError(/session/i);
  });

  it('surfaces token failures as 401s, not 500s', () => {
    try {
      verifySessionToken('not-a-jwt');
      expect.unreachable('verification should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).status).toBe(401);
      expect((error as AppError).code).toBe('INVALID_SESSION');
    }
  });
});

describe('sessionTtlMs', () => {
  it.each([
    ['500ms', 500],
    ['45s', 45_000],
    ['30m', 1_800_000],
    ['8h', 28_800_000],
    ['7d', 604_800_000],
  ])('converts %s', (input, expected) => {
    expect(sessionTtlMs(input)).toBe(expected);
  });

  it('rejects an unsupported duration rather than silently returning zero', () => {
    expect(() => sessionTtlMs('8 hours')).toThrowError(/Unsupported session TTL/);
  });
});
