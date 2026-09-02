import { Router } from 'express';
import ExcelJS from 'exceljs';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { asyncRoute, AppError } from '../../utils/errors.js';
import { outstandingReport, profitReport, salesReport, stockReport } from './report.service.js';

export const reportsRouter = Router();
reportsRouter.use(requireAuth, requireRole(UserRole.ADMIN));
const range = (value: unknown) => z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() }).parse(value);

reportsRouter.get('/sales', asyncRoute(async (req, res) => res.json({ data: await salesReport(range(req.query)) })));
reportsRouter.get('/stock', asyncRoute(async (_req, res) => res.json({ data: await stockReport() })));
reportsRouter.get('/customer-outstanding', asyncRoute(async (_req, res) => res.json({ data: await outstandingReport('customer') })));
reportsRouter.get('/supplier-outstanding', asyncRoute(async (_req, res) => res.json({ data: await outstandingReport('supplier') })));
reportsRouter.get('/profit', asyncRoute(async (req, res) => res.json({ data: await profitReport(range(req.query)) })));

reportsRouter.get('/export/:report.xlsx', asyncRoute(async (req, res) => {
  const report = z.enum(['sales', 'stock', 'customer-outstanding', 'supplier-outstanding', 'profit']).parse(req.params.report);
  const data = report === 'sales' ? await salesReport(range(req.query)) : report === 'stock' ? await stockReport() : report === 'customer-outstanding' ? await outstandingReport('customer') : report === 'supplier-outstanding' ? await outstandingReport('supplier') : await profitReport(range(req.query));
  const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet('Report');
  const rows = data.rows as Array<Record<string, unknown>>;
  if (rows.length) { const keys = Object.keys(rows[0]).filter((key) => !['items', 'customer', 'category'].includes(key)); sheet.columns = keys.map((key) => ({ header: key.replaceAll(/([A-Z])/g, ' $1').trim(), key, width: 20 })); rows.forEach((row) => sheet.addRow(Object.fromEntries(keys.map((key) => [key, typeof row[key] === 'object' ? JSON.stringify(row[key]) : row[key]])))); }
  else { sheet.addRow(['Summary']); Object.entries(data.totals).forEach(([key, value]) => sheet.addRow([key, String(value)])); }
  sheet.getRow(1).font = { bold: true }; sheet.views = [{ state: 'frozen', ySplit: 1 }];
  const buffer = await workbook.xlsx.writeBuffer();
  if (!buffer) throw new AppError(500, 'Could not create the spreadsheet.');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="naimat-${report}.xlsx"`); res.send(Buffer.from(buffer));
}));
