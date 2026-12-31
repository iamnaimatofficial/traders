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
│   ├── authenticate.ts       Session verification and permission checks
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
    ├── http.ts               Response envelope, async handler, document responses
    └── sql.ts                Fragments shared by the hand-written queries
```

A request flows in exactly one direction:

```
route → validate → authenticate → requirePermission → controller → service → Prisma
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

`authenticate` re-reads the user and their role's permissions on every request
rather than trusting anything in the token — the token carries no role or
permission claim at all, precisely so that a stale one cannot exist. For a
single-store system the extra indexed lookup is negligible, and it means editing
a role changes what its holders may do on their very next request.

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

Business services hand a buffer to `storeFile` and receive a public URL back.
`storage.service.ts` is the one entry point and has three drivers, chosen by
`STORAGE_DRIVER`: `local` (disk under `UPLOAD_DIR`, the default), `readonly`
(serverless hosts: uploads refused) and `r2` (Cloudflare R2 over the S3 protocol,
using the AWS SDK; `r2-store.ts` is the thin wrapper around the SDK). Uploads are
buffered in memory so no request ever writes to a path derived from client input.

- **Local** filenames are server-generated UUIDs and every resolved path is
  checked to be inside its bucket.
- **R2** objects are named from their content — `products/<product id>/<hash>.webp`,
  `business/<business id>/logo-<hash>.png` — after `image-pipeline.ts` (Sharp) has
  checked the file's magic bytes, capped its pixel count, applied EXIF rotation,
  resized it and dropped its metadata. Content names make a re-upload a no-op and
  allow `Cache-Control: immutable`. R2 failures surface as `503 STORAGE_UNAVAILABLE`
  and never take anything else down; R2 is not contacted at boot.
- The database keeps the URL column (`imagePath`, `logoPath`) and has a nullable key
  column beside it (`imageKey`, `logoKey`). A row with a key is in R2, a row
  without one is a legacy local file; both are served, so the move is gradual and
  reversible. `migrate-to-r2.ts` (run by `npm run storage:migrate`) moves old files:
  dry run by default, every upload read back and hashed before its row is updated,
  idempotent, and it never deletes a local file.
- Every request the server makes to R2 is counted per calendar month (`StorageUsage`, one
  row a month, in the database so every process shares it). Once either of Cloudflare's
  free-tier limits is reached, R2 is not used again until the next month: uploads answer
  `503 STORAGE_LIMIT_REACHED` and a picture that lives in R2 is left out of the answers,
  so the screen shows its default image. `R2_USAGE_LIMIT_ENABLED=false` turns it off.

Full runbook: [R2-STORAGE.md](R2-STORAGE.md).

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

### Permissions for master data

| Resource | Read | Write |
| --- | --- | --- |
| Customers | `customers.manage` | `customers.manage` |
| Products | `products.manage`, `invoices.create` or `stock.view` | `products.manage` |
| Suppliers | `suppliers.view` or `suppliers.manage` | `suppliers.manage` |
| Categories | Any signed-in user | `reference.manage` |
| Customer types | Any signed-in user | `reference.manage` |
| Units | Any signed-in user | `reference.manage` |
| Recovery areas | Any signed-in user | `recovery.areas.manage` |

Two asymmetries are deliberate. The product catalogue is readable by anyone who
can raise a sale or look at stock, because a role that could sell but not read
the catalogue could not sell anything. The small configuration tables are
readable by every signed-in user, because they are the options in pickers on
screens whose own permissions already decide who gets there.

### Deactivation semantics

Deactivating a category or customer type never touches the records that already
reference it — those keep their classification, and their edit forms keep the
inactive option selectable so an unrelated change is still possible. What
deactivation prevents is *new* assignment.

One exception is enforced: a customer type that is the current business default
cannot be deactivated. Clearing the default automatically would silently change
configuration the administrator did not ask to change, so the server refuses and
says which setting to move first.

## Phase 3 notes — stock management

### One service owns every inventory change

`postStockTransaction` is the only code path that writes `Product.currentStock`,
and it always writes a `StockTransaction` alongside it. Invoices, returns and
reversals in later phases call it inside their own transaction rather than
touching the column, which is what keeps the cache and the movement history from
diverging. `increaseStock` and `decreaseStock` are thin wrappers over the same
primitive.

Each movement stores `resultingStock` — the balance immediately after it was
applied. History is therefore read back exactly as it happened rather than
re-derived by summing, and a corrupted cache shows up as a mismatch instead of
being quietly recomputed away.

### Concurrency: row locks, not SERIALIZABLE

`lockProducts` issues `SELECT … FOR UPDATE` before the product is read, so two
requests racing for the last unit serialise: the second sees the first one's
result and is rejected. Product ids are locked in sorted order, because an
invoice touching A then B must not deadlock against one touching B then A.

