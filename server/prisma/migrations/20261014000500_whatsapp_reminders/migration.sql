-- Scheduled balance reminders, and the per-customer "don't message" flag.
--
-- Additive, and everything defaults to the old behaviour: reminders are off, no
-- customer is opted out, and existing messages keep priority 0.

CREATE TYPE "WhatsAppReminderFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

ALTER TABLE "Customer" ADD COLUMN "whatsappOptOut" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "WhatsAppMessage"
  ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "withStatement" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "WhatsAppSettings"
  ADD COLUMN "remindersEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "reminderFrequency" "WhatsAppReminderFrequency" NOT NULL DEFAULT 'WEEKLY',
  ADD COLUMN "reminderWeekday" INTEGER NOT NULL DEFAULT 6,
  ADD COLUMN "reminderMonthDay" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "remindersSince" TIMESTAMPTZ(3);
