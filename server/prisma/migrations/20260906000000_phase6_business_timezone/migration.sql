-- Phase 6 — dashboard.
--
-- Timestamps are stored as UTC instants, so "today's sales" is meaningless until
-- something says which zone the day belongs to. Without this the figure would
-- follow the server's clock: a shop trading in Karachi on a server set to UTC
-- would see every sale before 05:00 local counted on the previous day.
--
-- Defaulted rather than nullable so the value is always present and the
-- aggregation queries never have to branch. Editable in Business settings.
ALTER TABLE "Business" ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'Asia/Karachi';
