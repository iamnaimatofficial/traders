# Local database workflow

Everything below targets a developer machine. None of it will run when
`NODE_ENV=production`.

## One-time setup

```bash
# 1. Create the application role and both databases.
#    Needs the PostgreSQL superuser password; it is never stored.
PGPASSWORD=<postgres-password> npm run db:provision

# 2. Create the schema. db:deploy applies what is committed and never prompts.
npm run db:deploy

# 3. Load data to work with (see below for the two options).
npm run db:seed:dev
```

`db:provision` reads `DATABASE_URL` and `TEST_DATABASE_URL` from `.env`, creates
the role named in them, creates both databases, and synchronises the role's
password with the one in `.env` if the role already exists.

## Seeding

Three seeds, for three different purposes. They are separate because only the
first writes data a real shop should keep — an invented customer, sale or stock
level still reaches the dashboard, the profit report and the recovery challan,
and once it is mixed in with real trade nothing distinguishes it.

| Command | Creates | Use when |
| --- | --- | --- |
| `npm run db:seed:prod` | System roles, one administrator, the business record, customer types, units, expense categories. Nothing else. | Setting up any installation, including a live one. |
| `npm run db:seed:products` | A sample product catalogue at **zero stock**. | You want a catalogue to start from rather than typing one. |
| `npm run db:seed:dev` | Users, catalogue, stock, customers, suppliers, sales, payments and ledger entries. | You want to see every screen populated. |

`db:seed:prod` is idempotent and safe against a live database: every step skips
what already exists, so re-running it after an upgrade tops up whatever a newer
version added and touches nothing that has been edited. In production it will
not write the development password — set `SEED_ADMIN_PASSWORD`, or leave it
unset and create the administrator through the first-run setup screen.

`db:seed:products` deliberately creates no opening stock. A quantity no delivery
justified is exactly the kind of invented figure this split exists to prevent;
record the real quantities through Stock → Record movement.

```bash
npm run db:seed:dev             # refuses if business records already exist
npm run db:seed:dev -- --force  # clears them first, then seeds
```

The demo seed creates its data by calling the same services the API calls —
`createProduct`, `recordManualMovement`, `createInvoice`, `recordPayment`,
`createAdjustment`. A seeded sale therefore genuinely deducts stock, writes
movement records and posts ledger entries, so every figure on every screen
reconciles the way a real one would. Nothing is inserted directly into a table
to make a number look right.

It refuses to run against a database that already holds customers or invoices
unless `--force` is given, so it can never silently double a real shop's
figures.

### What the demo data contains

- **9 products** across 4 categories, deliberately including one at low stock
  (Cooking Oil) and one at zero (Dishwash Liquid), so the low-stock and
  out-of-stock states are visible without constructing them.
- **5 customers**, two carrying an opening balance, one with no credit limit.
- **3 suppliers**, two carrying an opening payable.
- **8 invoices** spread over the last twelve days — fully paid, part paid and
  pure credit — recorded alternately by the administrator and the staff user.
- **Payments** on both sides of the book, and **ledger adjustments** including a
  supplier charge for goods received on credit.

### Sign-in details after seeding

| Role | Email | Password |
| --- | --- | --- |
| Administrator | `admin@naimat.local` | `ChangeMe123!` |
| Staff | `sara@naimat.local` | `ChangeMe123!` |
| Order Booker | `imran@naimat.local` | `ChangeMe123!` |

Override with `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME` and
`SEED_BUSINESS_NAME` for `db:seed:prod`.

## Cleaning

```bash
# Empty both databases, keeping the schema and migration history.
npm run db:clean -- --yes

# Only one of them.
npm run db:clean -- --dev-only --yes
npm run db:clean -- --test-only --yes

# Drop and recreate from nothing. Needs the superuser password, and the
# schema has to be rebuilt afterwards.
PGPASSWORD=<postgres-password> npm run db:clean -- --drop --yes
npm run db:deploy

# Leave uploaded logos and product images in place.
npm run db:clean -- --yes --keep-uploads
```

Without `--yes` the script prints what it is about to destroy and waits for you
to type `yes`.

**The guards, and why they are there.** This script exists to destroy data, so:

- it refuses to run when `NODE_ENV=production`;
- it refuses any database whose name does not begin with `naimat`, which stops a
  mistyped `DATABASE_URL` from truncating something else;
- `--drop` additionally requires the superuser password, because only that mode
  can remove a database rather than empty it;
- truncation deliberately leaves `_prisma_migrations` alone, so the schema stays
  valid and migrations are not re-applied on the next start;
- uploaded files are removed by default, because the rows that referenced them
  are gone.

## Typical loops

**Start over completely:**

```bash
npm run db:clean -- --yes
npm run db:seed:dev
```

**Rebuild after changing the schema:**

```bash
PGPASSWORD=<postgres-password> npm run db:clean -- --drop --yes
npm run db:deploy
npm run db:seed:dev
```

**Before a demo or a manual test pass:**

```bash
npm run db:seed:dev -- --force
npm run dev
```

## Tests and the test database

Integration tests use `TEST_DATABASE_URL`, never `DATABASE_URL`. The harness
applies migrations itself and truncates between cases, so the test database does
not need seeding and its contents are never worth keeping.

```bash
npm run test:integration -w server
```

Run only one integration suite at a time. Several concurrent runs share the one
test database and truncate each other's rows mid-test, which produces failures
that have nothing to do with the code.

If the test database is unreachable, the integration suites **skip** with a
printed reason rather than passing quietly — a green run is never mistaken for a
verified one.

## Troubleshooting

### `Environment variable not found: DATABASE_URL`

Two different causes, and the message is the same for both.

**There is no `.env`.** It is git-ignored, so it never arrives with a clone or
a copy of the folder. Create it:

```bash
cp .env.example .env
```

**The Prisma CLI could not find it.** The application loads the root `.env`
itself, but the Prisma CLI is a separate process that walks up from its own
working directory — which is `server/` when npm runs it with `-w server`.
Every Prisma script therefore goes through `server/scripts/with-env.mjs`,
which loads the root file first. If you invoke `prisma` directly, either run it
from the repository root or use that wrapper:

```bash
node server/scripts/with-env.mjs prisma migrate status
```

### `permission denied to create database`

`prisma migrate dev` builds a temporary shadow database to diff the schema
against, so the application role needs `CREATEDB`. `npm run db:provision`
grants it; re-run that script if the role predates this change.

Applying existing migrations does not need it:

```bash
npm run db:deploy      # apply what is already committed
npm run db:migrate     # create a new migration (needs CREATEDB)
```

### `db:migrate` appears to hang

It is waiting for you. `prisma migrate dev` is **interactive** — it prompts for
a migration name, and for confirmation if it thinks the database has drifted.
Run from a script, a CI job or a background shell it has no stdin to read, so it
sits there forever.

Use the right command for the job:

| Goal | Command | Prompts? |
| --- | --- | --- |
| Apply migrations that are already committed | `npm run db:deploy` | No |
| Check what is applied | `npm run db:status` | No |
| Author a new migration after changing the schema | `npm run db:migrate` | **Yes** |

Only the last one belongs in an interactive terminal.
