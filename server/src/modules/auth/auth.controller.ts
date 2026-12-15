import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, noContent, ok } from '../../utils/http.js';
import { unauthenticated } from '../../utils/app-error.js';
import { clearSessionCookie, sessionTtlMs, setSessionCookie } from './session.js';
import * as authService from './auth.service.js';
import type { changePasswordSchema, loginSchema, setupSchema } from './auth.schema.js';

/**
 * Auth controllers.
 *
 * Thin by design: read validated input, call a service, translate the result
 * into cookies and a response. No business rules live here.
 */

export async function getSetupStatus(_req: Request, res: Response): Promise<void> {
  ok(res, { setupRequired: await authService.isSetupRequired() });
}

export async function setup(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof setupSchema }>(req);
  const user = await authService.setupFirstAdministrator(body);
  created(res, user);
}

export async function login(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof loginSchema }>(req);
  const result = await authService.login(body);
  setSessionCookie(res, result.token, sessionTtlMs(result.ttl));
  ok(res, result.user);
}

export async function logout(_req: Request, res: Response): Promise<void> {
  clearSessionCookie(res);
  noContent(res);
}

export async function me(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  ok(res, await authService.getAuthenticatedUser(req.user.id));
}

export async function changePassword(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { body } = validated<{ body: typeof changePasswordSchema }>(req);
  const session = await authService.changeOwnPassword(req.user.id, body);
  // Every prior session is now invalid; refresh the caller's own cookie so the
  // password change does not sign them out of the tab they are working in.
  setSessionCookie(res, session.token, sessionTtlMs(session.ttl));
  noContent(res);
}
