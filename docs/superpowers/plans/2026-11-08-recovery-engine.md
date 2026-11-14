# Recovery Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Work out from the ledger, every time, how late each customer is. Then remind late customers on a short ladder that ends, thank customers when they pay, and send every message in human Roman Urdu or Urdu.

**Architecture:**
- **Server, status.** A pure function `recoveryStatus` in `server/src/modules/recovery/status.ts` turns one customer's ledger into a status. One SQL loader feeds it only the entries after each customer's last settled point.
- **Server, readers.** The Credits list, the ledger page, the ladder sweeper and the render-time re-check all call the same `getRecoveryStatuses`.
- **Server, wording.** All wording lives in the pure module `server/src/modules/whatsapp/templates.ts`.
- **Server, sweepers.**
  - The ladder sweeper (`whatsapp/ladder.ts`) replaces the period scheduler (`whatsapp/reminders.ts`, deleted).
  - A thank-you sweeper (`whatsapp/auto-thanks.ts`) follows the invoice sweeper.
- **Client.**
  - The Credits list gets status columns, a filter and a sort.
  - The ledger page (the customer page) gets a status block and Pause/Resume.
  - Settings gets a Recovery tab, and the WhatsApp card gets the language, sender, thank-you and preview controls.

**Tech Stack:**
- **Server:** Express 4, Prisma 7 (PrismaPg), Postgres, zod, vitest + supertest.
- **Client:** React, Vite, TanStack Query, react-hook-form, Tailwind, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-08-recovery-engine-design.md`. Every message's exact wording is in its **Wording** section. Copy it from there verbatim; this plan does not repeat it.

## Global Constraints

**Repository and safety**
- **Branch.** Work goes on the current branch, `feature/bank-accounts`. No new branch is created, and nothing is committed on `master`.
- **Commits.** Make one clean commit at the end of each task, with a clear subject and a short body. No `Co-Authored-By` trailer.
- **Files not to touch.**
  - `client/index.html`.
  - The recovery challan: `server/src/modules/recovery/recovery.service.ts`, its PDF, and its routes and tests.
- **Migrations go to the test database only.** Run:
  `DATABASE_URL=<TEST_DATABASE_URL from the root .env> npx --prefix server prisma migrate deploy`.
  Never run `db:migrate`, `db:deploy` or `db:reset` against `DATABASE_URL`.
- **WhatsApp stays off by default.** Every sweeper does nothing unless `env.WHATSAPP_ENABLED` is true. Every new automatic setting defaults to off.

**Data**
- **Money.**
  - Stored as `Decimal(14, 2)`; the API returns it as a two-decimal string (`decimalToString` / `normaliseDecimalString`).
  - Inside `status.ts`, work in integer paisa (`toDecimal(x).mul(100).toNumber()`), never with floats.
- **Dates.**
  - A "date" is a local shop date `YYYY-MM-DD` in `Business.timezone`, taken with `localDateKey`.
  - Day arithmetic on date keys uses UTC calendar maths (`Date.UTC(y, m - 1, d)`), so it never shifts with DST.
- **Ledger order.** Always `createdAt ASC, id ASC`, in the SQL and in the function alike.

**Recovery rules**
- **Settings: defaults and ranges.**

  | Setting | Default | Allowed |
  |---|---|---|
  | `agreedDays` | 7 | 1–60 |
  | `reminder2Day` | 15 | greater than `agreedDays + 1`, at most 90 |
  | `repeatEveryDays` | 4 | 1–30 |
  | `maxReminders` | 6 | 2–20 |
  | `warningDay` | 21 | greater than `agreedDays`, at most 120 |

- **Settings error copy, word for word:**
  - `agreedDays`: "Choose between 1 and 60 days."
  - `reminder2Day`: "Reminder 2 must come at least two days after the agreed days, and by day 90."
  - `repeatEveryDays`: "Choose between 1 and 30 days."
  - `maxReminders`: "Choose between 2 and 20 reminders."
  - `warningDay`: "Warning must come after the agreed days, and by day 120."
- **Dedupe keys, exactly:**
  - Ladder step: `ladder:<customerId>:<clockDate>:<step>`.
  - Resumed ladder: `ladder:<customerId>:<clockDate>:r<resumeDate>:<step>`.
  - Thank-you: `thanks:<paymentId>`.
- **Queue priorities and expiry.**
  - Ladder reminders: priority 10. They expire at the start of (step date + 3 days), local time.
  - Thank-you: priority 0. It expires 48 hours after the payment's ledger entry.

**Permissions**

| Action | Permission |
|---|---|
| Read recovery settings | any signed-in user |
| Edit recovery settings | `business.manage` |
| Pause and resume | `customers.manage` |
| WhatsApp settings and preview | `whatsapp.manage` |

**Wording**
- **Where it lives.** Only `templates.ts` holds message text. No other file builds a customer-facing sentence.
- **The signature** is the last line of each message, never inline:
  - Reminder 1 and the new-invoice message end with `— {sender}, {shop}`.
  - Every other message ends with `— {sender}`.
  - With no `senderName`, every message ends with `— {shop}`.
- **Amounts.**
  - Roman Urdu: `Rs 12,500`. Urdu: `12,500 روپے`.
  - Any currency other than PKR uses its own code: `USD 12,500` in Roman Urdu, `12,500 USD` in Urdu.
  - Paisa appear only when they are not zero: `Rs 12,500.50`.
- **Due dates.**
  - Roman Urdu: `8 October`.
  - Urdu: `8 اکتوبر`. The Urdu month names are جنوری فروری مارچ اپریل مئی جون جولائی اگست ستمبر اکتوبر نومبر دسمبر.

## Plan change (2026-11-08): status cache

The live loader takes about 1.5 s for 5,000 customers, against the 300 ms budget. The shop owner chose the spec's fallback, a cache table:

- **The table.** `CustomerRecoveryCache` has one row per owing customer: `customerId` (PK, FK to Customer, cascade on delete), `status`, `overdueAmount`, `balance`, `clockDate`, `dueDate`, `daysLate`, `refreshedAt`. It has indexes on `status` and on `daysLate`.
- **Rebuilds.**
  - `refreshRecoveryCache()` rebuilds the whole table from `getRecoveryStatuses()` in one transaction.
  - `refreshRecoveryFor(customerIds)` recomputes and upserts just those customers.
  - `RecoveryCacheRefresher` runs a full rebuild at start-up and then every 5 minutes. Unlike the WhatsApp sweepers it always runs, because the status is shown in the app.
  - Pause/resume and a recovery-settings save refresh at once: the customer for pause/resume, everyone for settings.
- **Credits list (Task 4).** The `recovery` filter and the `daysLate` sort join the cache table in SQL and paginate there. Paused comes from the live `Customer.remindersPaused`. The recovery values shown on the visible page are still computed live for those rows.
- **Ladder sweeper (Task 7).** It picks candidates from the cache (`LATE`/`WARNING`), then computes each one live before queuing.
- **Benchmark.** The Credits list with `recovery=late` must take under 300 ms with the cache filled. The full refresh is a background job and has no 300 ms budget; its time is only recorded.

## Review Focus

- **An advance before the settled point.** The customer was −200 at the last point where their running balance was ≤ 0, then bought 1,000. The open amount must be 800, not 1,000. Owned by Task 3: the loader carries the cut-point balance as a leading credit.
- **A cancelled invoice whose INVOICE entry is before the cut but whose REVERSAL is after it.** The windowed status must equal the status computed from the whole ledger. Owned by Task 3: a test compares the windowed result with the full-ledger result over a set of ledgers.
- **A back-dated adjustment.** An adjustment's `createdAt` can be in the past, so it sorts among older entries. The SQL and the function must use the same order. Owned by Tasks 2 and 3.
- **A partial settings save that breaks a cross-field rule.** Example: only `agreedDays: 20` is sent while `reminder2Day` stays 15. It must be refused with a `reminder2Day` field error, because the rules are checked on the merged values. Owned by Task 1.
- **A queued ladder reminder whose customer changes before sending.** The customer may pay, be paused, be marked "Don't message", or be deactivated. The message must be skipped with a reason, never sent. Owned by Task 7.

---

### Task 1: Schema, migration and recovery settings API

**Files:**
- Modify: `server/prisma/schema.prisma`
- Create: `server/prisma/migrations/20261109000000_recovery_engine/migration.sql`
- Create: `server/src/modules/recovery/recovery-settings.ts`, `recovery-settings.schema.ts`, `recovery-settings.routes.ts`
- Modify: `server/src/app.ts` (mount `/recovery-settings`), `server/tests/helpers/database.ts` (TRUNCATE adds `"RecoverySettings"`; the WhatsApp tables stay as they are, since each WhatsApp suite already clears them with `deleteMany` in its own `beforeEach`)
- Test: `server/tests/integration/recovery-settings.test.ts`

**Interfaces:**
- Produces:
  - `RecoverySettingsView { agreedDays: number; reminder2Day: number; repeatEveryDays: number; maxReminders: number; warningDay: number; updatedAt: string | null; updatedByName: string | null }`
  - `DEFAULT_RECOVERY_SETTINGS`
  - `getRecoverySettings(): Promise<RecoverySettingsView>`. A missing row returns the defaults.
  - `updateRecoverySettings(changes: Partial<…5 numbers>, actor: { name: string }): Promise<RecoverySettingsView>`
  - `GET /api/recovery-settings` returns `{ data: RecoverySettingsView }`; `PUT /api/recovery-settings` saves changes.
  - Schema additions for later tasks:
    - `Customer.addressAs String?`, `Customer.remindersPaused Boolean @default(false)`, `Customer.remindersResumedAt DateTime? @db.Timestamptz(3)`
    - `enum MessageLanguage { ROMAN_URDU URDU }`
    - `WhatsAppSettings.messageLanguage MessageLanguage @default(ROMAN_URDU)`, `senderName String?`, `autoSendThankYou Boolean @default(false)`, `autoSendThankYouSince DateTime? @db.Timestamptz(3)`
    - `WhatsAppMessageKind` gains `THANKS`
    - `WhatsAppMessage.reminderStep Int?`, `paymentId String? @db.Uuid` (no relation, so the log survives anything), `templateGroup String?`, and `@@index([customerId, templateGroup])`
    - `model RecoverySettings { id Int @id @default(1); agreedDays Int @default(7); reminder2Day Int @default(15); repeatEveryDays Int @default(4); maxReminders Int @default(6); warningDay Int @default(21); updatedAt DateTime @updatedAt @db.Timestamptz(3); updatedByName String? }`

- [ ] **Step 1: Add the schema and migration, and apply them to the test database only**

  Write the migration SQL by hand to match the schema. Put `ALTER TYPE "WhatsAppMessageKind" ADD VALUE 'THANKS';` in it on its own. Apply it with the test-database command in Global Constraints.

  Run: `npm --prefix server run build`. Expected: the Prisma client generates and `tsc` passes.

- [ ] **Step 2: Write the failing tests** in `recovery-settings.test.ts`, with the same setup as `bank-accounts.test.ts`.

  ```ts
  it('returns the defaults when nothing has been saved')
  // GET → { agreedDays:7, reminder2Day:15, repeatEveryDays:4, maxReminders:6, warningDay:21, updatedAt:null }

  it('saves a change and records who made it')
  // admin PUT {repeatEveryDays:5} → 200, repeatEveryDays 5, updatedByName = admin name

  it('checks cross-field rules against the merged values')
  // PUT {agreedDays:20} (reminder2Day still 15) → 422, fieldErrors.reminder2Day
  //   ['Reminder 2 must come at least two days after the agreed days, and by day 90.']
  // PUT {warningDay:7} → 422, fieldErrors.warningDay ['Warning must come after the agreed days, and by day 120.']

  it('refuses out-of-range values with the field copy')
  // {agreedDays:0} → 'Choose between 1 and 60 days.'
  // {maxReminders:21} → 'Choose between 2 and 20 reminders.'
  // {repeatEveryDays:31} → 'Choose between 1 and 30 days.'

  it('lets any signed-in user read and only business.manage write')
  // staff GET → 200; staff PUT → 403

  it('refuses an empty change') // PUT {} → 422
  ```

- [ ] **Step 3: Run the tests and see them fail**

  Run: `npm --prefix server test -- tests/integration/recovery-settings.test.ts`. Expected: FAIL with 404s.

- [ ] **Step 4: Implement the settings schema, service and routes.**
  - Field ranges go in zod.
  - The cross-field rules go in the service, on `{ ...current, ...changes }`. Throw `unprocessable(message, { fieldErrors })` in the existing field-error shape.
  - The router is its own `Router()`. GET only `authenticate`s; PUT also does `requirePermission(PERMISSIONS.BUSINESS_MANAGE)`.

- [ ] **Step 5: Run the tests and see them pass.** Then run `npm --prefix server test -- tests/integration/customers.test.ts tests/integration/whatsapp-outbox.test.ts` to show the schema change broke nothing.

- [ ] **Step 6: Commit**

  ```bash
  git add docs/superpowers/plans/2026-11-08-recovery-engine.md server/prisma server/src/modules/recovery/recovery-settings*.ts server/src/app.ts server/tests
  git commit -m "feat(recovery): recovery settings, schema for the recovery engine"
  ```

---

### Task 2: The pure status function

**Files:**
- Create: `server/src/modules/recovery/status.ts`
- Test: `server/tests/unit/recovery-status.test.ts`

**Interfaces:**
- Consumes: `RecoverySettingsView` (Task 1).
- Produces:
  ```ts
  export type RecoveryState = 'CLEAR' | 'NOT_DUE' | 'LATE' | 'WARNING' | 'NEEDS_VISIT';
  export interface RecoveryEntry { id: string; type: LedgerEntryType; amount: string; createdAt: Date; invoiceId: string | null }
  export interface PauseState { paused: boolean; resumedAt: Date | null }
  export type LadderSettings = Pick<RecoverySettingsView, 'agreedDays' | 'reminder2Day' | 'repeatEveryDays' | 'maxReminders' | 'warningDay'>;
  export interface RecoveryStatus {
    balance: string; overdueAmount: string;
    clockDate: string | null; dueDate: string | null;      // dueDate = clockDate + agreedDays
    daysSinceClock: number; daysLate: number;
    status: RecoveryState; paused: boolean;
    ladderStepDue: number | null;                           // only for LATE / WARNING
    ladder: { kind: 'MAIN'; } | { kind: 'RESUMED'; resumeDate: string } | null;
  }
  export function ladderStepDays(s: LadderSettings): number[];              // defaults → [8,15,19,23,27,31]
  export function addDaysToKey(dateKey: string, days: number): string;
  export function daysBetweenKeys(from: string, to: string): number;
  export function ladderStepDate(status: RecoveryStatus, s: LadderSettings, step: number): string; // the date a step falls on
  export function recoveryStatus(entries: RecoveryEntry[], s: LadderSettings, pause: PauseState, now: Date, timeZone: string): RecoveryStatus;
  export function nextReminder(status: RecoveryStatus, s: LadderSettings, today: string, queuedSteps: number[]): { step: number; date: string } | null;
  ```

- [ ] **Step 1: Write the failing tests.**
  - **Fixture.** A `ledger([...])` helper builds entries at 10:00 local in `Asia/Karachi` on the named dates. A `at('2026-10-09')` helper gives `now` at 12:00 local that day.
  - **E1–E9.** One test each, asserting the values in the spec's worked-examples table: `status`, `overdueAmount`, `clockDate`, `ladderStepDue`.
  - **The other tests:**

  ```ts
  it('step days follow the settings') // defaults [8,15,19,23,27,31]; {agreedDays:10,reminder2Day:14,repeatEveryDays:3,maxReminders:4} → [11,14,17,20]
  it('picks the latest step reached') // E1 on 19 Oct → ladderStepDue 2; on 20 Oct → 3; on 31 Oct → 5; on 1 Nov → 6; on 2 Nov → NEEDS_VISIT, ladderStepDue null
  it('keeps the status while paused, and reports paused') // E1, paused, 22 Oct → WARNING, paused true
  it('starts a resumed ladder on the resume day') // E1, resumedAt 5 Nov → 5 Nov: WARNING, ladder RESUMED, step 1; 9 Nov: step 2; after 6 steps → NEEDS_VISIT
  it('ignores a resume made before a reset') // resumedAt 5 Nov, then 50%+ payment and new invoice 10 Nov → ladder MAIN from 10 Nov
  it('treats a clock date in the future as today') // entry createdAt tomorrow → daysSinceClock 0, NOT_DUE
  it('calls an advance CLEAR') // payment 500, no invoice → CLEAR, overdue '0.00'
  it('does not let a return or an adjustment trigger a reset') // invoice 1000, return 600, invoice 300 → clock unchanged
  it('needs a new qualifying payment before a second reset')
  it('uses a positive REVERSAL it cannot pair as a charge') // unmatched REVERSAL +200 → owed 200
  it('orders entries by createdAt then id, whatever order they arrive in')
  it('nextReminder gives the due step today when not yet queued, else the next step date') // E1 on 9 Oct, queued [] → {1,'2026-10-09'}; queued [1] → {2,'2026-10-16'}
  it('nextReminder is null when CLEAR, NOT_DUE, NEEDS_VISIT or paused')
  ```

- [ ] **Step 2: Run the tests and see them fail**

  Run: `npm --prefix server test -- tests/unit/recovery-status.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement `status.ts`.** Follow the spec's steps 1–4, with these decisions:
  - **Dropping reversed invoices.** Drop every entry with invoice id X when the input holds both an `INVOICE` entry for X and a `REVERSAL` for X. That drops the INVOICE entry, the sale-time `PAYMENT` and both REVERSALs; they sum to zero. Any other `REVERSAL` is treated by its sign.
  - **Effective date.** An entry's effective date is `localDateKey(createdAt, timeZone)`.
  - **Overdue.** A charge is overdue when `daysBetweenKeys(effectiveDate, today) > agreedDays`.
  - **Days late.** `daysLate = max(0, daysSinceClock − agreedDays)`.
  - **The main ladder** starts at `clockDate`.
  - **The resumed ladder** applies only when `resumedAt` is set and its local date is on or after the main ladder's NEEDS_VISIT day (`clockDate + lastStep + 1`). Its steps fall on `resumeDate + (k − 1) × repeatEveryDays`, for k = 1..`maxReminders`. Its status is `WARNING` until the day after its last step, then `NEEDS_VISIT`.

