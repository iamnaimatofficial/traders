# Naimat Traders — Store Management System

A store management system covering sales, stock, customers, suppliers, payments and
reporting. Two self-contained applications in one repository:

```
naimat-traders/
├── client/          React + TypeScript + Vite single-page application
├── server/          Node.js + TypeScript + Express API
│   ├── prisma/      Schema, migrations and the three seeds
│   ├── src/         Application source
│   ├── scripts/     Operational scripts
│   └── tests/       Unit and integration tests
├── docs/            Architecture and delivery notes
├── deploy/          PM2, Nginx and scripts for a host install
├── docker-compose.yml   The containerised deployment (see docs/DOCKER.md)
├── render.yaml      API deployment blueprint (see docs/RENDER-VERCEL.md)
└── _archive/        Superseded prototype, retained for reference only
```

Each workspace has its own git-ignored `.env`, copied from its own
`.env.example`. Nothing secret belongs in `client/.env` — Vite inlines it into
the browser bundle.

## Delivery status

Work is delivered one phase at a time. A phase is only complete when it is
implemented, integrated, tested and verified against its acceptance criteria.

| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Repository foundation and architecture baseline | **Complete** |
| 1 | Authentication, users, business settings | **Complete** |
| 2 | Customer types, customers, categories, products, suppliers | **Complete** |
| 3 | Stock management | **Complete** |
| 4 | Sales invoices and customer credit | **Complete** |
| 5 | Payments, customer and supplier ledgers | **Complete** |
| 6 | Dashboard | **Complete** |
| 7 | Reports, PDF invoice, Excel export | **Complete** |
| 7b | Units of measure, multi-unit products, line discounts, POS sale screen | **Complete** |
| 8 | Hardening, QA and deployment | **Complete** |
| 9 | Expenses and net profit | **Complete** |
| 10 | Recovery routes and the collector's challan | **Complete** |

Every module is live. Nothing in the interface displays placeholder or sample
business data.

Stock quantities are visible on the product list but are not editable there:
every change goes through the Stock screen, which records a movement.

## Technology

**Client** — React 18, TypeScript, Vite, Tailwind CSS, React Router, TanStack
Query, React Hook Form, Zod, Lucide icons.

**Server** — Node.js, TypeScript, Express, Prisma, PostgreSQL, JWT sessions in
HTTP-only cookies, bcrypt, Pino, Helmet, Multer.

**Testing** — Vitest across both workspaces; Testing Library on the client,
Supertest against a real PostgreSQL database on the server.

## Requirements

- Node.js 20.11 or newer
- PostgreSQL 14 or newer
- npm 10 or newer

## Repository layout and dependencies

Each application owns its dependencies and its lockfile. There is no shared,
hoisted `node_modules`:

```
naimat-traders/
├── package.json          scripts only — orchestrates the two apps, ships no code
├── node_modules/         just `concurrently`
├── server/
│   ├── package.json      the API's own dependencies
│   ├── package-lock.json
│   └── node_modules/
└── client/
    ├── package.json      the web app's own dependencies
    ├── package-lock.json
    └── node_modules/
```

