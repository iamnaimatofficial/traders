import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/authenticate.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/http.js';
import { idParamSchema } from '../../utils/query.js';
import { PERMISSIONS } from '../roles/permissions.js';
import * as controller from './payroll.controller.js';
import {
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

export const payrollRouter: Router = Router();

payrollRouter.use(authenticate);

// Pay is private. Reading it and changing it are separate permissions, and neither
// is part of any role until an administrator grants it.
const mayView = requirePermission(PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_MANAGE);
const mayManage = requirePermission(PERMISSIONS.PAYROLL_MANAGE);

payrollRouter.get('/', mayView, validate({ query: monthQuerySchema }), asyncHandler(controller.overview));

// Employees: standing deductions, salary, and what a new payslip starts from.
payrollRouter.get('/employees/:id/deductions', mayView, validate({ params: idParamSchema }), asyncHandler(controller.listDeductions));
payrollRouter.post(
  '/employees/:id/deductions',
  mayManage,
  validate({ params: idParamSchema, body: deductionSchema }),
  asyncHandler(controller.createDeduction),
);
payrollRouter.patch(
  '/deductions/:id',
  mayManage,
  validate({ params: idParamSchema, body: updateDeductionSchema }),
  asyncHandler(controller.updateDeduction),
);
payrollRouter.delete('/deductions/:id', mayManage, validate({ params: idParamSchema }), asyncHandler(controller.deleteDeduction));
payrollRouter.put(
  '/employees/:id/salary',
  mayManage,
  validate({ params: idParamSchema, body: salarySchema }),
  asyncHandler(controller.setSalary),
);
payrollRouter.get(
  '/employees/:id/draft',
  mayManage,
  validate({ params: idParamSchema, query: draftQuerySchema }),
  asyncHandler(controller.draft),
);

// Payslips.
payrollRouter.get('/payslips', mayView, validate({ query: listPayslipsQuerySchema }), asyncHandler(controller.listPayslips));
payrollRouter.post('/payslips', mayManage, validate({ body: createPayslipSchema }), asyncHandler(controller.createPayslip));
payrollRouter.get('/payslips/:id', mayView, validate({ params: idParamSchema }), asyncHandler(controller.getPayslip));
payrollRouter.get(
  '/payslips/:id/pdf',
  mayView,
  validate({ params: idParamSchema, query: payslipPdfQuerySchema }),
  asyncHandler(controller.pdf),
);
payrollRouter.patch(
  '/payslips/:id',
  mayManage,
  validate({ params: idParamSchema, body: updatePayslipSchema }),
  asyncHandler(controller.updatePayslip),
);
payrollRouter.post(
  '/payslips/:id/pay',
  mayManage,
  validate({ params: idParamSchema, body: payPayslipSchema }),
  asyncHandler(controller.pay),
);
payrollRouter.post('/payslips/:id/unpay', mayManage, validate({ params: idParamSchema }), asyncHandler(controller.unpay));
payrollRouter.post(
  '/payslips/:id/cancel',
  mayManage,
  validate({ params: idParamSchema, body: cancelPayslipSchema }),
  asyncHandler(controller.cancel),
);