- [ ] **Step 4: Run the tests and see them pass.**

- [ ] **Step 5: Commit**: `git commit -m "feat(recovery): pure recovery status and ladder"`.

---

### Task 3: Loading statuses from the database

**Files:**
- Create: `server/src/modules/recovery/status.store.ts`
- Test: `server/tests/integration/recovery-status.test.ts`, `server/tests/integration/recovery-benchmark.test.ts`

**Interfaces:**
- Consumes: `recoveryStatus`, `getRecoverySettings`.
- Produces:
  ```ts
  export interface CustomerRecovery extends RecoveryStatus { customerId: string }
  /** Statuses for the given customers, or for every customer with a positive balance when ids is omitted. */
  export async function getRecoveryStatuses(options?: { customerIds?: string[]; now?: Date }): Promise<Map<string, CustomerRecovery>>;
  ```
  Customers who are not returned are CLEAR.

- [ ] **Step 1: Write the failing tests.** Seed ledgers through the real services: `createInvoice`, `recordPayment`, `cancelInvoice`, `createAdjustment`.

  ```ts
  it('matches the pure function on the whole ledger, for every seeded customer')
  // seed ~12 customers covering E1–E9 plus: advance then invoice; invoice, full payment, invoice;
  // cancelled invoice with sale-time payment; back-dated adjustment; INVOICE before the cut with its
  // REVERSAL after → for each, getRecoveryStatuses() equals recoveryStatus(allEntries, …)
  it('carries a negative balance at the cut point as credit') // −200 then invoice 1000 → overdue later 800
  it('returns only customers who owe when no ids are given')
  it('returns the requested customers when ids are given, including a CLEAR one as CLEAR')
  ```
  - **Benchmark.** `recovery-benchmark.test.ts` is wrapped in `describe.runIf(process.env.RECOVERY_BENCHMARK === '1')`.
  - It seeds 5,000 customers and 200,000 ledger rows with one `INSERT … SELECT generate_series` statement.
  - It times `getRecoveryStatuses()` plus the Credits list query with `recovery=late`, and asserts each is under 300 ms, measured over the median of 5 runs.

