# Phase 8 notes — hardening, QA and deployment

The last phase adds no features. It makes what exists safe to run unattended
and repeatable to ship.

## Hardening: what was already there, and what was added

Most of the hardening was built in from Phase 1 rather than bolted on here:
HTTP-only `SameSite=Lax` session cookies with a revocation counter, helmet,
CORS pinned to one origin, JSON and upload size limits, a single error handler
that never leaks stack traces or database messages, production boot guards for
insecure cookies, a non-HTTPS origin and a placeholder secret, an
in-process rate limit on failed sign-ins, and uploads served read-only under
server-generated names. Phase 8 audited that list against the deployment
shape and added the gaps:

- **A ceiling on all API traffic per IP** (`API_RATE_LIMIT_MAX`, default 600
  per 15 minutes). The sign-in limiter stops credential guessing; this one
  stops a runaway script from turning a single-process server into a denial
  of service. Health probes are mounted before it, so an uptime monitor can
  neither be counted against it nor blocked by it.
- **Socket timeouts.** Node's keep-alive is set longer than Nginx's so the
  proxy never reuses a connection the API has just closed (the classic cause
  of sporadic 502s), and headers and whole requests are bounded so a stalled
  client cannot hold a slot forever.
- **A liveness probe** (`/api/health/live`) separate from readiness
  (`/api/health`). Liveness has no database round trip, so a process manager
  restarting on failure cannot be driven into a restart loop by a database
  outage — that is what readiness is for.
- **SPA security headers** belong to Nginx, since the API never serves HTML.
  The shipped site config sets a Content Security Policy that allows `blob:`
  frames and images for exactly one reason: the invoice print preview shows
  the server-rendered PDF from an object URL.

Production dependencies on both sides audit clean; `npm run audit` fails on
any high-severity advisory and CI runs it on every push.

## QA

- **CI** (`.github/workflows/ci.yml`) runs two jobs, one per deployable unit,
  each doing lint, typecheck, tests, build and audit. The server job runs the
  integration suite against a real PostgreSQL service; the suite migrates and
  truncates the database itself.
- **A smoke check** (`server/scripts/smoke.mjs`) proves after a deploy that
  the process is up, the database is reachable, the auth boundary holds, the
  first-run check answers, and the web app is served with its headers. It
  needs no credentials, so it runs from the deploy script and can run from
  cron.
- The suites stand at 252 server unit tests, 325 server integration tests and
  182 client tests, all green.

## Deployment

`deploy/` holds the pieces and `docs/DEPLOYMENT.md` the runbook:

- `ecosystem.config.cjs` — PM2, one instance on purpose: the rate limiters and
  the invoice-number row lock are correct for a single process and would need
  a shared store before a cluster was safe.
- `nginx/naimat-traders.conf` — one origin serving the static SPA and
  proxying `/api` and `/uploads`; immutable caching for hashed assets, none
  for `index.html`.
- `deploy.sh` — backup, pull, build, migrate, reload, rebuild the SPA, smoke
  check, stopping at the first failure.
- `backup-database.sh` — nightly `pg_dump` with rotation. Migrations are
  forward-only, so the backup taken at the start of every deploy *is* the
  rollback.

## Left for the operator

- Delete `_archive/codex-prototype/` — the README has always said it goes
  once Phase 8 is complete. It was not removed here because deleting
  someone else's reference material is their call.
- Copy backups off the host and rehearse a restore once.
