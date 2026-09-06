import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import * as service from './role.service.js';
import type { createRoleSchema, listRolesQuerySchema, updateRoleSchema } from './role.schema.js';
import type { idParamSchema } from '../../utils/query.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listRolesQuerySchema }>(req);
  const { rows, total } = await service.listRoles(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

/** The permission catalogue, so the role editor renders what the server enforces. */
export async function permissions(_req: Request, res: Response): Promise<void> {
  ok(res, service.listPermissionCatalogue());
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getRole(params.id));
}

export async function create(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof createRoleSchema }>(req);
  created(res, await service.createRole(body));
}

export async function update(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updateRoleSchema }>(req);
  ok(res, await service.updateRole(params.id, body));
}
