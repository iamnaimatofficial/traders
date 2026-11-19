-- Thermal printing: the roll in the counter's printer, and whether saving a sale opens
-- its slip. Off by default, so printing stays the A4 invoice until a shop turns it on.
CREATE TYPE "SlipPaper" AS ENUM ('OFF', 'MM80', 'MM58');

ALTER TABLE "Business" ADD COLUMN "slipPaper" "SlipPaper" NOT NULL DEFAULT 'OFF',
ADD COLUMN "slipAfterSale" BOOLEAN NOT NULL DEFAULT false;