- [ ] **Step 2: Run the tests and see them fail.**

- [ ] **Step 3: Implement the loader.** It is one `$queryRaw`:

  ```sql
  WITH ordered AS (
    SELECT t.id, t."customerId", t.type, t.amount, t."createdAt", t."invoiceId",
           SUM(t.amount) OVER w AS running,
           ROW_NUMBER() OVER w AS rn
    FROM "CustomerTransaction" t
    WHERE <customerId filter, or all>
    WINDOW w AS (PARTITION BY t."customerId" ORDER BY t."createdAt", t.id ROWS UNBOUNDED PRECEDING)
  ), cut AS (
    SELECT "customerId",
           SUM(amount) AS balance,
           MAX(rn) FILTER (WHERE running <= 0) AS cut_rn
    FROM ordered GROUP BY "customerId"
  )
  SELECT o.*, c.cut_rn, (SELECT running FROM ordered x WHERE x."customerId" = o."customerId" AND x.rn = c.cut_rn) AS carried
  FROM ordered o JOIN cut c USING ("customerId")
  WHERE c.balance > 0 AND o.rn > COALESCE(c.cut_rn, 0)
  ORDER BY o."customerId", o."createdAt", o.id
  ```
  - **The carried balance.** Rewrite the `carried` subselect as a join if it is slow.
  - When `carried < 0`, put a synthetic leading entry first: type `ADJUSTMENT`, amount `carried`, `createdAt` of the cut row.
  - **With ids given,** customers whose balance is ≤ 0 still come back, as `CLEAR`.
  - **Then call the pure function:**
    - Load the pause state with one `customer.findMany`.
    - Load the settings and the time zone once.
    - Run `recoveryStatus` per customer.
  - **If the benchmark misses 300 ms, stop and report.** The fallback in the spec (a cache table) is a plan change for review.

