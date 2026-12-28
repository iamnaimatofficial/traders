import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { CONTENT_TYPES, created, ok, paginationMeta, sendDocument } from '../../utils/http.js';
import { unprocessable } from '../../utils/app-error.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { omit, seesCosts } from '../roles/costs.js';
import * as service from './product.service.js';
import { importProducts } from './product-import.service.js';
import { buildImportTemplate, getImportSpec } from './product-import.template.js';
import type {
  createProductSchema,
  importProductsBodySchema,
  importTemplateQuerySchema,
  listProductsQuerySchema,
  productStatsQuerySchema,
  setProductsOnlineSchema,
  updateProductSchema,
} from './product.schema.js';
import type { idParamSchema } from '../../utils/query.js';

/** A product as this person may be shown it: without what it cost, unless they may see that. */
function shown(req: Request, product: service.ProductView) {
  return seesCosts(req) ? product : omit(product, 'purchasePrice');
}

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listProductsQuerySchema }>(req);
  const { rows, total } = await service.listProducts(query);
  ok(res, rows.map((row) => shown(req, row)), paginationMeta(total, query.page, query.pageSize));
}

export async function stats(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof productStatsQuerySchema }>(req);
  const totals = await service.getProductStats(query);
  ok(res, seesCosts(req) ? totals : omit(totals, 'stockValue'));
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, shown(req, await service.getProduct(params.id)));
}

export async function create(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof createProductSchema }>(req);
  created(res, shown(req, await service.createProduct(body)));
}

export async function update(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updateProductSchema }>(req);
  ok(res, shown(req, await service.updateProduct(params.id, body)));
}

export async function setOnline(req: Request, res: Response): Promise<void> {
  ok(res, await service.setProductsOnline(validated<{ body: typeof setProductsOnlineSchema }>(req).body));
}

export async function importSpec(_req: Request, res: Response): Promise<void> {
  ok(res, await getImportSpec());
}

export async function importTemplate(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof importTemplateQuerySchema }>(req);
  sendDocument(res, await buildImportTemplate(query.format), {
    filename: query.format === 'csv' ? 'products-import-template.csv' : 'products-import-template.xlsx',
    contentType: query.format === 'csv' ? CONTENT_TYPES.csv : CONTENT_TYPES.xlsx,
    base64: query.encoding === 'base64',
  });
}

/**
 * Checks a product file, and imports it unless `dryRun` is set.
 *
 * Problems with the *file* (unreadable, no headings, too many rows) are errors.
 * Problems with its *rows* are an ordinary answer — `imported: false` and a list —
 * because the person's next step is to read the list, not to retry.
 */
export async function importFile(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof importProductsBodySchema }>(req);
  if (!req.file) {
    throw unprocessable('Choose a file to import.', { fieldErrors: { file: ['Choose an Excel (.xlsx) or CSV file.'] } });
  }
  const report = await importProducts(req.file, body, {
    id: req.user!.id,
    canRecordStock: req.user!.permissions.includes(PERMISSIONS.STOCK_RECORD),
  });
  ok(res, report);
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