READ COMMITTED with explicit row locks is used in preference to a SERIALIZABLE
transaction. Serializable would push retry-on-conflict handling onto every
caller and add nothing here — the contended row is known up front, so locking it
is both cheaper and easier to reason about. An integration test fires ten
concurrent withdrawals against a stock of ten and asserts that exactly five
succeed and the balance lands on zero.

### Stock may never go negative

The check happens after the lock is held, inside the same transaction as the
write. A pre-flight check (`validateAvailableStock`) exists for user feedback and
is documented as advisory: only the locked path can decide.

### Movement types a person may post

| Type | Direction | Posted by |
| --- | --- | --- |
| `OPENING` | In | A person, once per product |
| `ENTRY` | In | A person |
| `RETURN` | In | A person |
| `ADJUSTMENT` | In or out | A person |
| `SALE` | Out | Invoice service (Phase 4) |
| `REVERSAL` | In | Invoice cancellation (Phase 4) |

`SALE` and `REVERSAL` are rejected by the manual endpoint's schema, so no
hand-crafted request can fabricate a sale that no invoice accounts for. Direction
is derived from the type rather than trusted from the client, except for
`ADJUSTMENT`.

Two deliberate deviations from the plan text, both documented rather than
silent:

- The plan lists adjustments only under "Stock Out". A physical count can find a
  surplus as easily as a shortfall, so `ADJUSTMENT` accepts either direction.
- `RETURN` records the inventory effect only. The matching ledger entry belongs
  to Phase 5; until then a manual return moves stock without touching a balance,
  and the dialog says so.

### Status derivation lives in two places, checked against each other

The effective low-stock threshold is the product's own `minimumStock` when it is
greater than zero, otherwise the business-wide `lowStockThreshold`. Comparing two
columns with a fallback is not expressible in Prisma's query API, so the stock
list uses raw SQL — filtering and paginating in PostgreSQL rather than loading
the catalogue to classify it in Node.

That leaves a TypeScript implementation (`deriveStockStatus`, used for single
records) and a SQL `CASE` (used for lists and counts). An integration test reads
every row through both and asserts they agree, so the two cannot drift apart
unnoticed. Decimal columns are cast to `text` in the raw queries so no value is
re-parsed as a float on the way out.

### Reconciliation is exposed, not assumed

`GET /api/stock/:productId` returns `movementsTotal` beside `currentStock` and a
`reconciles` flag. The history dialog shows a "Reconciled" badge when they agree
and a warning when they do not. This is the plan's "cached stock can be
reconciled" checklist item made visible to the operator rather than left as an
untested claim.

### Permissions

Seeing what is on the shelf (`stock.view`) and adjusting it by hand
(`stock.record`) are separate permissions. A role with only the first still
causes stock movements — through the sales flow, which is authorised separately
by `invoices.create` and posts them via the invoice service.

## Phase 4 notes — sales invoices and customer credit

### One transaction, six kinds of record

Creating an invoice writes the invoice, its items, a stock movement per line,
the product stock cache, a customer ledger entry, and — when money changed hands
— a payment and a second ledger entry. All of it runs inside a single
`prisma.$transaction`, so a line that exceeds available stock takes the whole
sale with it and leaves nothing behind. An integration test posts a two-line
invoice whose second line is short and asserts that neither line's stock moved,
no movement rows exist, and no invoice was created.

Stock is deducted through `postStockTransaction`, never by touching
`currentStock` directly. The invoice service is a caller of the stock service,
not a second implementation of it.

### Lock ordering is fixed

Products first, sorted, via `lockProducts`; then the business row for
numbering. Two concurrent sales therefore queue in the same order and cannot
deadlock. Locking products before the global business row also means a sale that
fails validation never holds the numbering lock while doing per-product work.

### Invoice numbering cannot collide

`business.update({ data: { nextInvoiceNumber: { increment: 1 } } })` returns the
value *after* the increment and holds a row lock for the rest of the
transaction. Reading the counter and writing it back as two statements — which
is the obvious implementation — lets two transactions read the same value and
produce the same number. A test fires eight concurrent sales and asserts eight
distinct numbers.

Because the increment is inside the transaction, a rejected sale rolls it back
and consumes no number.

### Totals are recalculated, never accepted

`calculateInvoiceTotals` is pure and has no database access, so it is tested
exhaustively on its own. Each line is rounded to two places and the subtotal is
the sum of those rounded figures — so the document adds up exactly as printed,
rather than showing lines that do not reconcile with their own total.

The browser runs the same shape of calculation for the live totals panel, and an
integration test posts `subtotal`, `total` and `creditAmount` fields in the
request body to confirm they are ignored.

Overpayment is refused rather than silently becoming customer credit: the plan
defines no advance-payment policy, so none is invented.