- [ ] **Step 4: Run the tests and see them pass.** Run the benchmark once with `RECOVERY_BENCHMARK=1` and record the timing in the commit message.

- [ ] **Step 5: Commit**: `git commit -m "feat(recovery): load recovery statuses from the ledger (<N> ms for 5k customers)"`.

---

### Task 4: Status in the API: Credits list, ledger, customers, pause and resume

**Files:**
- Modify: `server/src/modules/credits/credit.schema.ts`, `credit.service.ts`
- Modify: `server/src/modules/customers/customer.schema.ts`, `customer.service.ts`, `customer.controller.ts`, `customer.routes.ts`
- Test: `server/tests/integration/recovery-api.test.ts`

**Interfaces:**
- Consumes: `getRecoveryStatuses`, `nextReminder`, `getRecoverySettings`.
- Produces:
  - **Credits list query.** `listOutstandingQuerySchema` gains:
    - `recovery: z.enum(['all','late','warning','needs_visit','paused']).default('all')`
    - `sort: z.enum(['balance','daysLate']).default('balance')`

    Both are customer-only; suppliers ignore them.
  - **Credits list rows.** `OutstandingRow.recovery: RecoveryBrief | null`, where:
    - `RecoveryBrief = { status: RecoveryState; overdueAmount: string; dueDate: string | null; daysLate: number; paused: boolean }`
    - It is null for suppliers.
  - **Ledger.** `LedgerView.recovery: RecoveryDetail | null`, for customers only, where:
    - `RecoveryDetail = RecoveryBrief & { clockDate: string | null; nextReminder: { step: number; date: string } | null; maxReminders: number }`
    - `nextReminder` reads the steps already queued from `WhatsAppMessage.dedupeKey`. For the main ladder it reads keys `ladder:<id>:<clockDate>:<step>` and leaves out the `r…` keys. For a resumed ladder it reads only `ladder:<id>:<clockDate>:r<resumeDate>:<step>`.
  - **Customers.**
    - `CustomerView` gains `addressAs: string | null`, `remindersPaused: boolean`, `remindersResumedAt: Date | null`.
    - The create and update schemas take `addressAs: optionalText(60, 'Bulane ka naam')`.
  - **Pause and resume.**
    - `POST /api/customers/:id/reminders/pause` and `POST /api/customers/:id/reminders/resume` return `{ data: { remindersPaused: boolean; remindersResumedAt: string | null } }`.
    - Both sit under the customers router, which already requires `customers.manage`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('adds overdue, due date, days late and status to each customer row')
  it('filters by recovery status and keeps the total and pagination right') // recovery=warning, pageSize 1
  it('filters paused customers')
  it('sorts by days late, most first, ties by balance')
  it('leaves supplier rows with recovery null')
  it('puts the recovery detail on a customer ledger, with the next reminder')
  it('pauses and resumes; resuming a Needs-a-visit customer sets remindersResumedAt') // other states leave it null
  it('saves addressAs and refuses more than 60 characters')
  it('refuses pause/resume without customers.manage') // 403
  ```

- [ ] **Step 2: Run the tests and see them fail.**

- [ ] **Step 3: Implement.** In `listOutstanding` for customers:
  - **When `recovery === 'all'` and `sort === 'balance'`,** keep the SQL page as it is and attach statuses with `getRecoveryStatuses({ customerIds: pageIds })`.
  - **Otherwise:**
    1. Run the same filtered query with no LIMIT or OFFSET, selecting only `partyId` and `balance`.
    2. Take the statuses for those ids.
    3. Filter, sort and slice in memory. `total` is the filtered length.
    4. Load the page rows by id, in that order.
  - **The summary** is left as it is.
  - **Resume:**
    - Compute the status first.
    - When it is `NEEDS_VISIT`, set `remindersResumedAt = now`.
    - Always set `remindersPaused = false`.

- [ ] **Step 4: Run the tests, plus `tests/integration/customers.test.ts` and `tests/integration/whatsapp-bulk.test.ts`, and see them pass.** Bulk reminders use `listOutstanding`, so they must be unchanged.

- [ ] **Step 5: Commit**: `git commit -m "feat(recovery): recovery status on credits, ledger and customers; pause and resume"`.

---

### Task 5: The wording module

**Files:**
- Create: `server/src/modules/whatsapp/templates.ts`
- Test: `server/tests/unit/whatsapp-templates.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type MessageLanguage = 'ROMAN_URDU' | 'URDU';
  export type TemplateGroup = 'reminder1' | 'reminder2' | 'reminderShort' | 'thanks' | 'thanksClear' | 'invoice' | 'invoicePaid' | 'bookerAlert';
  export interface Voice { language: MessageLanguage; sender: string | null; shop: string; currency: string }
  export interface Rendered { text: string; group: TemplateGroup }
  export function formatAmount(value: string, voice: Voice): string;
  export function formatDueDate(dateKey: string, language: MessageLanguage): string;
  export function signatureLine(voice: Voice, full: boolean): string;     // '— Naimat, Naimat Traders' | '— Naimat' | '— Naimat Traders'
  export function variantIndex(sentBefore: number, versions: number): number; // sentBefore % versions
  export function reminderMessage(step: number | null, v: { addressAs: string; amount: string; dueDate: string | null; daysLate: number; booker: string | null }, voice: Voice, sentBefore: number): Rendered;
  //   step 1 → reminder1, step 2 → reminder2, step ≥ 3 or null (manual/bulk) → reminderShort
  export function thankYouMessage(v: { addressAs: string; amount: string; balance: string }, voice: Voice, sentBefore: number): Rendered; // balance ≤ 0 → thanksClear
  export function invoiceMessage(v: { addressAs: string; invoiceNumber: string; total: string; paid: string; balance: string; dueDate: string }, voice: Voice, sentBefore: number): Rendered; // balance ≤ 0 → invoicePaid
  export function bookerRouteList(v: { bookerName: string; routeDay: string; areas: string; customers: { name: string; amount: string; daysLate: number; serious: boolean }[] }, voice: Voice): string;
  export function bookerAlert(v: { bookerName: string; name: string; area: string; amount: string; dueDate: string; daysLate: number; phone: string }, voice: Voice, sentBefore: number): Rendered;
  ```
  - **Inputs.** Amounts come in as raw decimal strings; dates come in as date keys.
  - **The signature** goes on its own line in place of the spec's `{signature}` token, with a single `\n` before it.
  - **The booker messages are not sent in Part 2.** They live here so Part 4 can reuse them.

- [ ] **Step 1: Write the failing tests.** Assert whole strings, so the verbatim copy is pinned.
  - **Every version of every group,** in both languages:
    - reminder 1 a, b and c; reminder 2 a and b; short a, b and c; thanks a and b; thanks-clear a and b; invoice a and b; invoice-paid a; booker alert a and b.
    - Each is checked against the spec's table text, with an example `Voice` of `{ sender:'Naimat', shop:'Naimat Traders', currency:'PKR' }`.
  - **Then:**

  ```ts
  it('signs reminder 1 and the invoice with sender and shop, others with sender only, and falls back to the shop')
  // The addressAs → name fallback is the caller's job and is tested in Task 7's render tests.
  it('replaces the booker sentence when there is no booker') // 'Hamara numainda jald aap se raabta karega.' / 'ہمارا نمائندہ جلد آپ سے رابطہ کرے گا۔'
  it('leaves out "aap ne {paid} de diye" from invoice a when nothing was paid')
  it('formats amounts and dates') // '12500.00' → 'Rs 12,500' / '12,500 روپے'; '12500.50' → 'Rs 12,500.50'; USD → 'USD 12,500' / '12,500 USD'; '2026-10-08' → '8 October' / '8 اکتوبر'
  it('rotates versions by the number sent before') // sentBefore 0,1,2,3 on reminder1 → a,b,c,a
  it('lists booker customers most days late first, adds the stress sentence only for serious, caps at 15 with the tail line, and has a no-late version')
  ```

- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement `templates.ts`.** Copy the text verbatim from the spec tables. Use no symbols or labels beyond what the spec shows.
- [ ] **Step 4: Run the tests and see them pass.**
- [ ] **Step 5: Commit**: `git commit -m "feat(whatsapp): human Roman Urdu and Urdu message templates"`.

---

### Task 6: WhatsApp settings: language, sender, thank-you and the preview

**Files:**
- Modify: `server/src/modules/whatsapp/settings.ts`, `messages.schema.ts`, `whatsapp.controller.ts`, `whatsapp.routes.ts`
- Test: `server/tests/integration/whatsapp-settings.test.ts` (new). Move the settings cases out of `whatsapp-reminders.test.ts` into it.

**Interfaces:**
- Consumes: the `templates.ts` functions and `getRecoverySettings`.
- Produces:
  - **Settings view.**
    - `WhatsAppSettingsView` becomes `{ autoSendInvoices; autoSendInvoicesSince; remindersEnabled; remindersSince; autoSendThankYou; autoSendThankYouSince; messageLanguage: MessageLanguage; senderName: string | null }`.
    - `reminderFrequency`, `reminderWeekday` and `reminderMonthDay` are gone from the view and from `updateSettingsSchema`. Their columns stay.
  - **Settings changes.** `updateSettingsSchema` accepts `autoSendInvoices`, `remindersEnabled`, `autoSendThankYou`, `messageLanguage`, and `senderName` (trimmed, at most 40 characters, "Keep the name under 40 characters."; an empty value is saved as null).
  - **Preview.**
    - `GET /api/whatsapp/settings/preview?language=ROMAN_URDU|URDU` returns `{ data: { group: TemplateGroup; label: string; text: string }[] }`, gated by `whatsapp.manage`.
    - It returns one entry per customer-facing group, using version a:
      - reminder 1, reminder 2, short reminder;
      - thank-you and thank-you (clear);
      - new invoice and new invoice (paid).
    - Example values: `addressAs` 'Ahmed bhai', amount '12500', booker 'Imran', invoice number 'INV-000123'.
    - The due date is today + `agreedDays`. The shop name and sender come from the real settings.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('starts Roman Urdu, no sender, thank-you off')
  it('starts the thank-you clock when switched on and clears it when off; saving on again keeps it')
  it('starts the reminders clock when switched on') // remindersSince set; off → null
  it('saves the language and sender; a blank sender is stored as null; 41 characters is refused')
  it('no longer reports or accepts the old schedule fields') // GET has no reminderFrequency; PUT {reminderFrequency:'DAILY'} alone → 422 'No changes were supplied.'
  it('previews every group in the chosen language with the real shop name') // URDU → texts contain 'روپے'
  it('refuses the preview without whatsapp.manage')
  ```

- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.** The `since` logic copies the `autoSendInvoices` pattern already in `updateSettings`. Delete the `scheduleChanged` branch.
- [ ] **Step 4: Run the tests and see them pass.**
- [ ] **Step 5: Commit**: `git commit -m "feat(whatsapp): message language, sender name, thank-you switch and preview"`.

---

### Task 7: The ladder sweeper and the reminder render

**Files:**
- Create: `server/src/modules/whatsapp/ladder.ts`
- Delete: `server/src/modules/whatsapp/reminders.ts`, `server/tests/unit/whatsapp-reminders.test.ts`
- Rewrite: `server/tests/integration/whatsapp-reminders.test.ts`. Keep the queue-order and "don't message" cases that still apply; this removes the 2 failing English-caption tests.
- Modify: `server/src/server.ts` (start and stop `ladderSweeper` instead of `reminderScheduler`), `render.ts`, `outbox.ts`, `worker.ts`, `messages.controller.ts`, `server/tests/integration/whatsapp-bulk.test.ts` and `server/tests/unit/whatsapp-worker.test.ts` (the first imports `REMINDER_PRIORITY`, which now comes from `ladder.ts`; the second has a fake `markSent` that gains the `templateGroup` argument)
- Create: `server/src/modules/whatsapp/voice.ts`
- Test: `server/tests/unit/whatsapp-ladder.test.ts`, `server/tests/integration/whatsapp-reminders.test.ts`

