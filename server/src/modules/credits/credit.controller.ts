import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import { unauthenticated } from '../../utils/app-error.js';
import * as service from './credit.service.js';
import type { Party } from './credit.service.js';
import type { createAdjustmentSchema, listLedgerQuerySchema, listOutstandingQuerySchema } from './credit.schema.js';
import type { idParamSchema } from '../../utils/query.js';

/** Builds the four handlers a party kind needs, so both sides stay identical. */
function handlersFor(party: Party) {
  return {
    async listOutstanding(req: Request, res: Response): Promise<void> {
      const { query } = validated<{ query: typeof listOutstandingQuerySchema }>(req);
      const { rows, total, summary } = await service.listOutstanding(party, query);
      res.status(200).json({
        data: rows,
        meta: { ...paginationMeta(total, query.page, query.pageSize), summary },
      });
    },

    async ledger(req: Request, res: Response): Promise<void> {
      const { params, query } = validated<{ params: typeof idParamSchema; query: typeof listLedgerQuerySchema }>(req);
      const result = await service.getLedger(party, params.id, query);
      ok(res, result, paginationMeta(result.entryCount, query.page, query.pageSize));
    },

    async adjust(req: Request, res: Response): Promise<void> {
      if (!req.user) throw unauthenticated();
      const { params, body } = validated<{ params: typeof idParamSchema; body: typeof createAdjustmentSchema }>(req);
      created(res, await service.createAdjustment(party, params.id, body, req.user.id));
    },
  };
}

export const customers = handlersFor('customer');
export const suppliers = handlersFor('supplier');
