import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { unauthenticated } from '../../utils/app-error.js';
import { CONTENT_TYPES, created, ok, paginationMeta, sendDocument } from '../../utils/http.js';
import { renderRecoveryChallanPdf } from '../documents/recovery-challan-pdf.js';
import * as areas from './recovery-area.service.js';
import * as service from './recovery.service.js';
import type {
  createRecoveryAreaSchema,
  listRecoveryAreasQuerySchema,
  updateRecoveryAreaSchema,
} from './recovery-area.schema.js';
import type { recoveryChallanPdfQuerySchema, recoveryChallanQuerySchema } from './recovery.schema.js';
import type { idParamSchema } from '../../utils/query.js';

// --- Areas ------------------------------------------------------------------

export async function listAreas(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listRecoveryAreasQuerySchema }>(req);
  if (!req.user) throw unauthenticated();
  const { rows, total } = await areas.listRecoveryAreas(query, req.user);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function areaDetail(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  if (!req.user) throw unauthenticated();
  ok(res, await areas.getRecoveryArea(params.id, req.user));
}

export async function createArea(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof createRecoveryAreaSchema }>(req);
  created(res, await areas.createRecoveryArea(body));
}

export async function updateArea(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updateRecoveryAreaSchema }>(req);
  ok(res, await areas.updateRecoveryArea(params.id, body));
}

// --- Challan ----------------------------------------------------------------

/**
 * The challan as data, for the on-screen preview.
 *
 * The logo bytes are dropped: they are for the renderer, and shipping a binary
 * the screen never draws would bloat every request.
 */
export async function challan(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof recoveryChallanQuerySchema }>(req);
  if (!req.user) throw unauthenticated();
  const { business, ...rest } = await service.buildRecoveryChallan(query, req.user);
  const { logo: _logo, ...businessWithoutLogo } = business;
  ok(res, { ...rest, business: businessWithoutLogo });
}

export async function challanPdf(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof recoveryChallanPdfQuerySchema }>(req);
  if (!req.user) throw unauthenticated();
  const document = await service.buildRecoveryChallan(
    { areaIds: query.areaIds, routeDays: query.routeDays, orderBookerId: query.orderBookerId },
    req.user,
  );

  sendDocument(res, await renderRecoveryChallanPdf(document), {
    filename: document.filename,
    contentType: CONTENT_TYPES.pdf,
    // `?download=true` is the "no printer here" path: the browser saves the
    // sheet so it can be printed later from a machine that has one.
    inline: !query.download,
    base64: query.encoding === 'base64',
  });
}

// --- Attention --------------------------------------------------------------

/** The sidebar's count of customers who need a visit or a warning. */
export async function attention(_req: Request, res: Response): Promise<void> {
  ok(res, { count: await service.countRecoveryAttention() });
}