**Interfaces:**
- Consumes: `getRecoveryStatuses`, `ladderStepDate`, `reminderMessage`, `getSettings`, `getRecoverySettings`.
- Produces:
  - **Ladder store and sweeper.**
    - `LadderStore` interface with `settings()`, `recoverySettings()`, `timezone()`, `candidates(now)` (eligible customers with their statuses), `alreadyQueued(keys: string[])`, `remindedSince(customerIds, since)`, `queue(…)`, `skip(…)`.
    - `class LadderSweeper { start(); stop(); sweep(): Promise<{ queued: number; skipped: number; waiting: number }> }`.
    - `ladderSweeper`, `startLadderSweeper()`, `REMINDER_PRIORITY = 10`.
    - `ladderDedupeKey(customerId, status, step): string`.
  - **Outbox changes.**
    - `EnqueueInput` gains `reminderStep?: number | null`, `paymentId?: string | null`.
    - `Outgoing` text and document results gain an optional `templateGroup?: TemplateGroup`.
    - `OutboxStore.markSent(id, waMessageId, now, templateGroup?: string | null)` stores it.
  - **Rotation.** `sentBefore(customerId, group)` counts `WhatsAppMessage` rows with `status: 'SENT'`, that `customerId` and that `templateGroup`.
  - **Message log.** `MessageView.reminderStep: number | null`. The summary of a ladder reminder is `Reminder <step> of <maxReminders>`.
  - **Voice.** `voiceFor(): Promise<Voice>` builds the `Voice` from the business and WhatsApp settings. It lives in `voice.ts` because Task 8 uses it too.
  - **Booker.** `bookerFor(customerId): Promise<string | null>`:
    - the name of the `orderBooker` on the customer's latest invoice that has an `orderBookerId`, by `date` then `createdAt`;
    - failing that, the first `UserRoute` user on the customer's area, by `assignedAt`;
    - otherwise null.

