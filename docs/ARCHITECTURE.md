# Architecture

Reference for anyone extending Naimat Traders. It records the decisions behind
the structure rather than restating what the code already says.

## Shape of the system

```
Browser
   │  HTTPS, same origin
   ▼
Nginx  ──── static files ───▶  client/dist
   │
   └──── /api, /uploads ───▶  Express (PM2)
                                  │
                                  ▼
                             PostgreSQL
```

One server, one process, one database. The client and the API share an origin in
both development (Vite dev proxy) and production (Nginx reverse proxy), which is
what lets the session live in a `SameSite=Lax` HTTP-only cookie with no CORS
credentials dance.

## Server layout

```
server/src/
├── app.ts                    Express assembly; no listen(), so tests can drive it
├── server.ts                 Process lifecycle: boot checks, signals, shutdown
├── config/
│   ├── env.ts                Loads and validates environment; throws on invalid
│   ├── logger.ts             Pino, with sensitive fields redacted centrally
│   └── prisma.ts             The single PrismaClient for the process
├── middleware/
│   ├── authenticate.ts       Session verification and role authorisation
│   ├── error-handler.ts      The only place that maps errors to HTTP
│   ├── rate-limit.ts         Credential-endpoint throttling
│   └── validate.ts           Zod request validation
├── modules/<domain>/
│   ├── *.routes.ts           Path, middleware chain, schema — no logic
│   ├── *.controller.ts       Validated input → service → response
│   ├── *.service.ts          Business rules and transactions
│   └── *.schema.ts           Zod schemas, shared with error messages
└── utils/
    ├── app-error.ts          Error model thrown by services
    └── http.ts               Response envelope and async handler
```

A request flows in exactly one direction:

```
route → validate → authenticate → authorize → controller → service → Prisma
```

Anything that reads or writes the database sits in a service. Controllers never
call Prisma; that rule is what keeps transactional logic in one place as invoices,
stock and ledgers arrive in later phases.

## Client layout

```
client/src/
├── app/                      Router, providers, error boundary, query client
├── components/
│   ├── app-shell.tsx         Authenticated layout and navigation
│   └── ui/                   Design primitives (button, field, card, dialog, states)
├── features/<domain>/
│   ├── *.api.ts              Typed calls and query keys
│   ├── *.schema.ts           Form schemas mirroring the server's rules
│   └── *.tsx                 Screens and dialogs
├── lib/                      API client, formatting, shared hooks
└── test/                     Render helper and fetch stub
```

Server state is owned by TanStack Query. There is no Redux and no duplicated
client store: the signed-in user, business settings and user list are cached
queries, invalidated by the mutations that change them.

## Key decisions

### Sessions are stateless JWTs with a revocation counter

The session is a JWT in an HTTP-only cookie, so client JavaScript cannot read it.
Statelessness alone would mean a deactivated user keeps access until their token
expires, so `User.tokenVersion` is embedded in the payload and compared against
the database on every authenticated request. Incrementing that column — on
password change, role change or deactivation — invalidates every outstanding
session for that user immediately, without a server-side session store.

`authenticate` re-reads the user rather than trusting the role in the token. For a
single-store system the extra indexed lookup is negligible and it means a
demotion takes effect on the next request.

### The error handler is the only place that decides HTTP

Services throw `AppError`; Zod throws `ZodError`; Prisma throws its own errors.
All of them funnel through one middleware that maps them to a status, a stable
machine-readable `code` and a message written for end users. Database messages
never reach the client: a unique-constraint violation becomes "A record with these
details already exists", not the column name.

This is why the client's `ApiError` can be trusted to carry `fieldErrors` that map
straight back onto form inputs.

### Validation happens twice, deliberately

The client validates with Zod through React Hook Form so a user gets immediate
feedback. The server validates the same request with its own Zod schema before any
service runs. The messages are kept identical so the experience is consistent,
but the server's copy is the one that decides. `useServerErrors` maps a server
rejection back onto the originating inputs, and anything unmatched becomes a
form-level banner — a rejection is never silently swallowed.

### Money and quantities are decimals

Money is `Decimal(14,2)` and quantities are `Decimal(14,3)` in PostgreSQL, handled
as `Prisma.Decimal` in the server. Decimals are serialised to JSON as **strings**,
because a JSON number cannot represent them exactly. The client formats those
strings for display and never recomputes a persisted total. An ESLint rule
rejects `Math.round` in server code to keep float arithmetic out of money paths.

### Storage is abstracted

Business services hand a buffer to `storeFile` and receive a public URL back. The
MVP writes to local disk under `UPLOAD_DIR`; replacing that with object storage
later touches only `storage.service.ts`. Filenames are server-generated UUIDs,
every resolved path is checked to be inside its bucket, and uploads are buffered
in memory so no request ever writes to a path derived from client input.

