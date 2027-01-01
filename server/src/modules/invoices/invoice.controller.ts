import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { CONTENT_TYPES, created, noContent, ok, paginationMeta, sendDocument } from '../../utils/http.js';
import { unauthenticated } from '../../utils/app-error.js';
import { getSlipWidth } from '../business/business.service.js';
import { buildInvoiceDocument } from '../documents/invoice-document.service.js';
import { renderInvoicePdf } from '../documents/invoice-pdf.js';
import { renderInvoiceSlip } from '../documents/invoice-slip-pdf.js';
import { withReturns } from '../sales-returns/sales-return.service.js';
import * as service from './invoice.service.js';
import type {
  cancelInvoiceSchema,
  createInvoiceSchema,
  invoicePdfQuerySchema,
  invoiceSlipQuerySchema,
  invoiceStatsQuerySchema,
  listInvoicesQuerySchema,
  replaceDraftSchema,
  updateInvoiceSchema,
} from './invoice.schema.js';
import type { idParamSchema } from '../../utils/query.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listInvoicesQuerySchema }>(req);
  const { rows, total } = await service.listInvoices(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function stats(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof invoiceStatsQuerySchema }>(req);
  ok(res, await service.getInvoiceStats(query));
}

export async function detail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await withReturns(await service.getInvoice(params.id)));
}

export async function create(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { body } = validated<{ body: typeof createInvoiceSchema }>(req);
  const result = await service.createInvoice(body, req.user.id);

  // A replayed request returns 200 rather than 201: nothing new was created.
  if (result.replayed) {
    ok(res, result);
    return;
  }
  created(res, result);
}

export async function update(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updateInvoiceSchema }>(req);
  ok(res, await withReturns(await service.updateInvoice(params.id, body)));
}

export async function replaceDraft(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof replaceDraftSchema }>(req);
  ok(res, await service.replaceDraft(params.id, body, req.user.id));
}

export async function postDraft(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.postDraft(params.id, req.user.id));
}

export async function discardDraft(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  await service.discardDraft(params.id, req.user.id);
  noContent(res);
}

export async function cancel(req: Request, res: Response): Promise<void> {
  if (!req.user) throw unauthenticated();
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof cancelInvoiceSchema }>(req);
  ok(res, await service.cancelInvoice(params.id, body.reason ?? null, req.user.id));
}

export async function customerCredit(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getCustomerCreditStatus(params.id));
}

/**
 * The printable invoice.
 *
 * Sent inline rather than as an attachment: the common action is to open it and
 * hit print, and forcing a download adds a step to every sale. The document is
 * built by the document service from this same invoice — the controller neither
 * formats nor totals anything.
 */
export async function pdf(req: Request, res: Response): Promise<void> {
  const { params, query } = validated<{ params: typeof idParamSchema; query: typeof invoicePdfQuerySchema }>(req);
  const document = await buildInvoiceDocument(params.id);
  sendDocument(res, await renderInvoicePdf(document), {
    filename: document.filename,
    contentType: CONTENT_TYPES.pdf,
    // `?download=true` is the "no printer here" path: the browser saves the
    // file so it can be printed later from a machine that has one.
    inline: !query.download,
    // Set by the client for a download that a download-manager extension
    // would otherwise claim before the page sees it.
    base64: query.encoding === 'base64',
  });
}

/** The invoice as a thermal printer's slip, on the roll asked for or the one in Business settings. */
export async function slip(req: Request, res: Response): Promise<void> {
  const { params, query } = validated<{ params: typeof idParamSchema; query: typeof invoiceSlipQuerySchema }>(req);
  const [document, width] = await Promise.all([buildInvoiceDocument(params.id), query.paper ?? getSlipWidth()]);
  const rendered = await renderInvoiceSlip(document, width);
  sendDocument(res, rendered.pdf, {
    filename: rendered.filename,
    contentType: CONTENT_TYPES.pdf,
    inline: !query.download,
    base64: query.encoding === 'base64',
  });
}