- [ ] **Step 1: Write the failing tests.**
  - **Unit** (`whatsapp-ladder.test.ts`), against a fake `LadderStore`, in the style of the old unit test:

  ```ts
  it('queues the latest step reached, with its dedupe key, priority 10, reminderStep and expiry at the start of step date + 3 days')
  it('does nothing when disconnected, switched off, or outside the sending window')
  it('does not queue a step that is already queued') // alreadyQueued returns the key
  it('waits a day when any reminder went to the customer in the last 24 hours, and does not lose the step')
  it('sends only the latest step after downtime') // E1 on 24 Oct with nothing queued → step 4 only
  it('does not send a step whose date is before remindersSince, but sends the next one')
  it('skips paused, opted-out, inactive and no-phone customers, and CLEAR/NOT_DUE/NEEDS_VISIT ones')
  it('starts a new ladder after a reset') // new clockDate → new key, step 1
  it('orders by overdue amount, biggest first, 100 at a time')
  ```
  - **Integration** (`whatsapp-reminders.test.ts`), against the database:

  ```ts
  it('queues reminder 1 on day 8 and is idempotent across sweeps and restarts')
  it('counts a manual bulk reminder towards the 24-hour gap')
  it('renders reminder 1 in Roman Urdu with addressAs, the overdue amount, the due date and the signature')
  it('renders reminder 2 with the booker of the latest invoice, else the area booker, else the no-booker line')
  it('renders in Urdu when the setting is Urdu')
  it('rotates: the second reminder-1 text to a customer is version b') // seed a SENT row with templateGroup 'reminder1'
  it('skips at send time when the customer has paid, been paused, opted out or been deactivated, with a reason')
  it('renders a manual reminder with the short wording and the full balance, still attaching the statement when asked')
  it('shows "Reminder 2 of 6" in the message log')
  it('sends a person’s message and a new invoice ahead of queued ladder reminders') // kept from old suite
  ```

- [ ] **Step 2: Run the tests and see them fail.**

- [ ] **Step 3: Implement.**
  - **Sweeper.** `LadderSweeper` keeps the timer, stop and connection-gating shape of `ReminderScheduler`.
  - **Gap check.** `remindedSince` counts `kind: 'REMINDER'` rows with `createdAt >= now − 24h` and a status other than `SKIPPED` or `CANCELLED`.
  - **Rendering a ladder reminder** (`reminderStep` set):
    - Compute the status for this customer.
    - Skip with a reason when the overdue amount is 0, or the customer is paused, opted out or inactive.
    - The amount is the overdue amount now.
    - Use the main or resumed step's own due date and `daysLate`.
  - **Rendering a manual reminder** (`reminderStep` null):
    - It keeps today's rule: skip when the balance is ≤ 0.
    - It uses the short wording with the full balance.
  - **Both kinds** take `addressAs`, falling back to the customer's name.
  - **The skip reasons**, word for word:
    - "The customer has paid since this reminder was queued."
    - "Reminders are paused for this customer."
    - "The customer is marked “Don’t message”."
    - "The customer is inactive."

- [ ] **Step 4: Run all WhatsApp suites** (`npm --prefix server test -- tests/unit/whatsapp tests/integration/whatsapp`). Everything passes except the 3 `whatsapp-documents` caption tests, which Task 8 fixes.

- [ ] **Step 5: Commit**: `git commit -m "feat(whatsapp): reminder ladder replaces the period scheduler"`.

---

### Task 8: Thank-you sweeper and the new invoice caption

**Files:**
- Create: `server/src/modules/whatsapp/auto-thanks.ts`
- Modify: `server/src/server.ts`, `render.ts` (`THANKS` and the invoice caption), `messages.controller.ts` (`describe` of THANKS gives "Thank-you for a payment")
- Fix: `server/tests/integration/whatsapp-documents.test.ts` — the 3 caption tests that fail on master:
  - The invoice caption now asserts the new wording.
  - The statement caption, whose wording is unchanged by this spec, asserts the current Roman Urdu text.
- Test: `server/tests/unit/whatsapp-auto-thanks.test.ts`, `server/tests/integration/whatsapp-thanks.test.ts`

