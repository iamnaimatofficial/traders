import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { prisma } from '../../src/config/prisma.js';
import { localDateKey } from '../../src/utils/date-range.js';
import { ensureDefaultPaymentMethods } from '../../src/modules/payment-methods/payment-method.service.js';
import { PERMISSIONS } from '../../src/modules/roles/permissions.js';
import { MAX_LINES } from '../../src/modules/payroll/payroll.schema.js';
import { monthLabel, totalsOf } from '../../src/modules/payroll/payroll.service.js';
import {
  SKIP_REASON,
  createBusinessRecord,
  createTestUser,
  databaseAvailable,
  migrateTestDatabase,
  resetDatabase,
  signIn,
  testApp,
} from '../helpers/database.js';
import { createCustomerTypeRecord, customerCodeFixture } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const THIS_MONTH = localDateKey(new Date(), 'Asia/Karachi').slice(0, 7);
const PAST_MONTH = '2026-01';

/**
 * Payroll against a real database.
 *
 * The properties that matter here are the ones a signed document and a cash book
 * depend on: the server does every sum, a payslip is a snapshot that later changes
 * to the employee cannot rewrite, one live payslip per employee per month, paying
 * writes exactly one expense and unpaying removes exactly that one, and pay is
 * private to the roles granted it.
 */
