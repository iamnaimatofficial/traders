import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { CONTENT_TYPES, created, ok, paginationMeta, sendDocument } from '../../utils/http.js';
import { buildStatement } from '../documents/ledger-document.service.js';
import { renderStatementExcel } from '../documents/ledger-excel.js';
import { renderStatementPdf } from '../documents/ledger-pdf.js';
import { unauthenticated } from '../../utils/app-error.js';
import * as service from './credit.service.js';
import type { Party } from './credit.service.js';
import type {
  createAdjustmentSchema,
  ledgerExportQuerySchema,
  listLedgerQuerySchema,
  listOutstandingQuerySchema,
} from './credit.schema.js';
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

    /**
     * The account statement, as a PDF to print or a spreadsheet to keep.
     *
     * Built by the server from the ledger, never from figures the browser sends:
     * a statement carries the shop's name, and nobody should be able to post their
     * own numbers onto it.
     */
    async exportStatement(req: Request, res: Response): Promise<void> {
      const { params, query } = validated<{ params: typeof idParamSchema; query: typeof ledgerExportQuerySchema }>(req);
      const statement = await buildStatement(party, params.id, query);

      if (query.format === 'pdf') {
        sendDocument(res, await renderStatementPdf(statement), {
          filename: `${statement.filename}.pdf`,
          contentType: CONTENT_TYPES.pdf,
          inline: query.inline,
          base64: query.encoding === 'base64',
        });
        return;
      }
      sendDocument(res, await renderStatementExcel(statement), {
        filename: `${statement.filename}.xlsx`,
        contentType: CONTENT_TYPES.xlsx,
        base64: query.encoding === 'base64',
      });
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
