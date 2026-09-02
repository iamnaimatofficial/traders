import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import { unauthenticated } from '../../utils/app-error.js';
import * as usersService from './users.service.js';
import type { createUserSchema, idParamSchema, listUsersQuerySchema, updateUserSchema } from './users.schema.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listUsersQuerySchema }>(req);
  const { users, total } = await usersService.listUsers(query);
  ok(res, users, paginationMeta(total, query.page, query.pageSize));
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await usersService.getUser(params.id));
}

export async function create(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof createUserSchema }>(req);
  created(res, await usersService.createUser(body));
}

export async function update(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updateUserSchema }>(req);
  ok(res, await usersService.updateUser(params.id, body, req.user.id));
}
