-- Recovery engine: the recovery rules, how a customer is addressed and whether their
-- reminders are on hold, the message language and signature, thank-yous, and the
-- columns the log needs to show a ladder step and rotate wording.
--
-- Additive, and everything defaults to the old behaviour: nothing is paused, nothing
-- is sent automatically, and existing messages and customers keep their values.

-- Added on its own: Postgres does not let a new enum value be used in the transaction
-- that adds it, and nothing below uses it.
ALTER TYPE "WhatsAppMessageKind" ADD VALUE 'THANKS';

CREATE TYPE "MessageLanguage" AS ENUM ('ROMAN_URDU', 'URDU');

ALTER TABLE "Customer"
  ADD COLUMN "addressAs" TEXT,
  ADD COLUMN "remindersPaused" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "remindersResumedAt" TIMESTAMPTZ(3);

ALTER TABLE "WhatsAppSettings"
  ADD COLUMN "messageLanguage" "MessageLanguage" NOT NULL DEFAULT 'ROMAN_URDU',
  ADD COLUMN "senderName" TEXT,
  ADD COLUMN "autoSendThankYou" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "autoSendThankYouSince" TIMESTAMPTZ(3);

-- paymentId is deliberately not a foreign key, so the log survives anything that
-- later happens to the payment.
ALTER TABLE "WhatsAppMessage"
  ADD COLUMN "reminderStep" INTEGER,
  ADD COLUMN "paymentId" UUID,
  ADD COLUMN "templateGroup" TEXT;

CREATE INDEX "WhatsAppMessage_customerId_templateGroup_idx" ON "WhatsAppMessage"("customerId", "templateGroup");

CREATE TABLE "RecoverySettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "agreedDays" INTEGER NOT NULL DEFAULT 7,
    "reminder2Day" INTEGER NOT NULL DEFAULT 15,
    "repeatEveryDays" INTEGER NOT NULL DEFAULT 4,
    "maxReminders" INTEGER NOT NULL DEFAULT 6,
    "warningDay" INTEGER NOT NULL DEFAULT 21,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedByName" TEXT,

    CONSTRAINT "RecoverySettings_pkey" PRIMARY KEY ("id")
);
