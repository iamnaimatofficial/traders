import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import { unprocessable } from '../../utils/app-error.js';
import * as service from './product.service.js';
import type {
  createProductSchema,
  listProductsQuerySchema,
  productStatsQuerySchema,
  updateProductSchema,
} from './product.schema.js';
import type { idParamSchema } from '../../utils/query.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listProductsQuerySchema }>(req);
  const { rows, total } = await service.listProducts(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function stats(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof productStatsQuerySchema }>(req);
  ok(res, await service.getProductStats(query));
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getProduct(params.id));
}

export async function create(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof createProductSchema }>(req);
  created(res, await service.createProduct(body));
}

export async function update(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updateProductSchema }>(req);
  ok(res, await service.updateProduct(params.id, body));
}

export async function uploadImage(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  if (!req.file) {
    throw unprocessable('Choose an image to upload.', { fieldErrors: { image: ['Choose an image file.'] } });
  }
  ok(res, await service.updateProductImage(params.id, req.file));
}

export async function removeImage(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.removeProductImage(params.id));
}