### Payment taken at the counter is posted now

The plan defers "payment-side ledger entries" to Phase 5. That refers to the
standalone Receive Payment workflow. Money taken *with* the invoice is part of
the same sale, and posting the receivable without it would leave the ledger
claiming the customer owes the gross amount the moment the invoice is saved. So
a paid invoice writes two ledger entries — `INVOICE +total` and
`PAYMENT −paid` — plus a `Payment` record, and the balance is correct from the
first sale onward.

### Editing is deliberately narrow

Only `notes` can be changed. Editing items, prices, discount or payment would
have to unwind stock movements and ledger entries that other records already
reference, which is exactly the "silently corrupts stock or ledger history" the
plan forbids. The safe route is to cancel and re-issue.

### Cancellation reverses, never deletes

Cancelling posts `REVERSAL` stock movements returning the goods, a
`REVERSAL −total` ledger entry, and — where money was taken — a
`REVERSAL +paid` entry. The invoice, its items, its original `SALE` movements
and its original ledger entries all remain. `allowInactiveProduct` is set on the
reversal so a product deactivated after the sale does not block undoing it.

The `Payment` row is left alone: cash really was received. If it was refunded,
that is a separate outgoing payment in Phase 5, not a rewrite of this one.

Cancellation is administrator-only — it reverses money and stock, which the
approved Staff capabilities do not cover.

### Duplicate request safety

`Invoice.clientRequestId` is a unique, nullable idempotency key. The browser
generates one per visit to the sale form; a retry or a double submit carries the
same value and returns the invoice already posted, with `replayed: true` and a
200 instead of a 201.

The pre-check outside the transaction keeps the common replay cheap; the unique
index is what actually guarantees correctness, and the `P2002` catch turns the
loser of a genuine race into a replay rather than an error the operator cannot
act on. A test fires two identical requests concurrently and asserts one invoice
and one stock deduction.

### Credit limit stays advisory

The plan records a credit limit but does not say whether exceeding it blocks a
sale, so no policy is invented. `evaluateCreditLimit` reports the current and
projected balance and whether the limit is exceeded; the enforcement decision is
isolated to a single constant, `CREDIT_LIMIT_ENFORCEMENT`, with both branches
implemented. The sale form warns the operator and proceeds.

## Phase 5 notes — payments, credits and ledgers

### No cached balances anywhere