### Fail fast at boot

`server.ts` validates configuration, connects to the database and prepares the
upload directories before listening. In production it additionally refuses to
start with an insecure cookie setting, a non-HTTPS origin or a placeholder JWT
secret. A failed start is visible in PM2; a process that starts and then serves
broken requests is not.

## Data model conventions

- UUID primary keys, safe to expose in URLs.
- `createdAt` / `updatedAt` on every mutable record.
- `active` flags instead of destructive deletes.
- Every stock and balance change produces a transaction row. `Product.currentStock`,
  `customer.credit` and `supplier.credit` are caches that must always be
  reconcilable from `StockTransaction`, `CustomerTransaction` and
  `SupplierTransaction`.
- Foreign keys use `onDelete: Restrict` for anything history depends on.

The schema already declares the models for later phases (products, invoices,
ledgers, payments). They are created by the initial migration but carry no
application code until their phase is implemented — a table with no service
behind it is inert, whereas re-shaping the schema every phase would churn
migrations for no benefit.

## Testing strategy

**Unit tests** cover pure logic and boundaries that need no database: schemas,
password hashing, session tokens, the storage service, the error handler and the
full Express wiring (routing, auth boundary, security headers, upload traversal).
They run anywhere.

**Integration tests** drive the real Express app with Supertest against a real
PostgreSQL database. Mocking Prisma would prove nothing about transactions,
constraints or cascades, which is exactly what needs proving. They migrate and
truncate `TEST_DATABASE_URL` between cases and skip with a printed reason when
that database is unreachable.

**Client tests** render real screens with Testing Library against a fetch stub
that fails loudly on any request the test did not declare, so an unnoticed extra
call cannot hide behind a green run.

## Extending the system

When adding a module in a later phase:

1. Confirm the Prisma models and add a migration for any change.
2. Create `modules/<domain>/` with routes, controller, service and schema.
3. Put every multi-record write inside `prisma.$transaction`.
4. Register the router in `app.ts` under `/api`.
5. Add the feature folder under `client/src/features/<domain>/`.
6. Flip the sidebar entry in `app-shell.tsx` from `available: false` to `true`.
7. Cover the new behaviour with unit and integration tests, and re-run the
   existing suites.

## Phase 2 notes — master data

### Opening balances are ledger entries, not just columns

Creating a customer or supplier with a non-zero opening balance writes an
`OPENING_BALANCE` transaction in the same database transaction as the record
itself. Storing only a column would break the rule that every balance is
reproducible from transaction history, and would force a data backfill when the
ledger screens arrive in Phase 5.

Because the figure is now part of the audit trail, it is **create-only**: the
update schemas do not accept it, and the UI hides the field when editing. A
correction is an adjustment entry, not a rewrite of history.

### Products carry no stock input

`Product.currentStock` is displayed but never written by the product module. It
is a cached projection of `StockTransaction` history owned by the stock service
in Phase 3, where opening stock is an explicit movement type. Accepting a
quantity at product creation would change inventory outside that service and
leave a figure with no movement behind it, so the create and update schemas omit
stock entirely — a client that sends `currentStock` has it silently dropped by
Zod, and the integration tests assert exactly that.

### Uniqueness is enforced case-insensitively

PostgreSQL unique constraints are case-sensitive, so "Dairy" and "dairy" would
both be accepted by the database alone. Services therefore pre-check with a
case-insensitive lookup and throw a field-attributed `DUPLICATE_RECORD`, which
the form maps back onto the offending input. SKUs go further and are normalised
to upper case on write, so the constraint itself becomes case-insensitive for
the catalogue's primary code.

The pre-check leaves a theoretical race between two simultaneous creates of
"Dairy" and "dairy"; the database constraint still catches the exact-match case,
and for a single-store MVP the residual window is not worth an expression index
that Prisma would then report as schema drift.

### Role split for master data

| Resource | Read | Write |
| --- | --- | --- |
| Customers | Any signed-in user | Any signed-in user |
| Products | Any signed-in user | Any signed-in user |
| Suppliers | Any signed-in user | Administrator |
| Categories | Any signed-in user | Administrator |
| Customer types | Any signed-in user | Administrator |

This follows the approved role rules, which name "manage customers" and "manage
products" as Staff capabilities and do not extend that to suppliers or to the
configuration tables. Staff still read categories and customer types because the
product and customer forms need them as options.

### Deactivation semantics

Deactivating a category or customer type never touches the records that already
reference it — those keep their classification, and their edit forms keep the
inactive option selectable so an unrelated change is still possible. What
deactivation prevents is *new* assignment.

One exception is enforced: a customer type that is the current business default
cannot be deactivated. Clearing the default automatically would silently change
configuration the administrator did not ask to change, so the server refuses and
says which setting to move first.
