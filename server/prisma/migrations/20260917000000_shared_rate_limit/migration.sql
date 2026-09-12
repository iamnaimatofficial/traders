-- A rate-limit counter every instance of the API can see.
--
-- The limiters counted in process memory before this, which is correct for one
-- process and quietly wrong for more than one: "ten failed sign-ins" became ten
-- per instance, so an attacker spreading attempts across instances had as many
-- attempts as they wanted. Moving the count into the database makes the limit
-- mean one thing again, whatever the platform decides to run.

CREATE TABLE "RateLimit" (
  "key"       TEXT         NOT NULL,
  "count"     INTEGER      NOT NULL DEFAULT 1,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RateLimit_pkey" PRIMARY KEY ("key")
);

-- Supports the occasional sweep of rows whose window has passed and whose
-- client never came back. Without it that sweep is a sequential scan over every
-- client the API has ever seen.
CREATE INDEX "RateLimit_expiresAt_idx" ON "RateLimit"("expiresAt");
