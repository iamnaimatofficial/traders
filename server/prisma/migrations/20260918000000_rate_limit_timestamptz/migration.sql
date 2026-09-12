-- Make the rate-limit window an absolute instant.
--
-- `expiresAt` was created as `timestamp` (no zone), which is right for every
-- other date in this schema because those are only ever read back through the
-- application. This one is different: the limiter compares it against the
-- database's own clock — `expiresAt <= NOW()` — and a zoneless timestamp has to
-- be resolved into a zone before it can be compared to a `timestamptz`.
-- Postgres uses the session's TimeZone for that. On a server set to anything
-- but UTC the stored UTC instant is then read as local wall-clock time, so a
-- window that closed a second ago can look hours away. Windows never expire,
-- counts climb for ever, and a client that once tripped the limit is locked out
-- until someone deletes the row by hand.
--
-- The existing values are UTC instants written by the application, so
-- `AT TIME ZONE 'UTC'` reinterprets them without moving them.
ALTER TABLE "RateLimit"
  ALTER COLUMN "expiresAt" TYPE TIMESTAMPTZ(3) USING "expiresAt" AT TIME ZONE 'UTC';
