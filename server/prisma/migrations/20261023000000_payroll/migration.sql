-- Payroll: employees' standing deductions, and payslips with their lines.
--
-- Additive. Nothing existing changes except one counter column on Business (default 1)
-- and, through foreign keys, which rows these tables point at.

CREATE TYPE "PayslipStatus" AS ENUM ('UNPAID', 'PAID', 'CANCELLED');

CREATE TYPE "PayslipLineKind" AS ENUM ('BONUS', 'COMMISSION', 'ALLOWANCE', 'DEDUCTION');

ALTER TABLE "Business" ADD COLUMN "nextPayslipNumber" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "EmployeeDeduction" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "EmployeeDeduction_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Payslip" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "periodMonth" TEXT NOT NULL,
    "employeeName" TEXT NOT NULL,
    "employeeRole" TEXT,
    "employeeCnic" TEXT,
    "salaryType" "SalaryType" NOT NULL,
    "baseSalary" DECIMAL(14,2) NOT NULL,
    "additions" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "deductions" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "netSalary" DECIMAL(14,2) NOT NULL,
    "status" "PayslipStatus" NOT NULL DEFAULT 'UNPAID',
    "notes" TEXT,
    "paidAt" TIMESTAMPTZ(3),
    "paidMethod" TEXT,
    "paidReference" TEXT,
    "expenseId" UUID,
    "cancelledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "createdById" UUID NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Payslip_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PayslipLine" (
    "id" UUID NOT NULL,
    "payslipId" UUID NOT NULL,
    "kind" "PayslipLineKind" NOT NULL,
    "title" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PayslipLine_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmployeeDeduction_userId_active_idx" ON "EmployeeDeduction"("userId", "active");

CREATE UNIQUE INDEX "Payslip_number_key" ON "Payslip"("number");
CREATE UNIQUE INDEX "Payslip_expenseId_key" ON "Payslip"("expenseId");
CREATE INDEX "Payslip_periodMonth_status_idx" ON "Payslip"("periodMonth", "status");
CREATE INDEX "Payslip_userId_periodMonth_idx" ON "Payslip"("userId", "periodMonth");

CREATE INDEX "PayslipLine_payslipId_sortOrder_idx" ON "PayslipLine"("payslipId", "sortOrder");

ALTER TABLE "EmployeeDeduction"
  ADD CONSTRAINT "EmployeeDeduction_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Payslip"
  ADD CONSTRAINT "Payslip_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Payslip"
  ADD CONSTRAINT "Payslip_expenseId_fkey"
  FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PayslipLine"
  ADD CONSTRAINT "PayslipLine_payslipId_fkey"
  FOREIGN KEY ("payslipId") REFERENCES "Payslip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