Hoisting into a single tree is better for disk and install time, but it means
neither folder is independently installable — deploying the API required copying
the whole repository, and a dependency belonging to one side could be resolved by
the other by accident. (That had in fact happened: the client type-checked using
`@types/node` it never declared, supplied by the server's install.)

Each folder is now a complete deployable unit:

```bash
# Deploy the API: copy server/ and .env, then
npm ci --omit=dev && npm run db:deploy && npm run build && npm run start

# Deploy the web app: copy client/, then
npm ci && npm run build      # serve client/dist as static files
```

The cost is that shared tooling (TypeScript, ESLint, Vitest) is installed twice.
That is the intended trade.

## Getting started

```bash
# 1. Install both applications (each gets its own node_modules)
npm install && npm run setup

# 2. Create the two environment files and edit the values
#    The API and the web app configure separately: nothing secret belongs in
#    client/.env, because Vite inlines it into the browser bundle.
cp server/.env.example server/.env
cp client/.env.example client/.env

# 3. Create the database role and databases
#    (one time per machine; needs the PostgreSQL superuser password)
#    Using a hosted database instead? Skip this — see "Hosted PostgreSQL" below.
PGPASSWORD=<postgres-password> npm run db:provision

# 4. Confirm the connection before anything depends on it
npm run db:check

# 5. Apply migrations
npm run db:deploy

# 6. Start the API and the web app together
npm run dev
```

### Hosted PostgreSQL (Neon, Supabase, RDS)

Paste the provider's connection string into `DATABASE_URL` and run
`npm run db:check`. Nothing else changes — skip `db:provision`, which creates a
role and databases on a local server you control.

```bash
# server/.env — the Neon dashboard string, pasted exactly as it is given
DATABASE_URL="postgresql://USER:PASSWORD@ep-something-123456-pooler.REGION.aws.neon.tech/neondb?sslmode=require&channel_binding=require"

npm run db:check      # connects, reports TLS, server version and migration state
npm run db:deploy     # creates the schema
```

Two things are handled for you, and one is worth knowing:

- **TLS** works from the pasted string. `sslmode=require` is treated as full
  certificate verification by the driver, and the provider's certificate is
  publicly trusted. It does print a deprecation notice on start-up; changing it
  to `sslmode=verify-full` is the same behaviour without the notice.
- **Migrations** cannot run over a pooled connection — they take a session
  advisory lock, and a pooler hands the next statement a different session, so
  the migration hangs rather than failing cleanly. Neon's dashboard gives you
  the pooled endpoint by default, so `prisma.config.ts` sends migrations to the
  direct one and prints a line saying it did. For any other pooler, set
  `DIRECT_DATABASE_URL` yourself.
- **`db:provision` and `db:clean` are local-only.** They call `psql` as a
  superuser and refuse any database whose name does not begin with `naimat`.

The web app runs on <http://localhost:5180> and the API on
<http://localhost:4010>. The Vite dev server proxies `/api` and `/uploads` to the
API, so the browser sees a single origin and the session cookie behaves exactly
as it will in production.

Open <http://localhost:5180> and the app will offer first-run setup, where you
create the initial administrator and the business record.

### Alternative: seed the starting data

```bash
npm run db:seed:prod
```

Creates the system roles, one administrator, the business record, and the
starting customer types, units and expense categories. Nothing else — no
customers, products, sales or stock. Idempotent, so re-running it after an
upgrade tops up whatever a newer version added and touches nothing you have
edited.

In development the administrator is `admin@naimat.local` / `ChangeMe123!`,
overridable via `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`
and `SEED_BUSINESS_NAME`.

Against `NODE_ENV=production` it is safe to run, with one difference: it will
not write the development password, which is published in this repository. Set
`SEED_ADMIN_PASSWORD` to one of your own, or leave it unset and create the
administrator through the first-run setup screen instead — the rest of the
starting data is seeded either way.

## The Windows app

On the shop's PC, double-click `install-windows-app.cmd` once. It adds a Naimat Traders program with the NT icon (Desktop, Start menu, Start with Windows) that runs the fast production build of the screens and keeps the server running from an icon by the clock. See [docs/WINDOWS_APP.md](docs/WINDOWS_APP.md).

## Scripts

Run from the repository root.

| Command | Description |
| --- | --- |
| `npm run setup` | Install dependencies in `server/` and `client/` |
| `npm run dev` | API and web app together with hot reload |
| `npm run build` | Production build of both applications |
| `npm run start` | Run the built API |
| `npm run lint` | ESLint across both applications |
| `npm run typecheck` | TypeScript, no emit |
| `npm run test` | Full test suite |
| `npm run test:unit` | Unit tests only (no database needed) |
| `npm run verify` | lint → typecheck → test → build |
| `npm run db:provision` | Create the local role and databases |
| `npm run db:check` | Connect using `DATABASE_URL` and report what it found |
| `npm run db:migrate` | Create and apply a migration in development |
| `npm run db:deploy` | Apply pending migrations (no shadow database needed) |
| `npm run db:status` | Show which migrations are applied |
| `npm run db:seed:prod` | Starting data only: roles, an administrator, business settings, reference data |
| `npm run db:seed:products` | Optional sample product catalogue, at zero stock |
| `npm run db:seed:dev` | Fabricated customers, sales, payments and stock for manual testing |
| `npm run db:clean` | Empty the local databases (see below) |

The two applications are separate packages, not npm workspaces, so `-w` does
not address them. To run a script that only one side defines, use `--prefix`:
`npm --prefix server run db:studio`.

## Resetting and seeding local data

```bash
# Empty both local databases, keeping the schema and migration history
npm run db:clean -- --yes

# Only one of them
npm run db:clean -- --dev-only --yes
npm run db:clean -- --test-only --yes

# Drop and recreate from nothing (needs the superuser password)
PGPASSWORD=<postgres-password> npm run db:clean -- --drop --yes
npm run db:migrate

# Load demo data: users, catalogue, stock, sales, payments and ledgers
npm run db:seed:dev
npm run db:seed:dev -- --force    # replace whatever is already there
```

### The three seeds, and why they are separate

| Seed | Writes | Run it when |
| --- | --- | --- |
| `db:seed:prod` | Roles, one administrator, business settings, customer types, units, expense categories | Setting up any installation, including a live one |
| `db:seed:products` | A sample product catalogue, at **zero stock** | You want a catalogue to start from rather than typing one |
| `db:seed:dev` | Customers, suppliers, products, stock movements, sales, payments, expenses | You want every screen populated for manual testing |

The split exists because only the first is data a real shop should keep. A
customer, a sale or a stock level that nobody actually recorded still reaches
the dashboard, the profit report and the recovery challan, and once it is mixed
in with real trade there is no way to tell which figures were invented. So the
production seed writes none of it, and everything fabricated lives in
`db:seed:dev`, which refuses to run against `NODE_ENV=production`.

`db:seed:products` sits between the two: the catalogue is a starting point a
shop might genuinely want, so it is offered — but it deliberately creates **no
opening stock**, because a quantity no delivery justified is exactly the kind of
invented figure the split is there to prevent. Record the real quantities
through Stock → Record movement.

`db:clean` refuses to run when `NODE_ENV=production`, refuses any database whose
name does not begin with `naimat`, and asks for confirmation unless `--yes` is
given. It also removes uploaded logos and product images, whose rows no longer
exist — pass `--keep-uploads` to leave them.

`db:seed:dev` builds its data by calling the same services the API calls, so a
seeded sale genuinely deducts stock, writes movements and posts ledger entries.
Every figure on every screen therefore reconciles the way a real one would. It
refuses to run against a database that already holds business records unless
`--force` is passed, and never runs in production.

After seeding, sign in as:

| Role | Email | Password |
| --- | --- | --- |
| Administrator | `admin@naimat.local` | `ChangeMe123!` |
| Staff | `sara@naimat.local` | `ChangeMe123!` |
| Order Booker | `imran@naimat.local` | `ChangeMe123!` |

`docs/LOCAL-DATABASE.md` covers the full workflow, including what the demo data
contains and why each guard exists.

## Environment

All configuration lives in a single `.env` at the repository root, shared by both
workspaces. `.env.example` documents every variable; the API validates them at
startup and refuses to boot on invalid configuration rather than failing later
inside a request.

Only variables prefixed `VITE_` reach the browser bundle. Never put a secret
behind that prefix.

In production the API additionally refuses to start unless `COOKIE_SECURE=true`,
`APP_ORIGIN` uses HTTPS, and `JWT_SECRET` no longer contains placeholder text.

### The shop's name

One build can carry any shop's name. Every value is optional; unset, the app says
"Naimat Traders" as it always has.

| Variable | Where | What it sets |
| --- | --- | --- |
| `APP_NAME` | `server/.env` | The name a new install starts with, the device name WhatsApp lists, and the "creator" of exported PDFs and Excel files (2–60 characters) |
| `VITE_APP_NAME` | `client/.env` | The browser tab, the sign-in and first-run screens, and the sidebar until the Business name has loaded (up to 60 characters) |
| `VITE_APP_SHORT_NAME` | `client/.env` | The letters in the sidebar tile and start-up screen, up to 4; unset, the initials of the name |
| `VITE_APP_TAGLINE` | `client/.env` | The line under the name on the sign-in screen and in the tab title |

The API and the web app are built and deployed separately, so set the name in
both files. With Docker, set `APP_NAME`, `APP_SHORT_NAME` and `APP_TAGLINE` once
in `.env.docker`; Compose passes them to both containers. The `VITE_` values are
compiled in, so changing one means rebuilding the web app.

Once someone has signed in, the sidebar and every printed document use the
Business name saved in Settings → Business. The environment names only cover
what cannot ask the database. The favicon, app icons and logo are image files;
replace those in `client/public` and `client/assets` for a different shop.

## Deployment

Four supported paths. Pick one; they are alternatives, not layers.

**Render + Vercel** — `docs/RENDER-VERCEL.md`. The API on Render, the web app on
Vercel, with Vercel rewriting `/api` and `/uploads` through to Render so the
browser sees a single origin. That rewrite is what keeps the `SameSite=Lax`
session cookie working; two separate hostnames would break sign-in outright.
The pieces are `render.yaml` at the root and `client/vercel.json`.

**Vercel, both halves** — `docs/VERCEL-BACKEND.md`. The same split, with the
API as a serverless function instead of a Render service, so one platform
hosts everything. It needs `STORAGE_DRIVER=readonly`, because a serverless
filesystem is discarded between requests: uploads are refused with an
explanation and documents print the logo committed at `server/assets/logo.png`.
The pieces are `server/vercel.json` and `server/api/index.js`.

**Docker** — `docs/DOCKER.md`. One `docker compose up` brings up PostgreSQL, the
API, the web app and a TLS certificate that renews itself. This is the shorter
route, and the one to use on a Hostinger VPS (their shared and cloud plans run
PHP from a managed web root and cannot host this application at all).

```bash
cp .env.docker.example .env.docker    # then edit it
docker compose --env-file .env.docker up -d --build
```

| File | Purpose |
| --- | --- |
| `docker-compose.yml` | The whole stack: database, migrations, API, proxy, certificate renewal |
| `server/Dockerfile` | API image, plus the one-shot migration image |
| `client/Dockerfile` | The SPA and the nginx reverse proxy in front of it |
| `client/docker/` | Site config, and the entrypoint that picks HTTP or HTTPS |
| `.env.docker.example` | Every variable a containerised deployment needs |

**Pictures in Cloudflare R2** — `docs/R2-STORAGE.md`. Optional, for any of the
above: product pictures and the logo are kept in an R2 bucket instead of on the
server's disk (`STORAGE_DRIVER=r2`), and a separate command moves the pictures
already on disk, as a dry run first. Nothing changes until you switch it on.

**Directly on a host** — `docs/DEPLOYMENT.md` is the runbook: one Linux host
with PostgreSQL, the API under PM2 and Nginx serving the web app and proxying
`/api`. The pieces live in `deploy/`:

| File | Purpose |
| --- | --- |
| `deploy/ecosystem.config.cjs` | PM2 process definition for the API |
| `deploy/nginx/naimat-traders.conf` | Nginx site: static SPA, `/api` and `/uploads` proxy, security headers |
| `deploy/deploy.sh` | Backup → pull → build → migrate → reload → smoke check |
| `deploy/backup-database.sh` | Nightly `pg_dump` with rotation |
| `server/scripts/smoke.mjs` | Post-deploy check: liveness, readiness, auth boundary, SPA |

```bash
npm run audit             # fail on high-severity advisories in production dependencies
npm run smoke             # SMOKE_ORIGIN=https://shop.example.com npm run smoke
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, tests, build and the
audit for both applications on every push and pull request, with the server's
integration suite against a PostgreSQL service.

## Testing

```bash
npm run test              # everything
npm run test:unit         # unit tests only — no database required
npm run test:integration  # server suites, against a real database
```

Server integration tests run against the database named in `TEST_DATABASE_URL`,
which they migrate and truncate between cases — it must never point at a database
holding real data. When that database is unreachable the integration suites skip
with an explicit reason printed to the console, so a green run is never mistaken
for a verified one.

## Conventions

- **Backend is the source of truth.** The client validates for fast feedback;
  the server validates every request independently and its verdict decides
  whether anything is written.
- **Thin controllers.** Controllers read validated input, call a service and
  shape a response. Business rules live in services.
- **Atomic writes.** Any operation touching several financial or inventory
  records runs inside a single database transaction.
- **Transactions are the audit trail.** Balances and stock levels are always
  reproducible from their transaction history; cached columns exist for read
  performance only.
- **Deactivate, don't delete.** Records referenced by history are marked
  inactive so invoices, ledgers and stock movements stay traceable.
- **Authorise on permissions, never on role names.** Permissions are defined in
  code because a route has to check them; roles are rows, so a business can name
  its own jobs. No route, screen or navigation entry names a role.
- **Decimal money.** Amounts use `Decimal(14,2)` and quantities `Decimal(14,3)`.
  Floating-point arithmetic is never used for persisted values.
- **One response shape.** Success is `{ data, meta? }`; failure is
  `{ error: { code, message, details? } }`.

`docs/ARCHITECTURE.md` covers the module layout and the reasoning behind these
choices in more detail.

## The `_archive/` directory

`_archive/codex-prototype/` holds an earlier breadth-first prototype that
scaffolded all eight phases thinly on a different stack (Next.js on Cloudflare
Workers). It is excluded from the build, lint and test runs and was kept only as
a reference while the remaining phases were implemented. All phases are now
complete, so it can be deleted whenever convenient.
