import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { buildPayslipDocument } from '../../src/modules/documents/payslip-document.service.js';
import { createPayslip, markPaid } from '../../src/modules/payroll/payroll.service.js';
import {
  SKIP_REASON,
  createBusinessRecord,
  createTestUser,
  databaseAvailable,
  migrateTestDatabase,
  resetDatabase,
} from '../helpers/database.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const MONTH = new Date().toISOString().slice(0, 7);

/**
 * The payslip document, built from stored payslips.
 *
 * What is checked is arrangement and wording — which lines are earnings and which are
 * deductions, when "Basic salary" appears, how a line is named, the net in words — and
 * that nothing is recomputed: the totals on the document are the stored ones.
 */
suite('the payslip document', () => {
  let actor: { id: string; name: string };
  let ali: string;
  let booker: string;

  beforeAll(() => migrateTestDatabase());
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await prisma.payslip.deleteMany({});
    await createBusinessRecord('Naimat Traders');
    const admin = await createTestUser({ role: 'administrator', name: 'Owner' });
    actor = { id: admin.id, name: 'Owner' };
    ali = (await createTestUser({ role: 'staff', name: 'Ali Raza' })).id;
    booker = (await createTestUser({ role: 'order-booker', name: 'Imran Yousaf' })).id;
    await prisma.user.update({ where: { id: ali }, data: { salaryType: 'FIXED', salary: '50000', cnic: '35202-1234567-1' } });
    await prisma.user.update({ where: { id: booker }, data: { salaryType: 'COMMISSION', salary: '0', commissionRate: '2.5' } });
  });

  const slip = (userId: string, lines: { kind: 'BONUS' | 'COMMISSION' | 'ALLOWANCE' | 'DEDUCTION'; title: string; amount: string }[]) =>
    createPayslip({ userId, month: MONTH, lines, notes: undefined }, actor);

  it('puts the base salary and every addition under earnings, and every deduction under deductions', async () => {
    const created = await slip(ali, [
      { kind: 'BONUS', title: 'Eid bonus', amount: '5000' },
      { kind: 'COMMISSION', title: 'Sales', amount: '1500.50' },
      { kind: 'DEDUCTION', title: 'Advance', amount: '2000' },
    ]);

    const document = await buildPayslipDocument(created.id);

    expect(document.earnings.map((line) => line.description)).toEqual(['Basic salary', 'Eid bonus', 'Sales (commission)']);
    expect(document.deductions.map((line) => line.description)).toEqual(['Advance (deduction)']);
    expect(document.earnings.map((line) => line.amount)).toEqual(['50000', '5000', '1500.5']);
  });

  it('adds the kind to a title that does not say it, and leaves one that does', async () => {
    const created = await slip(ali, [
      { kind: 'BONUS', title: 'Eid bonus', amount: '100' },
      { kind: 'BONUS', title: 'Eid', amount: '100' },
      { kind: 'DEDUCTION', title: 'Salary deduction', amount: '100' },
    ]);

    const document = await buildPayslipDocument(created.id);

    expect(document.earnings.map((line) => line.description)).toEqual(['Basic salary', 'Eid bonus', 'Eid (bonus)']);
    expect(document.deductions.map((line) => line.description)).toEqual(['Salary deduction']);
  });

  it('takes the totals from the payslip rather than adding the lines up again', async () => {
    const created = await slip(ali, [
      { kind: 'BONUS', title: 'Bonus', amount: '5000' },
      { kind: 'DEDUCTION', title: 'Advance', amount: '2250.25' },
    ]);

    const document = await buildPayslipDocument(created.id);

    expect(document).toMatchObject({ totalEarnings: '55000', totalDeductions: '2250.25', netSalary: '52749.75' });
  });

  it('spells out the net salary in words', async () => {
    const created = await slip(ali, [{ kind: 'DEDUCTION', title: 'Advance', amount: '2250.25' }]);

    const document = await buildPayslipDocument(created.id);

    expect(document.amountInWords).toMatch(/forty seven thousand seven hundred forty nine/i);
    expect(document.amountInWords).toMatch(/seventy five/i);
  });

  it('has no basic salary line for someone paid by commission alone', async () => {
    const created = await slip(booker, [{ kind: 'COMMISSION', title: 'October commission', amount: '37500' }]);

    const document = await buildPayslipDocument(created.id);

    expect(document.earnings.map((line) => line.description)).toEqual(['October commission']);
    expect(document.deductions).toEqual([]);
    expect(document.netSalary).toBe('37500');
  });

  it('shows the salary and each commission apart for someone paid both', async () => {
    await prisma.user.update({ where: { id: booker }, data: { salaryType: 'SALARY_COMMISSION', salary: '30000', recoveryRate: '4' } });
    const created = await slip(booker, [
      { kind: 'COMMISSION', title: 'Sales commission, 2% of 480,000', amount: '9600' },
      { kind: 'COMMISSION', title: 'Recovery commission, 4% of 200,000', amount: '8000' },
    ]);

    const document = await buildPayslipDocument(created.id);

    expect(document.earnings).toEqual([
      { description: 'Basic salary', amount: '30000' },
      { description: 'Sales commission, 2% of 480,000', amount: '9600' },
      { description: 'Recovery commission, 4% of 200,000', amount: '8000' },
    ]);
  });

  it('names the employee, role and CNIC as they were when it was made', async () => {
    const created = await slip(ali, []);
    await prisma.user.update({ where: { id: ali }, data: { name: 'Someone Else', cnic: null } });

    const document = await buildPayslipDocument(created.id);

    expect(document.employee).toEqual({ name: 'Ali Raza', role: 'Staff', cnic: '35202-1234567-1' });
    expect(document.periodMonth).toBe(MONTH);
    expect(document.periodLabel).toMatch(/^[A-Z][a-z]+ \d{4}$/);
    expect(document.preparedBy).toBe('Owner');
    expect(document.business.name).toBe('Naimat Traders');
  });

  it('carries how and when it was paid, once it has been', async () => {
    const created = await slip(ali, []);
    await markPaid(created.id, { paymentMethod: 'Bank', reference: 'CHQ-77', paidAt: new Date('2026-10-02T07:00:00Z') }, actor, new Date('2026-10-03T07:00:00Z'));

    const document = await buildPayslipDocument(created.id);

    expect(document).toMatchObject({ status: 'PAID', paidMethod: 'Bank', paidReference: 'CHQ-77', voidLabel: null });
    expect(document.paidAt?.toISOString()).toBe('2026-10-02T07:00:00.000Z');
  });

  it('is marked for a watermark when cancelled, and only then', async () => {
    const live = await slip(ali, []);
    expect((await buildPayslipDocument(live.id)).voidLabel).toBeNull();

    await prisma.payslip.update({ where: { id: live.id }, data: { status: 'CANCELLED' } });

    expect((await buildPayslipDocument(live.id)).voidLabel).toBe('CANCELLED');
  });

  it('is named after the payslip number and the employee, safe for any filesystem', async () => {
    const created = await slip(ali, []);

    const document = await buildPayslipDocument(created.id);

    expect(document.filename).toBe('payslip-ps-000001-ali-raza.pdf');
  });

  it('says so when there is no such payslip', async () => {
    await expect(buildPayslipDocument('99999999-9999-4999-8999-999999999999')).rejects.toMatchObject({ status: 404 });
  });
});