suite('payroll', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let viewerCookies: string[];
  let adminId: string;
  let ali: string;
  let bilal: string;
  let booker: string;
  let cashId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await prisma.payslip.deleteMany({});
    await prisma.employeeDeduction.deleteMany({});
    await createBusinessRecord();
    await ensureDefaultPaymentMethods();
    cashId = (await prisma.paymentMethod.findFirstOrThrow({ where: { name: 'Cash' } })).id;

    const admin = await createTestUser({ role: 'administrator', name: 'Owner' });
    adminId = admin.id;
    adminCookies = await signIn(app, admin);
    staffCookies = await signIn(app, await createTestUser({ role: 'staff', name: 'Counter' }));
    const viewerRole = await prisma.role.create({
      data: { slug: 'payroll-viewer', name: 'Payroll viewer', permissions: { create: [{ permission: PERMISSIONS.PAYROLL_VIEW }] } },
    });
    viewerCookies = await signIn(app, await createTestUser({ roleId: viewerRole.id, name: 'Accountant' }));

    ali = (await createTestUser({ role: 'staff', name: 'Ali Raza' })).id;
    bilal = (await createTestUser({ role: 'staff', name: 'Bilal Ahmed' })).id;
    booker = (await createTestUser({ role: 'order-booker', name: 'Imran Yousaf' })).id;
    await prisma.user.update({ where: { id: ali }, data: { salaryType: 'FIXED', salary: '50000', cnic: '35202-1234567-1' } });
    await prisma.user.update({ where: { id: bilal }, data: { salaryType: 'FIXED', salary: '30000' } });
    await prisma.user.update({ where: { id: booker }, data: { salaryType: 'COMMISSION', salary: '0', commissionRate: '2.5' } });
  });

  const get = (path: string, cookies = adminCookies) => request(app).get(`/api/payroll${path}`).set('Cookie', cookies);
  const post = (path: string, body: object = {}, cookies = adminCookies) =>
    request(app).post(`/api/payroll${path}`).set('Cookie', cookies).send(body);
  const patch = (path: string, body: object, cookies = adminCookies) =>
    request(app).patch(`/api/payroll${path}`).set('Cookie', cookies).send(body);
  const put = (path: string, body: object, cookies = adminCookies) =>
    request(app).put(`/api/payroll${path}`).set('Cookie', cookies).send(body);

  const line = (kind: string, title: string, amount: string) => ({ kind, title, amount });
  const payslipFor = async (userId: string, lines: object[] = [], month = THIS_MONTH, notes?: string) =>
    (await post('/payslips', { userId, month, lines, ...(notes ? { notes } : {}) }).expect(201)).body.data;

  // ---------------------------------------------------------------------------

  describe('who may see and change pay', () => {
    it('refuses anyone who is not signed in, or whose role holds no payroll permission', async () => {
      const id = ali;
      for (const [method, path] of [
        ['get', ''],
        ['get', '/payslips'],
        ['get', `/employees/${id}/deductions`],
        ['post', '/payslips'],
        ['put', `/employees/${id}/salary`],
      ] as const) {
        await request(app)[method](`/api/payroll${path}`).expect(401);
        await request(app)[method](`/api/payroll${path}`).set('Cookie', staffCookies).expect(403);
      }
    });

    it('lets a viewer read everything, and change nothing', async () => {
      const slip = await payslipFor(ali, [line('BONUS', 'Eid bonus', '1000')]);

      await get('', viewerCookies).expect(200);
      await get('/payslips', viewerCookies).expect(200);
      await get(`/payslips/${slip.id}`, viewerCookies).expect(200);
      await get(`/payslips/${slip.id}/pdf`, viewerCookies).expect(200);
      await get(`/employees/${ali}/deductions`, viewerCookies).expect(200);

      await post('/payslips', { userId: bilal, month: THIS_MONTH, lines: [] }, viewerCookies).expect(403);
      await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash' }, viewerCookies).expect(403);
      await post(`/payslips/${slip.id}/unpay`, {}, viewerCookies).expect(403);
      await post(`/payslips/${slip.id}/cancel`, {}, viewerCookies).expect(403);
      await patch(`/payslips/${slip.id}`, { notes: 'x' }, viewerCookies).expect(403);
      await post(`/employees/${ali}/deductions`, { title: 'Advance', amount: '100' }, viewerCookies).expect(403);
      await put(`/employees/${ali}/salary`, { salary: '60000' }, viewerCookies).expect(403);
      await get(`/employees/${ali}/draft?month=${THIS_MONTH}`, viewerCookies).expect(403);
    });

    it('was granted to Administrators by the migration, not to Staff', async () => {
      const held = async (slug: string) =>
        (await prisma.role.findUnique({ where: { slug }, include: { permissions: true } }))?.permissions.map((p) => p.permission) ?? [];

      expect(await held('administrator')).toEqual(expect.arrayContaining(['payroll.view', 'payroll.manage']));
      expect(await held('staff')).not.toContain('payroll.view');
      expect(await held('staff')).not.toContain('payroll.manage');
    });
  });

  describe('the monthly view', () => {
    it('lists each active employee with their role, base salary and standing deductions', async () => {
      await post(`/employees/${ali}/deductions`, { title: 'Advance recovery', amount: '2000' }).expect(201);
      await post(`/employees/${ali}/deductions`, { title: 'Uniform', amount: '500' }).expect(201);

      const response = await get(`?month=${THIS_MONTH}`).expect(200);

      const row = response.body.data.rows.find((item: { userId: string }) => item.userId === ali);
      expect(row).toMatchObject({
        name: 'Ali Raza',
        roleName: 'Staff',
        active: true,
        salaryType: 'FIXED',
        baseSalary: '50000',
        standingDeductions: '2500',
        projectedNet: '47500',
        payslip: null,
      });
      expect(row.deductions.map((item: { title: string }) => item.title)).toEqual(['Advance recovery', 'Uniform']);
      expect(response.body.data.monthLabel).toMatch(/\d{4}/);
    });

    it('counts only deductions that are switched on, though it still lists the others', async () => {
      const created = await post(`/employees/${ali}/deductions`, { title: 'Loan', amount: '3000' }).expect(201);
      await patch(`/deductions/${created.body.data.id}`, { active: false }).expect(200);

      const row = (await get(`?month=${THIS_MONTH}`).expect(200)).body.data.rows.find((item: { userId: string }) => item.userId === ali);

      expect(row.standingDeductions).toBe('0');
      expect(row.deductions).toHaveLength(1);
      expect(row.projectedNet).toBe('50000');
    });

    it('shows someone paid by commission with no base salary', async () => {
      const row = (await get(`?month=${THIS_MONTH}`).expect(200)).body.data.rows.find((item: { userId: string }) => item.userId === booker);

      expect(row).toMatchObject({ salaryType: 'COMMISSION', baseSalary: '0', commissionRate: '2.5', projectedNet: '0' });
    });

    it('leaves out inactive employees, unless they have a payslip that month', async () => {
      await prisma.user.update({ where: { id: bilal }, data: { active: false } });
      let names = (await get(`?month=${THIS_MONTH}`).expect(200)).body.data.rows.map((row: { name: string }) => row.name);
      expect(names).not.toContain('Bilal Ahmed');

      await prisma.user.update({ where: { id: bilal }, data: { active: true } });
      await payslipFor(bilal);
      await prisma.user.update({ where: { id: bilal }, data: { active: false } });
      names = (await get(`?month=${THIS_MONTH}`).expect(200)).body.data.rows.map((row: { name: string }) => row.name);

      expect(names).toContain('Bilal Ahmed');
    });

    it('carries this month’s payslip, and totals what is paid and what is not', async () => {
      const first = await payslipFor(ali, [line('BONUS', 'Eid bonus', '5000')]); // 55,000
      await payslipFor(bilal, [line('DEDUCTION', 'Advance', '2000')]); // 28,000
      await post(`/payslips/${first.id}/pay`, { paymentMethod: 'Cash', paymentMethodId: cashId }).expect(200);

      const { rows, summary } = (await get(`?month=${THIS_MONTH}`).expect(200)).body.data;

      expect(rows.find((row: { userId: string }) => row.userId === ali).payslip).toMatchObject({ status: 'PAID', netSalary: '55000' });
      expect(rows.find((row: { userId: string }) => row.userId === bilal).payslip).toMatchObject({ status: 'UNPAID', netSalary: '28000' });
      expect(summary).toMatchObject({ withPayslip: 2, totalNet: '83000', paidNet: '55000', unpaidNet: '28000' });
      expect(summary.awaitingPayslip).toBe(summary.employees - 2);
    });

    it('keeps months apart', async () => {
      await payslipFor(ali, [], PAST_MONTH);

      const thisMonth = (await get(`?month=${THIS_MONTH}`).expect(200)).body.data;
      const past = (await get(`?month=${PAST_MONTH}`).expect(200)).body.data;

      expect(thisMonth.summary.withPayslip).toBe(0);
      expect(past.summary.withPayslip).toBe(1);
    });

    it('does not count a cancelled payslip', async () => {
      const slip = await payslipFor(ali);
      await post(`/payslips/${slip.id}/cancel`, {}).expect(200);

      const { rows, summary } = (await get(`?month=${THIS_MONTH}`).expect(200)).body.data;

      expect(rows.find((row: { userId: string }) => row.userId === ali).payslip).toBeNull();
      expect(summary.withPayslip).toBe(0);
      expect(summary.totalNet).toBe('0');
    });

    it('opens on the current month, and refuses a month that is not one', async () => {
      expect((await get('').expect(200)).body.data.month).toBe(THIS_MONTH);
      await get('?month=2026-13').expect(422);
      await get('?month=October').expect(422);
    });
  });

  describe('standing deductions', () => {
    it('are added, listed, changed and removed, each with its own title', async () => {
      const created = await post(`/employees/${ali}/deductions`, { title: ' Advance recovery ', amount: '2000' }).expect(201);
      expect(created.body.data).toMatchObject({ title: 'Advance recovery', amount: '2000', active: true });

      await patch(`/deductions/${created.body.data.id}`, { title: 'Loan instalment', amount: '2500.50' }).expect(200);
      const listed = await get(`/employees/${ali}/deductions`).expect(200);
      expect(listed.body.data).toEqual([expect.objectContaining({ title: 'Loan instalment', amount: '2500.5' })]);

      await request(app).delete(`/api/payroll/deductions/${created.body.data.id}`).set('Cookie', adminCookies).expect(204);
      expect((await get(`/employees/${ali}/deductions`).expect(200)).body.data).toEqual([]);
    });

    it('refuse a missing title, a title that is too short, and an amount that is zero, negative or silly', async () => {
      for (const body of [
        { title: '', amount: '100' },
        { title: 'x', amount: '100' },
        { title: 'Advance', amount: '0' },
        { title: 'Advance', amount: '-50' },
        { title: 'Advance', amount: '12.345' },
        { title: 'Advance', amount: 'lots' },
        { amount: '100' },
        { title: 'Advance' },
      ]) {
        await post(`/employees/${ali}/deductions`, body).expect(422);
      }
      expect(await prisma.employeeDeduction.count()).toBe(0);
    });

    it('say so when the employee or the deduction does not exist', async () => {
      const nobody = '99999999-9999-4999-8999-999999999999';
      await post(`/employees/${nobody}/deductions`, { title: 'Advance', amount: '100' }).expect(404);
      await get(`/employees/${nobody}/deductions`).expect(404);
      await patch(`/deductions/${nobody}`, { amount: '100' }).expect(404);
      await request(app).delete(`/api/payroll/deductions/${nobody}`).set('Cookie', adminCookies).expect(404);
    });

    it('are copies when used: changing or deleting one never alters a payslip already made', async () => {
      const created = await post(`/employees/${ali}/deductions`, { title: 'Advance recovery', amount: '2000' }).expect(201);
      const slip = await payslipFor(ali, [line('DEDUCTION', 'Advance recovery', '2000')]);

      await patch(`/deductions/${created.body.data.id}`, { amount: '9999' }).expect(200);
      await request(app).delete(`/api/payroll/deductions/${created.body.data.id}`).set('Cookie', adminCookies).expect(204);

      const stored = (await get(`/payslips/${slip.id}`).expect(200)).body.data;
      expect(stored.deductions).toBe('2000');
      expect(stored.lines).toEqual([expect.objectContaining({ title: 'Advance recovery', amount: '2000' })]);
    });
  });

  describe('salaries', () => {
    it('can be changed for someone on a fixed salary, and the monthly view shows it', async () => {
      await put(`/employees/${ali}/salary`, { salary: '60000' }).expect(200);

      const row = (await get(`?month=${THIS_MONTH}`).expect(200)).body.data.rows.find((item: { userId: string }) => item.userId === ali);
      expect(row.baseSalary).toBe('60000');
    });

    it('cannot be set for someone paid by commission, with a pointer to where that is changed', async () => {
      const response = await put(`/employees/${booker}/salary`, { salary: '60000' }).expect(422);

      expect(response.body.error.message).toMatch(/paid by commission/i);
      expect(response.body.error.details.fieldErrors.salary[0]).toMatch(/users/i);
    });

    it('must be above zero and well formed', async () => {
      for (const salary of ['0', '-1', '1.234', 'lots', '']) await put(`/employees/${ali}/salary`, { salary }).expect(422);
      await put(`/employees/99999999-9999-4999-8999-999999999999/salary`, { salary: '1000' }).expect(404);
    });

    it('does not rewrite a payslip already made', async () => {
      const slip = await payslipFor(ali);

      await put(`/employees/${ali}/salary`, { salary: '90000' }).expect(200);

      expect((await get(`/payslips/${slip.id}`).expect(200)).body.data.baseSalary).toBe('50000');
    });
  });

  describe('what a new payslip starts from', () => {
    it('offers the standing deductions that are on, ready to copy, and the base salary', async () => {
      await post(`/employees/${ali}/deductions`, { title: 'Advance', amount: '2000' }).expect(201);
      const off = await post(`/employees/${ali}/deductions`, { title: 'Old loan', amount: '700' }).expect(201);
      await patch(`/deductions/${off.body.data.id}`, { active: false }).expect(200);

      const draft = (await get(`/employees/${ali}/draft?month=${THIS_MONTH}`).expect(200)).body.data;

      expect(draft).toMatchObject({ name: 'Ali Raza', roleName: 'Staff', baseSalary: '50000', salaryType: 'FIXED', existing: null });
      expect(draft.standingLines).toEqual([expect.objectContaining({ kind: 'DEDUCTION', title: 'Advance', amount: '2000' })]);
      expect(draft).toMatchObject({ commission: null, commissionLines: [] });
    });

    describe('commission', () => {
      const draftFor = async (userId: string, month = THIS_MONTH) =>
        (await get(`/employees/${userId}/draft?month=${month}`).expect(200)).body.data;
      const sale = async (total: string, overrides: Record<string, unknown> = {}) => {
        const typeId = (await prisma.customerType.findFirst())?.id ?? (await createCustomerTypeRecord({ name: 'Regular' })).id;
        const customer =
          (await prisma.customer.findFirst()) ?? (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Shop', typeId } }));
        return prisma.invoice.create({
          data: {
            invoiceNumber: `T-${Math.random().toString(36).slice(2, 9)}`,
            customerId: customer.id,
            subtotal: total,
            total,
            createdById: adminId,
            orderBookerId: booker,
            status: 'POSTED',
            date: new Date(),
            ...overrides,
          },
        });
      };

      it('is the rate on the month’s posted sales booked by that person', async () => {
        await sale('1000');
        await sale('500');

        const { commission } = await draftFor(booker);

        // 2.5% of 1,500
        expect(commission).toMatchObject({ sales: { amount: '37.5', sold: '1500', invoiceCount: 2, rate: '2.5' }, total: '37.5' });
      });

      it('leaves out drafts, cancelled sales, other months and other bookers', async () => {
        await sale('1000');
        await sale('9000', { status: 'DRAFT' });
        await sale('9000', { status: 'CANCELLED' });
        await sale('9000', { date: new Date('2025-01-15T10:00:00Z') });
        await sale('9000', { orderBookerId: null });

        const { commission } = await draftFor(booker);

        expect(commission.sales).toMatchObject({ sold: '1000', invoiceCount: 1, amount: '25' });
      });

      it('is rounded to the paisa, half up', async () => {
        await sale('333.33'); // 2.5% = 8.33325

        const { commission } = await draftFor(booker);

        expect(commission.sales.amount).toBe('8.33');
      });

      it('is zero, not missing, for a month with no sales', async () => {
        const { commission } = await draftFor(booker);

        expect(commission.sales).toMatchObject({ amount: '0', sold: '0', invoiceCount: 0 });
      });

      it('comes on top of a salary, for sales and recovery apart, ready to go on the payslip', async () => {
        await prisma.user.update({
          where: { id: booker },
          data: { salaryType: 'SALARY_COMMISSION', salary: '30000', commissionRate: '2', recoveryRate: '4' },
        });
        const credit = await sale('500000', { creditAmount: '500000' });
        // The ledger a sale on credit and a later receipt leave behind.
        const payment = await prisma.payment.create({
          data: { partyType: 'CUSTOMER', customerId: credit.customerId, amount: '200000', paymentMethod: 'Cash', paymentMethodId: cashId, createdById: adminId },
        });
        const entry = { customerId: credit.customerId, createdById: adminId };
        await prisma.customerTransaction.create({
          data: { ...entry, type: 'INVOICE', amount: '500000', referenceType: 'INVOICE', referenceId: credit.id, invoiceId: credit.id, createdAt: new Date(Date.now() - 60_000) },
        });
        await prisma.customerTransaction.create({
          data: { ...entry, type: 'PAYMENT', amount: '-200000', referenceType: 'PAYMENT', referenceId: payment.id },
        });
        await post(`/employees/${booker}/deductions`, { title: 'Advance', amount: '2000' }).expect(201);

        const row = (await get(`?month=${THIS_MONTH}`).expect(200)).body.data.rows.find((item: { userId: string }) => item.userId === booker);
        expect(row).toMatchObject({
          baseSalary: '30000',
          commissionRate: '2',
          recoveryRate: '4',
          commission: { sales: { base: '500000', amount: '10000' }, recovery: { base: '200000', amount: '8000' }, total: '18000' },
          projectedNet: '46000',
        });

        const draft = await draftFor(booker);
        expect(draft).toMatchObject({ baseSalary: '30000', monthOpen: true });
        expect(draft.commissionLines).toEqual([
          { id: 'commission-sales', kind: 'COMMISSION', title: 'Sales commission, 2% of 500,000', amount: '10000' },
          { id: 'commission-recovery', kind: 'COMMISSION', title: 'Recovery commission, 4% of 200,000', amount: '8000' },
        ]);

        const lines = [...draft.commissionLines, ...draft.standingLines].map(({ kind, title, amount }) => ({ kind, title, amount }));
        const slip = await payslipFor(booker, lines);
        expect(slip).toMatchObject({ salaryType: 'SALARY_COMMISSION', baseSalary: '30000', additions: '18000', netSalary: '46000' });
        // A sale entered afterwards changes nothing on it.
        await sale('90000');
        expect((await get(`/payslips/${slip.id}`).expect(200)).body.data.netSalary).toBe('46000');

        await put(`/employees/${booker}/salary`, { salary: '35000' }).expect(200);
      });

      it('gives no line for a part that earned nothing, and says when the month is over', async () => {
        const draft = await draftFor(booker, PAST_MONTH);
        expect(draft).toMatchObject({ commissionLines: [], monthOpen: false, commission: { total: '0' } });
      });

      it('is not offered to someone on a salary alone', async () => {
        expect(await draftFor(ali)).toMatchObject({ commission: null, commissionLines: [] });
      });
    });

    it('reports a payslip that already exists for the month', async () => {
      const slip = await payslipFor(ali);

      const draft = (await get(`/employees/${ali}/draft?month=${THIS_MONTH}`).expect(200)).body.data;

      expect(draft.existing).toMatchObject({ id: slip.id, number: slip.number });
    });

    it('needs a valid month and an employee that exists', async () => {
      await get(`/employees/${ali}/draft`).expect(422);
      await get(`/employees/${ali}/draft?month=nope`).expect(422);
      await get(`/employees/99999999-9999-4999-8999-999999999999/draft?month=${THIS_MONTH}`).expect(404);
    });
  });

  describe('creating a payslip', () => {
    it('adds the bonus and commission, takes off the deductions, and totals it all on the server', async () => {
      const slip = await payslipFor(
        ali,
        [
          line('BONUS', 'Eid bonus', '5000'),
          line('COMMISSION', 'Sales commission', '1500.50'),
          line('ALLOWANCE', 'Travel', '800'),
          line('DEDUCTION', 'Advance recovery', '2000'),
          line('DEDUCTION', 'Late arrivals', '250.25'),
        ],
        THIS_MONTH,
        'Paid with the October bonus',
      );

      expect(slip).toMatchObject({
        number: 'PS-000001',
        status: 'UNPAID',
        periodMonth: THIS_MONTH,
        employeeName: 'Ali Raza',
        employeeRole: 'Staff',
        employeeCnic: '35202-1234567-1',
        salaryType: 'FIXED',
        baseSalary: '50000',
        additions: '7300.5',
        deductions: '2250.25',
        // 50,000 + 7,300.50 - 2,250.25
        netSalary: '55050.25',
        notes: 'Paid with the October bonus',
        createdByName: 'Owner',
      });
      expect(slip.lines.map((item: { title: string }) => item.title)).toEqual([
        'Eid bonus',
        'Sales commission',
        'Travel',
        'Advance recovery',
        'Late arrivals',
      ]);
    });

    it('is a plain payslip when nothing is added or taken off', async () => {
      const slip = await payslipFor(bilal);

      expect(slip).toMatchObject({ baseSalary: '30000', additions: '0', deductions: '0', netSalary: '30000', lines: [] });
    });

    it('ignores any total the caller tries to supply', async () => {
      const response = await post('/payslips', {
        userId: ali,
        month: THIS_MONTH,
        lines: [line('BONUS', 'Bonus', '1000')],
        netSalary: '999999',
        baseSalary: '1',
        additions: '0',
      }).expect(201);

      expect(response.body.data).toMatchObject({ baseSalary: '50000', netSalary: '51000' });
    });

    it('pays a commission-only employee the commission alone, with no base salary line', async () => {
      const slip = await payslipFor(booker, [line('COMMISSION', 'October commission', '37500')]);

      expect(slip).toMatchObject({ salaryType: 'COMMISSION', baseSalary: '0', netSalary: '37500' });
    });

    it('numbers payslips in order, and never reuses a number', async () => {
      const first = await payslipFor(ali);
      const second = await payslipFor(bilal);
      await post(`/payslips/${first.id}/cancel`, {}).expect(200);
      const third = await payslipFor(ali);

      expect([first.number, second.number, third.number]).toEqual(['PS-000001', 'PS-000002', 'PS-000003']);
    });

    it('allows one live payslip per employee per month', async () => {
      await payslipFor(ali);

      const second = await post('/payslips', { userId: ali, month: THIS_MONTH, lines: [] }).expect(409);

      expect(second.body.error.message).toMatch(/already has a payslip/i);
      expect(second.body.error.message).toContain('PS-000001');
      await payslipFor(ali, [], PAST_MONTH);
      await payslipFor(bilal);
    });

    it('lets a cancelled payslip be replaced', async () => {
      const first = await payslipFor(ali);
      await post(`/payslips/${first.id}/cancel`, { reason: 'Wrong month' }).expect(200);

      const again = await payslipFor(ali);

      expect(again.id).not.toBe(first.id);
    });

    it('makes exactly one when two people press Create at the same moment', async () => {
      const results = await Promise.all(
        Array.from({ length: 6 }, () => post('/payslips', { userId: ali, month: THIS_MONTH, lines: [] })),
      );

      expect(results.filter((result) => result.status === 201)).toHaveLength(1);
      expect(results.filter((result) => result.status === 409)).toHaveLength(5);
      expect(await prisma.payslip.count({ where: { userId: ali } })).toBe(1);
    });

    it('will not make one for a month that has not begun', async () => {
      const next = new Date();
      next.setMonth(next.getMonth() + 2);
      const future = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;

      const response = await post('/payslips', { userId: ali, month: future, lines: [] }).expect(422);

      expect(response.body.error.details.fieldErrors.month[0]).toMatch(/earlier/i);
    });

    it('will not make one for someone who is no longer active, or who does not exist', async () => {
      await prisma.user.update({ where: { id: bilal }, data: { active: false } });

      await post('/payslips', { userId: bilal, month: THIS_MONTH, lines: [] }).expect(422);
      await post('/payslips', { userId: '99999999-9999-4999-8999-999999999999', month: THIS_MONTH, lines: [] }).expect(404);
    });

    it('refuses deductions larger than the pay, and a payslip worth nothing', async () => {
      const tooMuch = await post('/payslips', {
        userId: bilal,
        month: THIS_MONTH,
        lines: [line('DEDUCTION', 'Advance', '30000.01')],
      }).expect(422);
      expect(tooMuch.body.error.message).toMatch(/below zero/i);

      const nothing = await post('/payslips', {
        userId: bilal,
        month: THIS_MONTH,
        lines: [line('DEDUCTION', 'Advance', '30000')],
      }).expect(422);
      expect(nothing.body.error.message).toMatch(/nothing to pay/i);

      expect(await prisma.payslip.count()).toBe(0);
    });

    it('refuses a commission-only employee a payslip with no pay on it', async () => {
      await post('/payslips', { userId: booker, month: THIS_MONTH, lines: [] }).expect(422);
    });

    it('refuses bad lines: an unknown kind, no title, an amount that is not above zero, too many', async () => {
      for (const bad of [
        line('TIP', 'Tip', '10'),
        line('BONUS', '', '10'),
        line('BONUS', 'x', '10'),
        line('BONUS', 'Bonus', '0'),
        line('BONUS', 'Bonus', '-5'),
        line('BONUS', 'Bonus', '1.005'),
        line('BONUS', 'Bonus', 'ten'),
      ]) {
        await post('/payslips', { userId: ali, month: THIS_MONTH, lines: [bad] }).expect(422);
      }
      const many = Array.from({ length: MAX_LINES + 1 }, (_, index) => line('BONUS', `Bonus ${index}`, '1'));
      await post('/payslips', { userId: ali, month: THIS_MONTH, lines: many }).expect(422);
      expect(await prisma.payslip.count()).toBe(0);
    });

    it('accepts the largest payslip that fits on one page', async () => {
      const lines = Array.from({ length: MAX_LINES }, (_, index) => line(index % 2 ? 'BONUS' : 'DEDUCTION', `Line ${index}`, '10'));

      await post('/payslips', { userId: ali, month: THIS_MONTH, lines }).expect(201);
    });

    it('needs a valid month and an employee', async () => {
      await post('/payslips', { month: THIS_MONTH, lines: [] }).expect(422);
      await post('/payslips', { userId: ali, lines: [] }).expect(422);
      await post('/payslips', { userId: ali, month: '2026-00', lines: [] }).expect(422);
      await post('/payslips', { userId: 'not-a-uuid', month: THIS_MONTH, lines: [] }).expect(422);
    });

    it('is a snapshot: renaming the employee or changing their salary afterwards changes nothing on it', async () => {
      const slip = await payslipFor(ali);

      await prisma.user.update({ where: { id: ali }, data: { name: 'Someone Else', salary: '1', cnic: null } });

      expect((await get(`/payslips/${slip.id}`).expect(200)).body.data).toMatchObject({
        employeeName: 'Ali Raza',
        employeeCnic: '35202-1234567-1',
        baseSalary: '50000',
        netSalary: '50000',
      });
    });
  });

  describe('editing a payslip that has not been paid', () => {
    it('replaces the lines and recomputes every total, keeping the base salary it was made with', async () => {
      const slip = await payslipFor(ali, [line('BONUS', 'Bonus', '5000')]);
      await put(`/employees/${ali}/salary`, { salary: '99999' }).expect(200);

      const edited = (await patch(`/payslips/${slip.id}`, { lines: [line('DEDUCTION', 'Advance', '4000')] }).expect(200)).body.data;

      expect(edited).toMatchObject({ baseSalary: '50000', additions: '0', deductions: '4000', netSalary: '46000' });
      expect(edited.lines).toEqual([expect.objectContaining({ title: 'Advance', kind: 'DEDUCTION' })]);
    });

    it('can change the notes alone, without touching the lines', async () => {
      const slip = await payslipFor(ali, [line('BONUS', 'Bonus', '5000')]);

      const edited = (await patch(`/payslips/${slip.id}`, { notes: 'Checked by accounts' }).expect(200)).body.data;

      expect(edited.notes).toBe('Checked by accounts');
      expect(edited.netSalary).toBe('55000');
      expect(edited.lines).toHaveLength(1);
    });

    it('can take every line off', async () => {
      const slip = await payslipFor(ali, [line('BONUS', 'Bonus', '5000')]);

      const edited = (await patch(`/payslips/${slip.id}`, { lines: [] }).expect(200)).body.data;

      expect(edited).toMatchObject({ netSalary: '50000', lines: [] });
    });

    it('still refuses deductions larger than the pay', async () => {
      const slip = await payslipFor(bilal);

      await patch(`/payslips/${slip.id}`, { lines: [line('DEDUCTION', 'Advance', '40000')] }).expect(422);

      expect((await get(`/payslips/${slip.id}`).expect(200)).body.data.lines).toEqual([]);
    });

    it('is refused once it is paid or cancelled, and for an empty change', async () => {
      const paid = await payslipFor(ali);
      await post(`/payslips/${paid.id}/pay`, { paymentMethod: 'Cash' }).expect(200);
      const cancelled = await payslipFor(bilal);
      await post(`/payslips/${cancelled.id}/cancel`, {}).expect(200);

      await patch(`/payslips/${paid.id}`, { notes: 'x' }).expect(409);
      await patch(`/payslips/${cancelled.id}`, { notes: 'x' }).expect(409);
      await patch(`/payslips/${paid.id}`, {}).expect(422);
      await patch(`/payslips/99999999-9999-4999-8999-999999999999`, { notes: 'x' }).expect(404);
    });
  });

  describe('paying', () => {
    it('marks it paid and records one Salaries expense for the net amount, so the cash book sees it', async () => {
      const slip = await payslipFor(ali, [line('BONUS', 'Bonus', '5000'), line('DEDUCTION', 'Advance', '2000')]);

      const paid = (await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash', paymentMethodId: cashId, reference: 'RCPT-9' }).expect(200)).body.data;

      expect(paid).toMatchObject({ status: 'PAID', paidMethod: 'Cash', paidReference: 'RCPT-9', netSalary: '53000' });
      expect(paid.paidAt).toBeTruthy();

      const expenses = await prisma.expense.findMany({ include: { category: true } });
      expect(expenses).toHaveLength(1);
      expect(expenses[0]).toMatchObject({
        amount: new Prisma.Decimal('53000'),
        paymentMethod: 'Cash',
        paymentMethodId: cashId,
        reference: 'RCPT-9',
        createdById: adminId,
      });
      expect(expenses[0]?.category.name).toBe('Salaries');
      expect(expenses[0]?.notes).toMatch(/Ali Raza/);
      expect(expenses[0]?.notes).toContain(monthLabel(THIS_MONTH));
      expect((await prisma.payslip.findUniqueOrThrow({ where: { id: slip.id } })).expenseId).toBe(expenses[0]?.id);
    });

    it('uses the payslip number as the reference when none is given', async () => {
      const slip = await payslipFor(ali);

      await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash' }).expect(200);

      expect((await prisma.expense.findFirstOrThrow()).reference).toBe(slip.number);
    });

    it('dates the expense the day it was paid, which may be earlier', async () => {
      const slip = await payslipFor(ali);
      const paidAt = '2026-10-01T08:00:00.000Z';

      const paid = (await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash', paidAt }).expect(200)).body.data;

      expect(paid.paidAt).toBe(paidAt);
      expect((await prisma.expense.findFirstOrThrow()).date.toISOString()).toBe(paidAt);
    });

    it('shows up in the expense list like any other expense', async () => {
      const slip = await payslipFor(ali);
      await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash', paymentMethodId: cashId }).expect(200);

      const list = await request(app).get('/api/expenses').set('Cookie', adminCookies).expect(200);

      expect(list.body.data).toEqual([expect.objectContaining({ categoryName: 'Salaries', amount: '50000' })]);
    });

    it('accepts a method that is not in the list as plain text, though it will not count as cash', async () => {
      const slip = await payslipFor(ali);

      await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cheque' }).expect(200);

      expect(await prisma.expense.findFirstOrThrow()).toMatchObject({ paymentMethod: 'Cheque', paymentMethodId: null });
    });

    it('cannot be done twice, nor for a cancelled payslip, nor for a future date', async () => {
      const slip = await payslipFor(ali);
      await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash' }).expect(200);
      const again = await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash' }).expect(409);
      expect(again.body.error.message).toMatch(/already been paid/i);
      expect(await prisma.expense.count()).toBe(1);

      const cancelled = await payslipFor(bilal);
      await post(`/payslips/${cancelled.id}/cancel`, {}).expect(200);
      await post(`/payslips/${cancelled.id}/pay`, { paymentMethod: 'Cash' }).expect(409);

      const other = await payslipFor(booker, [line('COMMISSION', 'Commission', '1000')]);
      const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString();
      await post(`/payslips/${other.id}/pay`, { paymentMethod: 'Cash', paidAt: tomorrow }).expect(422);
      expect(await prisma.expense.count()).toBe(1);
    });

    it('needs a payment method, and a payslip that exists', async () => {
      const slip = await payslipFor(ali);

      await post(`/payslips/${slip.id}/pay`, {}).expect(422);
      await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'x' }).expect(422);
      await post(`/payslips/99999999-9999-4999-8999-999999999999/pay`, { paymentMethod: 'Cash' }).expect(404);
      expect(await prisma.expense.count()).toBe(0);
    });

    it('records exactly one expense when two people press Pay together', async () => {
      const slip = await payslipFor(ali);

      const results = await Promise.all(Array.from({ length: 5 }, () => post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash' })));

      expect(results.filter((result) => result.status === 200)).toHaveLength(1);
      expect(await prisma.expense.count()).toBe(1);
    });
  });

  describe('undoing a payment', () => {
    it('puts it back to unpaid and removes the expense it recorded', async () => {
      const slip = await payslipFor(ali);
      await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash', paymentMethodId: cashId }).expect(200);

      const unpaid = (await post(`/payslips/${slip.id}/unpay`).expect(200)).body.data;

      expect(unpaid).toMatchObject({ status: 'UNPAID', paidAt: null, paidMethod: null, paidReference: null });
      expect(await prisma.expense.count()).toBe(0);
      expect((await prisma.payslip.findUniqueOrThrow({ where: { id: slip.id } })).expenseId).toBeNull();
    });

    it('only removes the expense that payslip made', async () => {
      const mine = await payslipFor(ali);
      const other = await payslipFor(bilal);
      await post(`/payslips/${mine.id}/pay`, { paymentMethod: 'Cash' }).expect(200);
      await post(`/payslips/${other.id}/pay`, { paymentMethod: 'Cash' }).expect(200);

      await post(`/payslips/${mine.id}/unpay`).expect(200);

      const left = await prisma.expense.findMany();
      expect(left).toHaveLength(1);
      expect(left[0]?.notes).toMatch(/Bilal/);
    });

    it('works even if the expense was already deleted by hand', async () => {
      const slip = await payslipFor(ali);
      await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash' }).expect(200);
      await prisma.expense.deleteMany({});

      await post(`/payslips/${slip.id}/unpay`).expect(200);

      expect((await get(`/payslips/${slip.id}`).expect(200)).body.data.status).toBe('UNPAID');
    });

    it('can be paid again afterwards, and edited meanwhile', async () => {
      const slip = await payslipFor(ali);
      await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash' }).expect(200);
      await post(`/payslips/${slip.id}/unpay`).expect(200);

      await patch(`/payslips/${slip.id}`, { lines: [line('DEDUCTION', 'Correction', '1000')] }).expect(200);
      await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash' }).expect(200);

      const expenses = await prisma.expense.findMany();
      expect(expenses).toHaveLength(1);
      expect(expenses[0]?.amount.toString()).toBe('49000');
    });

    it('is refused for a payslip that is not paid', async () => {
      const slip = await payslipFor(ali);

      await post(`/payslips/${slip.id}/unpay`).expect(409);
      await post(`/payslips/99999999-9999-4999-8999-999999999999/unpay`).expect(404);
    });
  });

  describe('cancelling', () => {
    it('withdraws an unpaid payslip, with a reason, and frees the month', async () => {
      const slip = await payslipFor(ali);

      const cancelled = (await post(`/payslips/${slip.id}/cancel`, { reason: 'Made in error' }).expect(200)).body.data;

      expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'Made in error' });
      expect(cancelled.cancelledAt).toBeTruthy();
    });

    it('is refused once paid — it has to be marked unpaid first — and for a second time', async () => {
      const slip = await payslipFor(ali);
      await post(`/payslips/${slip.id}/pay`, { paymentMethod: 'Cash' }).expect(200);
      const refused = await post(`/payslips/${slip.id}/cancel`, {}).expect(409);
      expect(refused.body.error.message).toMatch(/mark it unpaid first/i);

      const other = await payslipFor(bilal);
      await post(`/payslips/${other.id}/cancel`, {}).expect(200);
      await post(`/payslips/${other.id}/cancel`, {}).expect(409);
      await post(`/payslips/99999999-9999-4999-8999-999999999999/cancel`, {}).expect(404);
    });
  });

  describe('the record of payslips', () => {
    beforeEach(async () => {
      await payslipFor(ali, [], PAST_MONTH);
      await payslipFor(ali, [line('BONUS', 'Bonus', '1000')]);
      const second = await payslipFor(bilal);
      await post(`/payslips/${second.id}/pay`, { paymentMethod: 'Cash' }).expect(200);
      const third = await payslipFor(booker, [line('COMMISSION', 'Commission', '500')]);
      await post(`/payslips/${third.id}/cancel`, {}).expect(200);
    });

    it('lists every payslip, newest month first, with the paging details', async () => {
      const response = await get('/payslips').expect(200);

      expect(response.body.data).toHaveLength(4);
      expect(response.body.meta).toMatchObject({ total: 4, page: 1 });
      expect(response.body.data[3].periodMonth).toBe(PAST_MONTH);
    });

    it('filters by month, by status, and by employee', async () => {
      expect((await get(`/payslips?month=${PAST_MONTH}`).expect(200)).body.data).toHaveLength(1);
      expect((await get('/payslips?status=PAID').expect(200)).body.data.map((row: { employeeName: string }) => row.employeeName)).toEqual(['Bilal Ahmed']);
      expect((await get('/payslips?status=CANCELLED').expect(200)).body.data).toHaveLength(1);
      expect((await get(`/payslips?userId=${ali}`).expect(200)).body.data).toHaveLength(2);
    });

    it('searches by name or payslip number', async () => {
      expect((await get('/payslips?search=bilal').expect(200)).body.data).toHaveLength(1);
      expect((await get('/payslips?search=PS-000001').expect(200)).body.data).toHaveLength(1);
      expect((await get('/payslips?search=nobody').expect(200)).body.data).toHaveLength(0);
    });

    it('pages', async () => {
      const second = await get('/payslips?page=2&pageSize=3').expect(200);

      expect(second.body.data).toHaveLength(1);
      expect(second.body.meta).toMatchObject({ total: 4, page: 2, pageSize: 3 });
    });

    it('refuses a status or month it does not know', async () => {
      await get('/payslips?status=LATE').expect(422);
      await get('/payslips?month=soon').expect(422);
      await get('/payslips?pageSize=500').expect(422);
    });

    it('returns one payslip in full, with its lines, and says when it is not there', async () => {
      const [first] = (await get('/payslips?search=PS-000002').expect(200)).body.data;

      const one = (await get(`/payslips/${first.id}`).expect(200)).body.data;

      expect(one.lines).toEqual([expect.objectContaining({ kind: 'BONUS', title: 'Bonus', amount: '1000' })]);
      await get('/payslips/99999999-9999-4999-8999-999999999999').expect(404);
      await get('/payslips/not-a-uuid').expect(422);
    });
  });

  describe('the printable payslip', () => {
    it('is a real PDF, named for the payslip and the employee', async () => {
      const slip = await payslipFor(ali, [line('BONUS', 'Eid bonus', '5000'), line('DEDUCTION', 'Advance', '2000')]);

      const response = await get(`/payslips/${slip.id}/pdf`).buffer(true).parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      }).expect(200);

      expect(response.headers['content-type']).toMatch(/application\/pdf/);
      expect(response.headers['content-disposition']).toMatch(/inline/);
      expect(response.headers['content-disposition']).toContain('payslip-ps-000001-ali-raza.pdf');
      expect((response.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    });

    it('comes as a download, or as base64 inside JSON, when asked', async () => {
      const slip = await payslipFor(ali);

      const download = await get(`/payslips/${slip.id}/pdf?download=true`).buffer(true).parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(download.headers['content-disposition']).toMatch(/attachment/);

      const encoded = await get(`/payslips/${slip.id}/pdf?encoding=base64`).expect(200);
      expect(Buffer.from(encoded.body.data.data, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    });

    it('says so when the payslip is not there', async () => {
      await get('/payslips/99999999-9999-4999-8999-999999999999/pdf').expect(404);
    });
  });
});

describe('payslip totals', () => {
  const D = (value: string) => new Prisma.Decimal(value);

  it('add the bonus, commission and allowance, and take off the deductions', () => {
    const totals = totalsOf(D('50000'), [
      { kind: 'BONUS', amount: '1000' },
      { kind: 'COMMISSION', amount: '250.50' },
      { kind: 'ALLOWANCE', amount: '100' },
      { kind: 'DEDUCTION', amount: '400.25' },
    ]);

    expect(totals.additions.toString()).toBe('1350.5');
    expect(totals.deductions.toString()).toBe('400.25');
    expect(totals.net.toString()).toBe('50950.25');
  });

  it('do not drift on amounts a float cannot hold', () => {
    const totals = totalsOf(D('0'), [
      { kind: 'BONUS', amount: '0.1' },
      { kind: 'BONUS', amount: '0.2' },
      { kind: 'DEDUCTION', amount: '0.3' },
    ]);

    expect(totals.net.toString()).toBe('0');
  });

  it('are just the base salary when there are no lines', () => {
    expect(totalsOf(D('30000'), []).net.toString()).toBe('30000');
  });

  it('can go negative, so the caller can refuse it', () => {
    expect(totalsOf(D('100'), [{ kind: 'DEDUCTION', amount: '150' }]).net.toString()).toBe('-50');
  });
});

describe('month labels', () => {
  it('are written the way a person reads them', () => {
    expect(monthLabel('2026-10')).toBe('October 2026');
    expect(monthLabel('2027-01')).toBe('January 2027');
  });
});