**Interfaces:**
- Consumes: `voiceFor`, `thankYouMessage`, `invoiceMessage`, `getRecoverySettings`, rotation `sentBefore`, and `GRACE_MS` / `EXPIRY_MS` from `auto-invoices.ts`.
- Produces: `class ThankYouSweeper`, `thankYouSweeper`, `startThankYouSweeper()`, built in the same shape as `InvoiceSweeper`.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('queues one thank-you per customer PAYMENT after the switch, after 2 minutes, within 48 hours') // key thanks:<paymentId>, kind THANKS, paymentId set
  it('never thanks a payment taken on the sale') // ledger entry has invoiceId
  it('leaves out opted-out customers and customers with no phone; shows a bad number as skipped')
  it('does not count a thank-you towards the 24-hour reminder gap')
  it('renders the thank-you with the amount and the balance left, and the clear wording when nothing is left')
  it('skips at send time when the payment’s ledger entry is gone') // reason 'The payment is no longer on the customer’s account.'
  it('captions an invoice with the new wording, due date = invoice date + agreedDays, and the paid-in-full wording when nothing is owed')
  it('leaves out the paid clause when nothing was paid on the sale')
  ```

- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **Candidates:** `CustomerTransaction` rows with `type: 'PAYMENT'`, `invoiceId: null` and `referenceType: 'PAYMENT'`, inside the `[since, now − grace]` window, for customers that have a phone and have not opted out, with no `WhatsAppMessage` carrying the matching `thanks:` key.
  - **Invoice caption values:**
    - `{balance}` is the customer's ledger balance now.
    - `{total}` and `{paid}` come from the invoice document.
- [ ] **Step 4: Run the whole server suite** (`npm --prefix server test`). Expected: everything passes, the 5 old WhatsApp failures included. Then run `npm --prefix server run lint` and `npm --prefix server run typecheck`.
- [ ] **Step 5: Commit**: `git commit -m "feat(whatsapp): thank-you messages and the new invoice caption"`.

---

### Task 9: Client: Credits list, ledger page, customer form

**Files:**
- Create: `client/src/features/recovery/recovery-status-badge.tsx`, `recovery-status-badge.test.tsx`, `use-pause-reminders.ts`
- Modify:
  - `client/src/features/payments/payments.api.ts`: add `RecoveryBrief`, `RecoveryDetail`, `OutstandingRow.recovery`, `Ledger.recovery`, and `OutstandingQuery.recovery` / `sort`.
  - `payments-page.tsx`, `ledger-page.tsx`.
  - `client/src/features/customers/customers.api.ts`, `customer-form-dialog.tsx`.
- Test: `payments-page.test.tsx`, `ledger-page.test.tsx`, `customers-page.test.tsx`

**Interfaces:**
- Consumes: the Task 4 API.
- Produces:
  - `RecoveryStatusBadge({ status, paused })`. It shows:
    - `LATE`: warning tone, "Late".
    - `WARNING`: danger tone, "⚠ Warning".
    - `NEEDS_VISIT`: danger tone, "Needs a visit".
    - `paused`: an extra neutral "Paused" badge.
    - `CLEAR` / `NOT_DUE`: nothing.
  - `pauseReminders(id)`, `resumeReminders(id)`. Both invalidate `['credits']` and `['customers']`.

- [ ] **Step 1: Write the failing tests**

  ```tsx
  it('shows Overdue, Due date and Days late columns and the status badge on customer rows only')
  it('sends recovery and sort from the new filters and resets to page 1') // FilterSelect labels 'Recovery' and 'Sort'
  // Recovery options: All owing / Late / Warning / Needs a visit / Paused; Sort: Biggest balance / Most days late
  it('shows the status, overdue amount, due date and next reminder on a customer ledger') // "Next reminder: 2 of 6 on 16 Oct 2026"
  it('pauses and resumes from the ledger page, only with customers.manage')
  it('offers Pause/Resume in the credits row actions with customers.manage')
  it('saves "Bulane ka naam (messages mein)" on create and edit, blank as null')
  ```

- [ ] **Step 2: Run the tests and see them fail.**

  Run: `npm --prefix client test -- src/features/payments src/features/customers src/features/recovery`.

- [ ] **Step 3: Implement.**
  - **Credits list.**
    - The new columns follow the `creditLimit` customer-only spread.
    - Dates use the client's existing date formatter.
    - The filters go in `useListFilters` defaults.
    - The row Pause/Resume is an icon button beside Adjust.
  - **Ledger page.** The status block goes under the header, as a `StatTile` group.
  - **Customer form.** `addressAs` is wired at every point `notes` is wired (`FIELDS`, `emptyValues`, reset, create, update diff, field).
- [ ] **Step 4: Run the tests and see them pass.** Then run `npm --prefix client run typecheck` and `npm --prefix client run lint`.
- [ ] **Step 5: Commit**: `git commit -m "feat(recovery): status, filters and pause on the credits list and customer ledger"`.

---

### Task 10: Client: Recovery settings, WhatsApp settings, message log; staff guide

**Files:**
- Create: `client/src/features/recovery/recovery-settings.api.ts`, `recovery-settings-panel.tsx`, `recovery-settings-panel.test.tsx`, `client/src/features/whatsapp/message-preview.tsx`
- Modify: `client/src/features/business/settings-page.tsx` (a new tab `{ id: 'recovery', label: 'Recovery', needs: PERMISSIONS.BUSINESS_MANAGE }`), `client/src/features/whatsapp/whatsapp.api.ts`, `automatic-sending-card.tsx`, `message-log.tsx`
- Update tests: `reminders-settings.test.tsx`, `automatic-sending-card.test.tsx`, `message-log.test.tsx`, `settings-page.test.tsx`
- Create: `docs/RECOVERY.md`

**Interfaces:**
- Consumes: Task 1 (`/recovery-settings`), Task 6 (settings and preview) and Task 7 (`reminderStep` and the summary).
- Produces: `recoverySettingsQueryKey = ['recovery-settings']`.

- [ ] **Step 1: Write the failing tests**

  ```tsx
  it('edits the five recovery numbers with react-hook-form + zod and shows the server field errors')
  // labels: 'Agreed payment days', 'Reminder 2 on day', 'Then remind every (days)', 'Most reminders', 'Warning from day'
  it('shows the reminder days the numbers produce') // 'Reminders go on days 8, 15, 19, 23, 27 and 31.'
  it('hides the Recovery tab without business.manage')
  it('no longer shows How often / On / On day')
  it('saves the message language, the sender name on blur, and the thank-you switch')
  it('shows the preview in the chosen language') // 'Preview messages' button → list of label + text
  it('labels a ladder reminder "Reminder 2 of 6" in the log')
  ```

- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
  - **Recovery settings panel.** Model it on `business-settings-form.tsx`.
  - **Language select.** Its options are "Roman Urdu" and "اردو (Urdu)".
  - **Reminders text.** The reminders section text becomes: "Late customers get a reminder on each day of the ladder set in Settings → Recovery, at most one a day."
  - **Message log.** The summary comes from the server, so the log component needs no logic beyond what is already there. Assert it with a fixture.
  - **Staff guide.** `docs/RECOVERY.md` explains, in simple English, for shop staff:
    - what Late, Warning and Needs a visit mean;
    - how the ladder runs, and the reset rule;
    - pause and resume;
    - the settings;
    - the language and sender name.

    Every claim must be checked against the code.
- [ ] **Step 4: Run the full client suite** (`npm --prefix client test`), then `typecheck` and `lint`. Expected: all pass.
- [ ] **Step 5: Commit**: `git commit -m "feat(recovery): recovery and WhatsApp message settings, log labels, staff guide"`.
