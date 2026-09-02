# Local database workflow

Everything below targets a developer machine. None of it will run when
`NODE_ENV=production`.

## One-time setup

```bash
# 1. Create the application role and both databases.
#    Needs the PostgreSQL superuser password; it is never stored.
PGPASSWORD=<postgres-password> npm run db:provision

# 2. Create the schema.
npm run db:migrate

# 3. Load data to work with (see below for the two options).
npm run db:seed:demo
```

`db:provision` reads `DATABASE_URL` and `TEST_DATABASE_URL` from `.env`, creates
the role named in them, creates both databases, and synchronises the role's
password with the one in `.env` if the role already exists.

## Seeding

Two seeds, for two different purposes.

| Command | Creates | Use when |
| --- | --- | --- |
| `npm run db:seed` | One administrator and the business record. Nothing else. | You want an empty system to enter your own data into. |
| `npm run db:seed:demo` | Users, catalogue, stock, customers, suppliers, sales, payments and ledger entries. | You want to see every screen populated. |

```bash
npm run db:seed:demo             # refuses if business records already exist
npm run db:seed:demo -- --force  # clears them first, then seeds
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

Override with `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` and `SEED_ADMIN_NAME`
for `db:seed`.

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
npm run db:migrate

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
npm run db:seed:demo
```

**Rebuild after changing the schema:**

```bash
PGPASSWORD=<postgres-password> npm run db:clean -- --drop --yes
npm run db:migrate
npm run db:seed:demo
```

**Before a demo or a manual test pass:**

```bash
npm run db:seed:demo -- --force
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
