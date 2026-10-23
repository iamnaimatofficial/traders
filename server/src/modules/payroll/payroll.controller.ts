import type { Request, Response } from 'express';
import { validated } from '../../middleware/validate.js';
import { unauthenticated } from '../../utils/app-error.js';
import { CONTENT_TYPES, created, noContent, ok, paginationMeta, sendDocument } from '../../utils/http.js';
import type { idParamSchema } from '../../utils/query.js';
import { buildPayslipDocument } from '../documents/payslip-document.service.js';
import { renderPayslipPdf } from '../documents/payslip-pdf.js';
import * as service from './payroll.service.js';
import type {
  cancelPayslipSchema,
  createPayslipSchema,
  deductionSchema,
  draftQuerySchema,
  listPayslipsQuerySchema,
  monthQuerySchema,
  payPayslipSchema,
  payslipPdfQuerySchema,
  salarySchema,
  updateDeductionSchema,
  updatePayslipSchema,
} from './payroll.schema.js';

function actorOf(req: Request): { id: string; name: string } {
  if (!req.user) throw unauthenticated();
  return { id: req.user.id, name: req.user.name };
}

export async function overview(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof monthQuerySchema }>(req);
  ok(res, await service.getOverview(query.month ?? (await service.currentMonth())));
}

export async function listDeductions(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.listDeductions(params.id));
}

export async function createDeduction(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof deductionSchema }>(req);
  created(res, await service.createDeduction(params.id, body));
}

export async function updateDeduction(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updateDeductionSchema }>(req);
  ok(res, await service.updateDeduction(params.id, body));
}

export async function deleteDeduction(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  await service.deleteDeduction(params.id);
  noContent(res);
}

export async function setSalary(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof salarySchema }>(req);
  ok(res, await service.setSalary(params.id, body.salary));
}

export async function draft(req: Request, res: Response): Promise<void> {
  const { params, query } = validated<{ params: typeof idParamSchema; query: typeof draftQuerySchema }>(req);
  ok(res, await service.getDraft(params.id, query.month));
}

export async function listPayslips(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listPayslipsQuerySchema }>(req);
  const { rows, total } = await service.listPayslips(query);
  ok(res, rows, paginationMeta(total, query.page, query.pageSize));
}

export async function getPayslip(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.getPayslip(params.id));
}

export async function createPayslip(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof createPayslipSchema }>(req);
  created(res, await service.createPayslip(body, actorOf(req)));
}

export async function updatePayslip(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof updatePayslipSchema }>(req);
  ok(res, await service.updatePayslip(params.id, body));
}

export async function pay(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof payPayslipSchema }>(req);
  ok(res, await service.markPaid(params.id, body, actorOf(req)));
}

export async function unpay(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await service.markUnpaid(params.id, actorOf(req)));
}

export async function cancel(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof cancelPayslipSchema }>(req);
  ok(res, await service.cancelPayslip(params.id, body.reason));
}

/** The printable payslip. Built from the stored payslip, never from figures the browser sends. */
export async function pdf(req: Request, res: Response): Promise<void> {
  const { params, query } = validated<{ params: typeof idParamSchema; query: typeof payslipPdfQuerySchema }>(req);
  const document = await buildPayslipDocument(params.id);
  sendDocument(res, await renderPayslipPdf(document), {
    filename: document.filename,
    contentType: CONTENT_TYPES.pdf,
    inline: !query.download,
    base64: query.encoding === 'base64',
  });
}