Nothing in this module stores a balance. Every figure — a party's balance, the
outstanding list, the book-wide totals — is summed from `CustomerTransaction` or
`SupplierTransaction` in PostgreSQL. The phase gate ("balances must be
reproducible from their transaction histories") is therefore satisfied by
construction rather than by discipline: there is no second copy that could drift.

The one stored number that *could* disagree is `Customer.openingBalance` /
`Supplier.openingBalance`, which Phase 2 writes as a column alongside its ledger
entry. The ledger response reports both and a `reconciles` flag, and the ledger
dialog shows a warning when they differ.

### A payment is two records or none

`Payment` is the cash event; the ledger entry is what the balance derives from.
Writing one without the other would leave the outstanding figure wrong, so both
happen in one transaction. An integration test forces the ledger insert to fail
and asserts the payment row disappears with it.

Payments are immutable — no update, no delete. A mistake is corrected with an
adjustment, so the history shows both the error and its correction.

### Overpayment is accepted — the explicit policy

The plan requires a stated policy for a payment larger than the balance. This
system **accepts** it, leaving the party in credit (a negative balance).
Refusing money a customer has already handed over is worse than recording it,
and paying a supplier ahead of delivery is ordinary practice. The resulting
advance is returned in the response, shown in the dialog before submitting, and
listed under its own filter.

This deliberately differs from an invoice, where paying more than the document
total is refused: there the excess is a keying error against one specific
document, not an advance against an account. The decision is isolated to
`OVERPAYMENT_POLICY`, with both branches implemented.

### Supplier charges without a purchase module

The plan excludes a Purchase Order / Purchase Invoice subsystem and forbids
fabricating purchase documents to make the supplier ledger look complete. But a
supplier balance that can only ever go down is useless after the opening balance
is paid off.

The resolution is a manual, administrator-only **ledger adjustment** with a
mandatory reason. Goods received on credit are recorded as
`increase / 25000 / "Goods received on credit, delivery note 8841"` — ordinary
data entry that leaves an explained trail, not an invented document. When a
purchase module arrives it posts its own entry type and this route remains for
genuine corrections.

The same mechanism serves customers: write-offs, goodwill credits, delivery
charges. `direction` is a required field rather than a signed amount, so the
operator states their intent and no call site has to guess the sign convention.

### Running balances come from a window function

The ledger's balance-after-each-entry uses
`SUM(amount) OVER (ORDER BY createdAt, id ROWS UNBOUNDED PRECEDING)`, so it is
the cumulative total from the first entry — correct on page three, which summing
the visible rows would not be. An integration test checks the running balance on
a second page specifically.

### Outstanding lists aggregate in SQL

The receivables and payables lists group, filter, sort and paginate by a
per-party aggregate. One `balanceExpression` is reused by the row query, the
count and the summary, so the three cannot disagree. The summary describes the
whole book and deliberately ignores the balance filter and pagination.

### Permissions

| Action | Permission |
| --- | --- |
| View balances and ledgers | `credits.view` |
| List and open payments | `payments.view` |
| Receive a customer payment, or many at once (Deposit) | `payments.receive` |
| Pay a supplier | `payments.pay-supplier` |
| Adjust a balance by hand | `credits.adjust` |

The payment check lives in the controller rather than in route middleware,
because which of the two payment permissions applies depends on `partyType` in
the request body — something no middleware can see before validation has run.

### Receiving many payments at once (Deposit)

`POST /api/payments/deposit` takes one batch of payments — a booker handing in a
round's collections, a day's receipts keyed in one sitting — and records them as
a unit. The page is **Payments → Deposit**; how to use it is in
[`DEPOSIT.md`](./DEPOSIT.md) and the design is in
[`superpowers/specs/2026-12-17-deposit-design.md`](./superpowers/specs/2026-12-17-deposit-design.md).

- **Same records as a single payment.** Each row becomes a `Payment` and a
  `CustomerTransaction` of the same shape `recordPayment` writes (type `PAYMENT`,
  amount negated, `invoiceId` null, notes `Payment · <reference>`). Nothing that
  reads payments — the ledger, the outstanding list, the bank-account activity, the
  WhatsApp thank-you sweep — needs to know a deposit exists.
- **All or nothing.** One transaction, with a refusal reporting *every* row that is
  wrong (`rows.N.customerId`) rather than the first, so the person fixes the lot
  and sends once. The writes are a few `createMany` statements, not a round trip
  per row; at the 200-row limit that is the difference between well inside the
  transaction timeout and not.
- **Idempotent without a stored batch.** The client makes a `batchId` when the page
  opens. Each row's `Payment.clientRequestId` is derived from `batchId` and its
  position (`requestIdFor`), so the existing unique key does the work: a repeat of
  the same batch finds its payments and answers `200` with `replayed: true`
  instead of adding them again, and two sends racing each other lose on the unique
  key and are answered as a replay. The replay's balances are *current* balances,
  not the ones at the time.
- **What the rows share is said once.** Payment method, bank account and the
  order booker who collected are resolved by the same helpers the single payment
  uses (`resolvePaymentMethod`, `resolveBankAccount`, `resolveReceiver`), once for
  the batch, and applied to every row.
- **No date, deliberately.** Like Receive, a deposit is recorded as of now, so no
  time-zone handling is needed. Entering yesterday's receipts after the fact is a
  separate feature if it is ever wanted.
- **"Handed in" is a client-side check only.** The optional cash figure on the page
  is compared with the rows' total to show "matches / short / over"; it is never
  sent and never stops a save.
- **One customer per deposit.** Two rows for the same customer are refused
  (`This customer is already in this deposit. Add the two amounts together.`);
  the page's search box stops offering a customer once they are on a row.

## Phase 7 notes — reports, invoice PDF, Excel export

Full reasoning is in [`phase-7-notes.md`](./phase-7-notes.md). The decisions that
affect the rest of the system:

### The documents module renders; it never derives

`server/src/modules/documents/` holds the renderers and nothing else. A renderer
receives a finished DTO — an `InvoiceDocument` or a `ReportResult` — and turns it
into bytes. It has no Prisma import, performs no arithmetic on money, and can be
tested from a literal without a sale existing.

```
modules/documents/
├── format.ts                    Decimal-string → display string, shared by all outputs
├── pdf.ts                       pdfkit primitives: palette, page, rules, pagination
├── invoice-document.service.ts  Invoice DTO — the middle step of the plan's pipeline
├── invoice-pdf.ts               The one invoice template
├── report-pdf.ts                Generic report renderer, driven by column definitions
└── report-excel.ts              Generic spreadsheet renderer, same definitions
```

### A report carries its own shape

`ReportResult` includes `columns`, so the browser table, the PDF and the
spreadsheet are all generic over the same definitions. Adding a report adds a
query, not three renderings that can drift apart. The client never reconstructs a
financial figure — the plan requires that, and the way it is enforced is that the
client does not know how any figure was derived.

### `utcInstant` is required for every raw date bound

Prisma stores `DateTime` as `timestamp` without a zone but binds a `Date`
parameter as `timestamptz`, so a raw comparison is resolved against the database
session's `TimeZone`. `utils/sql.ts` exposes `utcInstant(date)`; every raw date
comparison in the reports and the dashboard goes through it. Comparing a bound
`Date` directly in `$queryRaw` is a bug, not a style choice.

### Documents go out through `sendDocument`

`utils/http.ts` gained `sendDocument`, which sets the content type, an explicit
`Content-Length`, `Cache-Control: no-store` and a `Content-Disposition` carrying
the filename both plainly and RFC 5987-encoded. Generated documents are never
cached: a stale copy would show yesterday's figures.

### Text in the page margin must go through `withoutBottomMargin`

pdfkit's line wrapper appends a page whenever text *starts* below
`page.maxY()`. The footer lives there by design, and before `paginate` guarded
against it every stamp added a blank page — a one-page invoice printed as three.
`paginate` now removes the bottom margin while it writes; anything else placed
in the margin must do the same. `countPages` exists so a renderer test can
assert the page count rather than infer it from the byte length.

### The invoice previews in the app before it prints

The detail screen opens `InvoicePrintDialog`, which fetches the PDF through
`apiFile`, shows it in an `<iframe>`, and prints the frame — the document, not
the web page. A browser cannot report whether a printer is attached, so if the
frame cannot print, the dialog downloads the PDF and says so. `?download=true`
on the PDF route serves the same file as an attachment for the plain link.

The standing note beneath the items ("check the stock on the spot…") is
`Business.invoiceNote`, editable in settings and defaulted by migration, rather
than a string in the template.

## Phase 7b notes — units, multi-unit products, line discounts

Full reasoning is in [`phase-7b-notes.md`](./phase-7b-notes.md). The decisions that
affect the rest of the system:

### Units are a table, and a product has one base unit

`Unit` is reference data managed in Settings (`modules/units/`, the same shape
as categories and customer types). `Product.baseUnitId` replaces the free-text
`unit` column; every raw query that showed a unit now joins `"Unit"`. Views
keep exposing `unit` as the base unit's name so screens did not have to change.

### Selling units convert to the base unit; stock never does

`ProductUnit` rows (conversion, prices, optional barcode) describe how else a
product is sold. Stock is one figure in the base unit. An invoice line stores
`unitName`, `conversion` and `baseQuantity`; the stock movement and its reversal
both use the stored `baseQuantity`, so a later change to a conversion cannot
alter what a past sale moved. `InvoiceItem.purchasePrice` is the cost per
*sold* unit, which keeps the profit report's `quantity × cost` correct.

### Line discounts sit between the line subtotal and the invoice discount

`calculateInvoiceTotals` is still the only arithmetic that is persisted. It now
produces `lineSubtotal`, `discount` and `lineTotal` per line and `itemDiscount`
on the invoice; the invoice-level discount is measured against the total after
line discounts. The client's `computeTotals`, the stored invoice and the PDF's
balance box all follow the same hierarchy.

### Barcodes are unique across products and their units

A scanned code resolves to exactly one product-and-unit. The product service
checks both tables and reports the clash against the specific field
(`barcode` or `units.n.barcode`); the client's `matchProduct` tries unit
barcodes before product barcodes so a scanned carton is added as a carton.

## Phase 8 notes — hardening, QA and deployment

Full reasoning is in [`phase-8-notes.md`](./phase-8-notes.md); the runbook is
[`DEPLOYMENT.md`](./DEPLOYMENT.md).

### Two rate limiters, two probes

`middleware/rate-limit.ts` exports `authRateLimiter` (failed sign-ins per IP)
and `apiRateLimiter` (all traffic per IP, `API_RATE_LIMIT_MAX`). Both are
in-process and correct only for the single PM2 instance the ecosystem file
declares. `/api/health/live` answers without a database round trip and
`/api/health` with one; both are mounted ahead of the limiter.

### The SPA's headers come from Nginx

The API never serves HTML, so its helmet configuration disables CSP. The
document policy lives in `deploy/nginx/naimat-traders.conf` and must allow
`blob:` for frames and images — the invoice print preview shows the PDF from an
object URL. Changing what the SPA loads means changing that file.

### The theme boot script is allowed by hash, in three places

`client/index.html` carries one inline script that sets light or dark before the first
paint, and the policy is `script-src 'self'`, which blocks inline scripts. Each way the
page is served names that script by its SHA-256 instead of loosening the policy:

- **The API's own web-app server** (the Windows app): `contentSecurityPolicy` in
  `server/src/middleware/web-app.ts` hashes whatever inline scripts `index.html` has,
  at start-up, so it cannot go stale.
- **Vercel:** the hash is written into `client/vercel.json`. `client/src/lib/page-policy.test.ts`
  recomputes it from `index.html` and fails, printing the new value, when the script is
  edited and the file is not.
- **Nginx and Docker** (`deploy/nginx/naimat-traders.conf`, `client/docker/app-body.conf`):
  not yet. They still say `script-src 'self'`, so the script is blocked there and the page
  can flash the wrong theme on load. Add the same hash to both policies when one of them
  is used for real; the value is the one in `vercel.json`.

The browser hashes the script after turning CRLF into LF, so a hash taken from a Windows
checkout's file bytes is wrong; every place above normalises first.

### Deploys are scripted and forward-only

`deploy/deploy.sh` is the only supported way to update production. It takes a
database backup first; migrations never roll back, so that backup is the
rollback. `server/scripts/smoke.mjs` is the definition of "the deploy worked".

## Recovery routes and the collector's challan

`server/src/modules/recovery/` holds the round sheet a collector carries: pick
an area, get everyone on it who still owes money, print it with a blank column
to write collections into.

### The area is reference data; the day is an enum

`RecoveryArea` (name + `routeDay` + notes) follows the same shape as categories,
units and customer types — deactivated rather than deleted, admin-write and
read-open. `RouteDay` is an enum instead, because a business names its own
areas but cannot invent an eighth weekday. `Customer.areaId` is nullable and
`ON DELETE SET NULL`: a walk-in belongs to no round.

### The balance is not a new derivation

The challan sums `CustomerTransaction.amount` exactly as the credits screen,
the dashboard and the invoice document do — positive means the customer owes
the business, and `HAVING … > 0` is what keeps settled and in-advance accounts
off the sheet. The one genuinely new figure is the **last payment date**, read
from `Payment` rather than the ledger: a cancelled invoice reverses its ledger
entries but deliberately keeps its payment row, because the cash really was
received.

### Why the last payment is a subquery, not a join

`Payment` is read with a correlated scalar subquery, not a second `LEFT JOIN`
beside `CustomerTransaction`. Joining both fans out — every ledger row is
multiplied by every payment row — and `SUM(t.amount)` then reports a customer
with three payments as owing three times what they do. The integration suite
pins this with a customer who has several of each.

### The sheet is a working document

`documents/recovery-challan-pdf.ts` renders A4 portrait with the same
letterhead as the invoice. The Recovery column is deliberately empty and the
rows are taller than the invoice's, because a person writes into them with a
pen. The totals row leaves Recovery blank too: the collector adds up what they
actually took and signs against their own figure.

## Dynamic roles and order-booker routes

Full reasoning is in
[`roles-and-order-bookers-notes.md`](./roles-and-order-bookers-notes.md). The
decisions that affect the rest of the system:

### Permissions are code; roles are data

`server/src/modules/roles/permissions.ts` is the whole catalogue. A permission
only means anything because some route checks it, so the set of permissions
cannot be a table an administrator adds rows to — a grant nothing consults is a
promise the system cannot keep. A role, by contrast, is a business's own word
for a job, so `Role` and `RolePermission` are ordinary tables.

The consequence is the rule to hold on to: **no route, screen or navigation
entry names a role.** Every server gate is `requirePermission(PERMISSIONS.X)`;
every client gate is `useSession().can(...)`. `permissions.ts` is the only file
in the server that knows the seeded roles exist, because it seeds them.

Reads are gated as well as writes. A `*.view` permission that nothing enforced
would be a checkbox in the role editor that did nothing.

### `authenticate` resolves permissions per request

The session token carries only `sub` and `tokenVersion` — no role, no
permissions — precisely so no stale claim can exist. `authenticate` reads the
user's role and its grants on every request and puts them on `req.user`.
Editing a role also bumps `tokenVersion` for its holders, so a change cannot be
outrun by a cookie issued before it.

Two rules stop an administrator locking everyone out, both enforced in services:
a system role cannot be retired and Administrator's grants are not editable; and
at least one active user must keep `users.manage` — counted by permission, not
by role name.

### An order booker is a permission, not a role name

`orders.book` is what marks a role as field sales. `UserRoute` assigns area
routes to a user, with a unique index on `areaId`: one booker per round, which
is what lets the challan name a single person. Moving a user off an
order-booking role releases their rounds.

A user who can book orders **and** holds at least one route is confined to those
rounds: customers, recovery areas and challans are all filtered to them, and
anything outside answers 404 rather than 403 so the endpoints do not become a
directory of the whole customer book. `roles/route-scope.ts` is the single place
that rule is expressed; every module that applies it calls the same function.

### A booker changes their own waiting order; the office wins a clash

A booking is only an order until the office approves it, so the booker who took
it may still change it (`PATCH /api/bookings/:id`, which needs `orders.book` for
their own order or `bookings.review` for any): the customer, the lines, the
discount, the note and the cash received. They cannot change who is credited with
the sale — that is the office's, and answers 403 — and the customer rules of taking
an order still apply (a booker on rounds stays on them). Changing an order does not
extend its three days.

`OrderBooking.cashReceived` is what the booker took from the shop. It is a note,
not a payment: nothing is posted until the order is approved, and `writeInvoice`
only ever sees the `paidAmount` the approver sends. The office's screens start
"Amount paid" at it, and the quick Confirm in the list sends it as `paidAmount`.
A booker cannot record more than the order comes to.

Two people can reach the same order at once, and the office wins:

- **Office first.** Once the order is approved, rejected or expired, the booker's
  change and delete both answer 409, in words that name the sale and say to
  contact the admin. The app shows that in a dialog the booker has to read.
- **Booker first.** `bookerEditedAt` is set when the booker saves and cleared when
  the office saves. An approval or save made from the version the office had open
  then answers 409 "the order booker edited this order", and the lists mark the
  order "Edited by booker" until the office has saved it.

Both rest on `expectedUpdatedAt` and the row lock the other order changes already
take, so the answer never depends on who clicked first by a hair.


### A booker's day: filter, figures and summary

A booker thinks in days, so My bookings opens on **today** and shows one day of
orders at a time: Today, Yesterday, a date from the calendar, or All days.

- **Whose day.** A day is the shop's, in the business time zone, not the phone's. The
  office, the reports and `GET /api/bookings` all cut a day there, so a booker on a
  phone set to another zone still sees the orders the office counts for today. The
  client reads the zone from the business settings; until they arrive it uses the
  phone's own and corrects itself.
- **`GET /api/bookings?date=YYYY-MM-DD`** lists only the orders booked on that day
  (`bookedAt` in `[start of day, start of next day)`).
- **`GET /api/bookings/summary?whose=mine|everyone&date=`** adds the day up on the
  server: orders (waiting and confirmed), total, cash received, left to pay, units,
  and a by-customer and by-product breakdown. Same permission as the list
  (`orders.book` or `bookings.review`); `whose=mine` is the default, and a booker is
  only ever shown their own.
- **What counts.** Waiting and confirmed orders. Rejected and expired ones are in no
  figure; they are reported only as `notCounted`, so the booker is not told they sold
  more than they did. *Units* is counted **per kind of unit**, as a list, largest
  first (`[{ unitName: 'pcs', quantity: '40' }, { unitName: 'kg', quantity: '12.5' }]`),
  because a carton, a kilo and a piece are not the same thing and one added-up number
  would mean nothing. Two products sold by the carton are both cartons; the unit is
  the name the order was taken in, and equal quantities are listed by name so the
  order never changes between reads.
  Orders still saved on the phone are not on the server, so they are named in the
  dialog but not added in.
- **Client.** The strip at the top shows Orders, Cash received, Units and Total.
  *Generate summary* reads the day again and opens the full breakdown. A failed or
  offline summary only hides the figures; the orders stay on screen.

### The office's Booked orders, a day at a time

Booked orders opens on the shop's **today** too, with the same day bar, and puts four
cards over the list: Orders (waiting and confirmed), Order value (and what is left to
pay), Cash received, and Units sold, one figure to each kind of unit. The list takes
`date=`, the cards take `summary?whose=everyone`, and both refresh every minute. All
days lists everything and shows no cards, because the summary is one day's.

A day filter must not hide work: an order nobody confirms expires. So the screen
compares the count of everything waiting (`/bookings/pending-count`) with what waits on
the day showing, and when there is more it says so, with a button that lists every
waiting order.

### A new customer starts on today's round

A booker walks a different round each day. When they add a customer from the order
screen, the round field starts on the one whose route day is today's weekday
(`startingArea`), and is theirs to change.

It is chosen only when exactly **one** of their rounds falls on the day. With two
rounds on the day, none, or no rounds of their own, nothing is chosen for them: a
wrong guess saved quietly is worse than one more tap. A booker with a single round is
not asked at all, as before.

### Recovery challan for a booker with several rounds

`routeScopeFor` confines a booker to their own rounds, and the challan also accepts
the rounds they name. Both restrictions are now combined with `AND` in
`selectAreas`. They were once two `id` keys in one object, so the second silently
replaced the first and a booker who named one round got all of theirs back, failing
the "every named round exists" check with a 404.

### The invoice snapshots its booker; the challan reads the current one

`Invoice.orderBookerId` is written once when the sale is posted and never
re-derived — not from the customer's area, not from anything. The challan reads
the live `UserRoute` assignment, because it is a list of calls to make today.
The two must stay opposite: that is what makes reassigning a round change
tomorrow's sheet while leaving yesterday's invoice untouched.

Both documents omit the Order Booker line entirely when there is none, rather
than printing a placeholder.

## Picking dates

No screen uses the browser's own `<input type="date">` or `type="month"`. They look
different in every browser, cannot be styled, take a mouse-only pick on some phones
and give no say over the first day of the week. One set of components in
`client/src/components/ui` replaces them; a new screen takes a date from one of these
and never from a bare input.

| Component | For |
| --- | --- |
| `DatePicker` | One day. A typed box plus a calendar button. |
| `DateRangeField` | A from and to pair, with named periods (`Today`, `Last 7 days`…). |
| `MonthPicker` | A whole month, for payroll. A grid of month names, not a typed field. |
| `FilterDate` (in `toolbar.tsx`) | A `DatePicker` sized for a filter row. |

### The value is ISO; the box shows day first

Every component takes and returns `yyyy-mm-dd` (`yyyy-mm` for a month), the same text
the API and the URL use. Only the display is `dd-mm-yyyy`, which is how the shop
writes dates. `lib/date-input.ts` holds the one pair that converts: `formatDateInput`
and `parseDateInput`. The parser accepts `15-12-2026`, `15/12/26`, `15.12.2026`,
`15122026` and `2026-12-15`, rejects dates that do not exist (`31-02-2026`) and years
outside 1900–2100, and reads a two-digit year of 00–49 as 20yy and 50–99 as 19yy.

A typed date is taken when it is finished — on Enter or when the box loses focus —
never on each key. Otherwise a list would be asked for `1`, `15`, `15-`, `15-1`…, and
the day would change under the person typing. A draft that is not a real date, or is
outside `min` and `max`, is put back to the last good value and nothing is sent.
Entering the box selects its text so typing replaces the date, as a native box does.

### The calendar stays inside a dialog

The app's `Dialog` is a native `<dialog>` opened with `showModal()`, which puts it in
the top layer and makes everything outside it inert. A calendar portalled to `<body>`
would therefore be unclickable inside any dialog. `PickerPopover` stays in the
dialog's own tree and uses the popover API (`popover="manual"`) to join the top layer
above it. Where that API is missing (jsdom, old browsers) it falls back to a plain
fixed box.

- **Desktop (`sm` and wider):** placed under the box, flipped above when there is no
  room, clamped to the window and repositioned on scroll and resize.
- **Phone:** a bottom sheet with a dimmed backdrop, so the calendar is not squeezed
  under a keyboard or off the edge.
- **Keys:** Escape closes the calendar only, not the dialog around it; a press outside
  closes it without taking focus back from whatever was pressed.

The heading button of the calendar steps out from days to months to years, so a
birthday or an old opening balance is a few clicks and not dozens of arrows.

### Forms use `Controller`

A react-hook-form field cannot `register` a component that is not a bare input, so
the expense date, the opening-cash date and the joining date are wired with
`Controller`.

Emptying a date box always sends `''`, so each form decides what that means. Only the
opening-cash date is optional: its form maps `''` to `null`
(`business-form-values.ts`), and it alone passes `clearable` for a Clear button. The
expense date and the joining date are required, so emptying them shows "Date is
required." and "Choose the joining date." before anything is sent — the server cannot
read a blank date and would otherwise answer with a field error after the round trip.
Pass `clearable` only where an empty date is a real value.

## Merging two units into one

For two names that mean the same thing, such as `pcs` and `pkt`. From `server/`,
after `npm run build`, and after a database backup (`./deploy/backup-database.sh`
on the server), because there is no undo:

```bash
npm run units:migrate:dry -- pcs pkt   # lists what would change, writes nothing
npm run units:migrate -- pcs pkt       # does it, in one transaction
```

To change only some products, add their SKUs after the two units, with quotes around
a SKU that has a space in it:

```bash
npm run units:migrate:dry -- pcs pkt SUGAR "TEA 250G"   # only these two products
npm run units:migrate -- pcs pkt SUGAR "TEA 250G"
```

Only those products and their saved lines change, conflicts on other products are
ignored, and the old unit stays on. A SKU that does not exist stops the run before
anything is written.

Any two units work, old one first. With no SKU it takes every product: it moves what
products are counted and sold in, rewrites the unit name on saved invoice lines, stock
movements and booked orders (so a reprinted invoice shows the new name), and switches
the old unit off. No quantity or price is recalculated. An apply also writes
`unit-migration-<time>.json`, naming every line it rewrote.

- **Conflicts.** A product where the two names are different amounts (a `pkt` of 12
  `pcs`) stops the whole run. Fix it under Products, or add `--skip-conflicts` to move
  everything else and leave that product and its history alone.
- **Phones.** Send any orders still saved on a booker's phone first: an order saved
  before the merge names the old unit and is refused.
- **Running it again** finds nothing to do.
- **New products** default to `pcs`, or to `pkt` once `pcs` is off.
