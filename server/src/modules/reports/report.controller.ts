import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { CONTENT_TYPES, ok, sendDocument } from '../../utils/http.js';
import { loadBusiness } from '../documents/invoice-document.service.js';
import { renderReportExcel } from '../documents/report-excel.js';
import { renderReportPdf } from '../documents/report-pdf.js';
import { safeSlug } from '../documents/format.js';
import * as service from './report.service.js';
import type { reportExportQuerySchema, reportKeyParamSchema, reportQuerySchema } from './report.schema.js';

type ReportRequest = { params: typeof reportKeyParamSchema; query: typeof reportQuerySchema };
type ExportRequest = { params: typeof reportKeyParamSchema; query: typeof reportExportQuerySchema };

export async function catalogue(_req: Request, res: Response): Promise<void> {
  ok(res, service.listReports());
}

export async function run(req: Request, res: Response): Promise<void> {
  const { params, query } = validated<ReportRequest>(req);
  ok(res, await service.runReport(params.report, query));
}

/**
 * Export.
 *
 * Deliberately runs the same `runReport` the screen ran rather than accepting
 * rows from the client. A client-supplied payload would let an export drift from
 * the data — and would let anyone post arbitrary figures onto a company-branded
 * document.
 */
export async function exportReport(req: Request, res: Response): Promise<void> {
  const { params, query } = validated<ExportRequest>(req);
  // The same letterhead the invoice and the statement carry: the shop's name, logo and contact.
  const [result, shop] = await Promise.all([service.runReport(params.report, query), loadBusiness()]);

  const stamp = result.generatedAt.toISOString().slice(0, 10);
  const base = `${safeSlug(result.key)}-${stamp}`;

  if (query.format === 'pdf') {
    sendDocument(res, await renderReportPdf(result, shop), {
      filename: `${base}.pdf`,
      contentType: CONTENT_TYPES.pdf,
      inline: query.inline,
      base64: query.encoding === 'base64',
    });
    return;
  }

  // A spreadsheet has nothing to preview, so it is always saved.
  sendDocument(res, await renderReportExcel(result, shop), {
    filename: `${base}.xlsx`,
    contentType: CONTENT_TYPES.xlsx,
    base64: query.encoding === 'base64',
  });
}
