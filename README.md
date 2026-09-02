# Naimat Traders — Store Management System

A store management system covering sales, stock, customers, suppliers, payments and
reporting. Built as two workspaces in one repository:

```
naimat-traders/
├── client/          React + TypeScript + Vite single-page application
├── server/          Node.js + TypeScript + Express API
│   ├── prisma/      Schema, migrations and seed
│   ├── src/         Application source
│   ├── scripts/     Operational scripts
│   └── tests/       Unit and integration tests
├── docs/            Architecture and delivery notes
├── _archive/        Superseded prototype, retained for reference only
└── .env             Shared environment (git-ignored; copy from .env.example)
```

## Delivery status

Work is delivered one phase at a time. A phase is only complete when it is
implemented, integrated, tested and verified against its acceptance criteria.

| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Repository foundation and architecture baseline | **Complete** |
| 1 | Authentication, users, business settings | **Complete** |
| 2 | Customer types, customers, categories, products, suppliers | **Complete** |
| 3 | Stock management | Not started |
| 4 | Sales invoices and customer credit | Not started |
| 5 | Payments, customer and supplier ledgers | Not started |
| 6 | Dashboard | Not started |
| 7 | Reports, PDF invoice, Excel export | Not started |
| 8 | Hardening, QA and deployment | Not started |

Modules from later phases appear in the sidebar marked "Soon" and are not
clickable. Nothing in the interface displays placeholder or sample business data.

Stock quantities are visible on the product list but are not editable there:
changing stock requires a recorded movement, which arrives with Phase 3.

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

## Getting started

```bash
# 1. Install dependencies for both workspaces
npm install

# 2. Create your environment file and edit the values
cp .env.example .env

# 3. Create the database role and databases
#    (one time per machine; needs the PostgreSQL superuser password)
PGPASSWORD=<postgres-password> npm run db:provision

# 4. Apply migrations
npm run db:migrate

# 5. Start the API and the web app together
npm run dev
```

The web app runs on <http://localhost:5173> and the API on
<http://localhost:4000>. The Vite dev server proxies `/api` and `/uploads` to the
API, so the browser sees a single origin and the session cookie behaves exactly
as it will in production.

Open <http://localhost:5173> and the app will offer first-run setup, where you
create the initial administrator and the business record.

### Alternative: seed a development administrator

```bash
npm run db:seed
```

Creates one administrator (`admin@naimat.local` / `ChangeMe123!` unless
overridden via `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`) and
the business record — nothing else. It refuses to run against
`NODE_ENV=production`; use the first-run setup screen there instead.

## Scripts

Run from the repository root.

| Command | Description |
| --- | --- |
| `npm run dev` | API and web app together with hot reload |
| `npm run build` | Production build of both workspaces |
| `npm run start` | Run the built API |
| `npm run lint` | ESLint across both workspaces |
| `npm run typecheck` | TypeScript, no emit |
| `npm run test` | Full test suite |
| `npm run test:unit` | Unit tests only (no database needed) |
| `npm run verify` | lint → typecheck → test → build |
| `npm run db:provision` | Create the local role and databases |
| `npm run db:migrate` | Create and apply a migration in development |
| `npm run db:deploy` | Apply pending migrations (production) |
| `npm run db:seed` | Create the first administrator and business record |

Workspace-scoped commands take `-w server` or `-w client`, for example
`npm run test:integration -w server`.

## Environment

All configuration lives in a single `.env` at the repository root, shared by both
workspaces. `.env.example` documents every variable; the API validates them at
startup and refuses to boot on invalid configuration rather than failing later
inside a request.

Only variables prefixed `VITE_` reach the browser bundle. Never put a secret
behind that prefix.

In production the API additionally refuses to start unless `COOKIE_SECURE=true`,
`APP_ORIGIN` uses HTTPS, and `JWT_SECRET` no longer contains placeholder text.

## Testing

```bash
npm run test              # everything
npm run test:unit         # unit tests only — no database required
npm run test:integration -w server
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
- **Decimal money.** Amounts use `Decimal(14,2)` and quantities `Decimal(14,3)`.
  Floating-point arithmetic is never used for persisted values.
- **One response shape.** Success is `{ data, meta? }`; failure is
  `{ error: { code, message, details? } }`.

`docs/ARCHITECTURE.md` covers the module layout and the reasoning behind these
choices in more detail.

## The `_archive/` directory

`_archive/codex-prototype/` holds an earlier breadth-first prototype that
scaffolded all eight phases thinly on a different stack (Next.js on Cloudflare
Workers). It is excluded from the build, lint and test runs and is kept only as a
reference while the remaining phases are implemented properly. It can be deleted
once Phase 7 is complete.
