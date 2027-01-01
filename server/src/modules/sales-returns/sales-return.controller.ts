import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { unauthenticated } from '../../utils/app-error.js';
import { CONTENT_TYPES, created, ok, paginationMeta, sendDocument } from '../../utils/http.js';
import type { idParamSchema } from '../../utils/query.js';
import { getSlipWidth } from '../business/business.service.js';
import { buildReturnDocument, renderReturnPdf, renderReturnSlip } from '../documents/return-note.js';
import type { invoicePdfQuerySchema, invoiceSlipQuerySchema } from '../invoices/invoice.schema.js';
import { omit, seesCosts } from '../roles/costs.js';
import * as service from './sales-return.service.js';
import type {
  cancelSalesReturnSchema,
  createSalesReturnSchema,
  listSalesReturnsQuerySchema,
  returnableBillsQuerySchema,
  salesReturnStatsQuerySchema,
} from './sales-return.schema.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listSalesReturnsQuerySchema }>(req);
  const { rows, total } = await service.listSalesReturns(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function stats(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof salesReturnStatsQuerySchema }>(req);
  const figures = await service.getSalesReturnStats(query);
  ok(res, seesCosts(req) ? figures : omit(figures, 'lostAtCost'));
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getSalesReturn(params.id));
}

export async function create(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { body } = validated<{ body: typeof createSalesReturnSchema }>(req);
  const { salesReturn, replayed } = await service.createSalesReturn(body, req.user.id);
  // A save sent twice made nothing new the second time.
  if (replayed) ok(res, salesReturn);
  else created(res, salesReturn);
}

export async function cancel(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof cancelSalesReturnSchema }>(req);
  ok(res, await service.cancelSalesReturn(params.id, body.reason, req.user.id));
}

export async function bought(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  const purchases = await service.getCustomerPurchases(params.id);
  ok(res, seesCosts(req) ? purchases : { ...purchases, products: purchases.products.map((row) => omit(row, 'cost')) });
}

export async function bills(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof returnableBillsQuerySchema }>(req);
  ok(res, await service.listReturnableBills(query));
}

export async function bill(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  const found = await service.getReturnableBill(params.id);
  ok(res, seesCosts(req) ? found : { ...found, items: found.items.map((item) => omit(item, 'cost')) });
}

/** The return note on A4. */
export async function pdf(req: Request, res: Response): Promise<void> {
  const { params, query } = validated<{ params: typeof idParamSchema; query: typeof invoicePdfQuerySchema }>(req);
  const document = await buildReturnDocument(params.id);
  sendDocument(res, await renderReturnPdf(document), {
    filename: document.filename,
    contentType: CONTENT_TYPES.pdf,
    inline: !query.download,
    base64: query.encoding === 'base64',
  });
}

/** The return note as a slip, on the roll asked for or the one in Business settings. */
export async function slip(req: Request, res: Response): Promise<void> {
  const { params, query } = validated<{ params: typeof idParamSchema; query: typeof invoiceSlipQuerySchema }>(req);
  const [document, width] = await Promise.all([buildReturnDocument(params.id), query.paper ?? getSlipWidth()]);
  const rendered = await renderReturnSlip(document, width);
  sendDocument(res, rendered.pdf, {
    filename: rendered.filename,
    contentType: CONTENT_TYPES.pdf,
    inline: !query.download,
    base64: query.encoding === 'base64',
  });
}
