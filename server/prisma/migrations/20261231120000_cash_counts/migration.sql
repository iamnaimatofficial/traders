-- Cash counted by hand, note by note. Finalizing one may change cash in hand by "adjustment".
-- CreateEnum
CREATE TYPE "CashCountStatus" AS ENUM ('DRAFT', 'FINAL');

-- CreateEnum
CREATE TYPE "CashCountUse" AS ENUM ('DRAWER', 'EXTRA', 'NONE');

-- CreateTable
CREATE TABLE "CashCount" (
    "id" UUID NOT NULL,
    "status" "CashCountStatus" NOT NULL DEFAULT 'DRAFT',
    "use" "CashCountUse",
    "cashTotal" DECIMAL(14,2) NOT NULL,
    "noteCount" INTEGER NOT NULL,
    "bankAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "expectedCash" DECIMAL(14,2),
    "adjustment" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "note" TEXT,
    "countedAt" TIMESTAMP(3),
    "countedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CashCount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashCountLine" (
    "countId" UUID NOT NULL,
    "denomination" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "CashCountLine_pkey" PRIMARY KEY ("countId","denomination")
);

-- CreateIndex
CREATE INDEX "CashCount_countedAt_idx" ON "CashCount"("countedAt");

-- CreateIndex
CREATE INDEX "CashCount_updatedAt_idx" ON "CashCount"("updatedAt");

-- AddForeignKey
ALTER TABLE "CashCount" ADD CONSTRAINT "CashCount_countedById_fkey" FOREIGN KEY ("countedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashCountLine" ADD CONSTRAINT "CashCountLine_countId_fkey" FOREIGN KEY ("countId") REFERENCES "CashCount"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The Administrator and the built-in Staff role may count cash. Any other role is the
-- owner's choice, because a count can set cash in hand.
INSERT INTO "RolePermission" ("roleId", "permission")
SELECT r."id", 'cash.count' FROM "Role" r
WHERE r."slug" IN ('administrator', 'staff')
ON CONFLICT DO NOTHING;
