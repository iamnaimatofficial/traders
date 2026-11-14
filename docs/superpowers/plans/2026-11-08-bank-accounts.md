# Bank Accounts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the shop record which bank account each non-cash payment goes into or comes out of, see
each account's details and its received and paid-out totals, and mark one account as the default.

**Architecture:**
- **Server.** A new `bank-accounts` module (schema, service, controller, routes) follows the
  `payment-methods` module. One resolver, `resolveBankAccount`, is called beside `resolvePaymentMethod`
  on every path that creates a `Payment`, so all of them follow the same rules.
- **Client.** Bank accounts get a Settings panel, a picker that appears in payment forms when the
  method is not cash, a Money page that shows the totals per account, and an offline snapshot so the
  sale form works offline.

**Tech Stack:** Express 4, Prisma 7 (PrismaPg), Postgres, zod, vitest + supertest; React, Vite,
TanStack Query, react-hook-form, Tailwind, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-08-bank-accounts-design.md`

## Global Constraints

- `client/index.html` is not touched.
- Money is `Decimal(14, 2)` and is returned to the client as a string (use the existing
  `decimalToString`).
- Field limits:
  - `bankName`: 1–80 characters
  - `accountTitle`: 1–120 characters
  - `accountNumber`: 4–40 characters, trimmed
  - `iban`: optional; stored without spaces and in upper case; must match
    `/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/`
- **Snapshot label** on a payment: `"<bankName> · <accountNumber>"`. The separator is a middle dot
  (U+00B7) with a space on each side.
- **Error copy, word for word:**
  - "Cash does not go into a bank account."
  - "Choose an active bank account."
  - "Another active account already has this number."
  - "Choose another default before deactivating this account."
- **Permissions:**
  - list: any signed-in user
  - create and edit: `business.manage`
  - summary and per-account payments: `payments.view`
- **No "bank balance"** figure appears anywhere.
- **Existing payments** are not backfilled. They keep null in `bankAccountId` and `bankAccountLabel`.
- **Commits** go on a feature branch `feature/bank-accounts`, never on `master`.

## Review Focus

- **The method is free text that matches no configured method** (an older client or an import). Treat
  it as non-cash: fall back to the default account and never refuse. Owned by Task 2.
- **An offline sale queued with an account that is deactivated before it syncs.** The sync gets the
  field error, and the outbox shows the sale as needing attention instead of dropping it. Owned by
  Task 6.
- **Two administrators press "Make default" on different accounts at the same moment.** Exactly one
  default remains, and neither request returns a 500. Owned by Task 1.
- **The payment form opens before the account list has loaded.** The picker must not choose an
  account and then switch to another one. Owned by Task 4.
- **A device whose payment-method snapshot was saved in the old shape (a list of names).** The sale
  form must still load offline and still hide the picker for Cash. Owned by Task 4.

---

## File map

**Server**
- Create:
  - `server/prisma/migrations/20261108000000_bank_accounts/migration.sql`
  - `server/src/modules/bank-accounts/bank-account.schema.ts`
  - `server/src/modules/bank-accounts/bank-account.service.ts`: CRUD, `resolveBankAccount`
  - `server/src/modules/bank-accounts/bank-account-report.service.ts`: summary and per-account
    payments
  - `server/src/modules/bank-accounts/bank-account.controller.ts`
  - `server/src/modules/bank-accounts/bank-account.routes.ts`
  - Tests: `server/tests/integration/bank-accounts.test.ts`,
    `server/tests/integration/bank-account-payments.test.ts`
- Modify:
  - `server/prisma/schema.prisma`
  - `server/src/app.ts` (register the router)
  - `server/src/modules/payments/payment.schema.ts`
  - `server/src/modules/payments/payment.service.ts`
  - `server/src/modules/invoices/invoice.schema.ts`
  - `server/src/modules/invoices/invoice.service.ts` (lines ~645–663 create, ~1078–1090 draft
    post)

**Client**
- Create:
  - `client/src/features/bank-accounts/bank-accounts.api.ts`
  - `client/src/features/bank-accounts/use-bank-accounts.ts`
  - `client/src/features/bank-accounts/bank-account-select.tsx`
  - `client/src/features/bank-accounts/bank-accounts-panel.tsx`
  - `client/src/features/bank-accounts/bank-accounts-page.tsx`
  - Tests: `bank-account-select.test.tsx`, `bank-accounts-panel.test.tsx` and
    `bank-accounts-page.test.tsx`, all in `client/src/features/bank-accounts/`
- Modify:
  - `client/src/features/payment-methods/use-payment-methods.ts` (options with `isCash`)
  - `client/src/features/offline/snapshots.ts` (add the `bankAccounts` key)
  - `client/src/features/payments/payment-dialog.tsx`
  - `client/src/features/payments/payments.api.ts`
  - `client/src/features/payments/payments-page.tsx`
  - `client/src/features/invoices/invoice-form-page.tsx`
  - `client/src/features/invoices/invoices.api.ts`
  - `client/src/features/business/settings-page.tsx`
  - `client/src/app/routes.tsx`
  - `client/src/components/nav-model.ts`

**Docs**
- Create: `docs/BANK_ACCOUNTS.md`

---

### Task 1: Data model and bank account CRUD API

**Files:**
- Modify: `server/prisma/schema.prisma`
- Create: `server/prisma/migrations/20261108000000_bank_accounts/migration.sql`
- Create: the `bank-account.schema.ts`, `bank-account.service.ts`, `bank-account.controller.ts` and
  `bank-account.routes.ts` files under `server/src/modules/bank-accounts/`
- Modify: `server/src/app.ts` (mount at `/api/bank-accounts`, next to `paymentMethodsRouter`)
- Test: `server/tests/integration/bank-accounts.test.ts`

**Interfaces:**
- Produces:
  - `BankAccountView { id: string; bankName: string; accountTitle: string; accountNumber: string; iban: string | null; isDefault: boolean; active: boolean; createdAt: Date; updatedAt: Date }`
  - `listBankAccounts(query: { active?: boolean }): Promise<BankAccountView[]>`, not paginated (a shop
    has a handful of accounts), ordered default first, then `bankName` ascending
  - `createBankAccount(input: CreateBankAccountInput): Promise<BankAccountView>`
  - `updateBankAccount(id: string, input: UpdateBankAccountInput): Promise<BankAccountView>`
  - `bankAccountLabel(row: { bankName: string; accountNumber: string }): string`
  - Routes: `GET /api/bank-accounts?active=true`, `POST /api/bank-accounts`,
    `PATCH /api/bank-accounts/:id`. List responses use the `{ data: [...] }` envelope that
    `/api/payment-methods` uses.

- [ ] **Step 1: Add the schema and the migration**

  `schema.prisma`:
  - Add `model BankAccount` with the fields above (`bankName`, `accountTitle`, `accountNumber`,
    `iban String?`, `isDefault Boolean @default(false)`, `active Boolean @default(true)`,
    timestamps, and the relation `payments Payment[]`).
  - On `Payment`, add `bankAccountId String? @db.Uuid` and `bankAccountLabel String?`, a relation
    `bankAccount BankAccount? @relation(fields: [bankAccountId], references: [id], onDelete: Restrict)`,
    and `@@index([bankAccountId, date])`.

  The migration SQL is what `prisma migrate diff` generates, plus two partial unique indexes that
  Prisma cannot express:
  ```sql
  CREATE UNIQUE INDEX "BankAccount_single_default" ON "BankAccount" ("isDefault") WHERE "isDefault";
  CREATE UNIQUE INDEX "BankAccount_active_number" ON "BankAccount" ("accountNumber") WHERE "active";
  ```

  Run: `npm --prefix server run build`. Expected: Prisma generates the client and `tsc` passes.

- [ ] **Step 2: Write the failing tests** in `bank-accounts.test.ts`, using the same setup as
  `payment-methods.test.ts`: `resetDatabase`, `createBusinessRecord`, an administrator and a staff
  user, `signIn`.

  ```ts
  it('makes the first account the default')
  // POST {bankName:'Meezan Bank', accountTitle:'Naimat Traders', accountNumber:'0101-2345678'}
  // → 201, body.isDefault === true

  it('does not make a second account the default')
  // second POST → isDefault false

  it('moves the default when another account is made default')
  // PATCH second {isDefault:true} → list: second.isDefault true, first false

  it('leaves exactly one default when two make-default requests race')
  // Promise.all of PATCH A {isDefault:true} and PATCH B {isDefault:true}
  // → both statuses in [200, 409], neither is 500
  // → prisma.bankAccount.count({where:{isDefault:true}}) === 1

  it('refuses to deactivate the default while another active account exists')
  // PATCH default {active:false} → 409, message 'Choose another default before deactivating this account.'

  it('lets the only active account be deactivated, leaving no default')
  // single account, PATCH {active:false} → 200, isDefault false

  it('never makes a reactivated account the default')

  it('refuses a duplicate number among active accounts but allows it against an inactive one')
  // 422/409 with fieldErrors.accountNumber ['Another active account already has this number.']

  it('normalises the IBAN and rejects a malformed one')
  // 'pk36 scbl 0000 0011 2345 6702' → stored 'PK36SCBL0000001123456702'; 'XX' → fieldErrors.iban

  it('lists active accounts, default first, for any signed-in user')
  // staff GET ?active=true → 200

  it('refuses create and edit without business.manage')
  // staff POST → 403, staff PATCH → 403
  ```

- [ ] **Step 3: Run the tests and see them fail**

  Run: `npm --prefix server test -- tests/integration/bank-accounts.test.ts`. Expected: FAIL with a
  404 on `/api/bank-accounts`.

- [ ] **Step 4: Implement the schema, service, controller and routes**

  - **Schema.** `createBankAccountSchema`, and an update schema where every field is optional plus
    `isDefault: z.literal(true).optional()` and `active: z.boolean().optional()`. The IBAN is
    normalised in the schema with `.transform`.
  - **Service, all writes.** Every write runs in one `prisma.$transaction`.
  - **Service, create.** The new account becomes the default when no active default exists.
  - **Service, make default.** Run `updateMany({ where: { isDefault: true, id: { not: id } }, data: { isDefault: false } })`
    and then set the target. The partial unique index is the real guard: map Prisma `P2002` on
    `BankAccount_single_default` to `conflict('Another change to the default happened at the same time. Try again.')`.
  - **Service, deactivate the default.** Refused with `conflict` and the copy in Global Constraints,
    unless no other active account exists. In that case set `isDefault: false` as well.
  - **Duplicate number.** Map `P2002` on `BankAccount_active_number` to
    `duplicateField('accountNumber', 'Another active account already has this number.')`.
  - **Activation changes.** Reactivating or deactivating never touches `isDefault`, except in the
    sole-account case above.

- [ ] **Step 5: Run the tests and see them pass**

  Run: `npm --prefix server test -- tests/integration/bank-accounts.test.ts`. Expected: all PASS.

- [ ] **Step 6: Commit**

  ```bash
  git add server/prisma server/src/modules/bank-accounts server/src/app.ts server/tests/integration/bank-accounts.test.ts
  git commit -m "feat(bank-accounts): bank account model and admin API"
  ```

---

### Task 2: Link payments to bank accounts on every write path

**Files:**
- Modify: `server/src/modules/bank-accounts/bank-account.service.ts` (add `resolveBankAccount`)
- Modify: `server/src/modules/payments/payment.schema.ts`, `server/src/modules/payments/payment.service.ts`
- Modify: `server/src/modules/invoices/invoice.schema.ts`, `server/src/modules/invoices/invoice.service.ts`
- Test: `server/tests/integration/bank-account-payments.test.ts`

**Interfaces:**
- Consumes: `BankAccount` from Task 1, and `resolvePaymentMethod` from `payment-method.service.ts`.
- Produces:
  - `resolveBankAccount(input: { paymentMethodId: string | null; bankAccountId?: string }, client: Client): Promise<{ bankAccountId: string | null; bankAccountLabel: string | null }>`
  - `createPaymentSchema` and the invoice create schema gain
    `bankAccountId: z.string().uuid('Choose an active bank account.').optional()`.
  - `PaymentView` gains `bankAccountId: string | null` and `bankAccountLabel: string | null`.

`resolveBankAccount` rules, in order:
1. Look up the method's `isCash` by `paymentMethodId`. A null id (free text that matches no method)
   counts as **not cash**.
2. **Cash** with a `bankAccountId`: throw `unprocessable('Cash does not go into a bank account.', { fieldErrors: { bankAccountId: ['Cash does not go into a bank account.'] } })`.
   Cash without an account returns nulls.
3. **Not cash** with a `bankAccountId`: the account must exist and be active, otherwise `unprocessable`
   with `fieldErrors.bankAccountId: ['Choose an active bank account.']`.
4. **Not cash** without a `bankAccountId`: use the active default. With no default, return nulls.
5. Return the id and the label from `bankAccountLabel(row)`.

- [ ] **Step 1: Write the failing tests** in `bank-account-payments.test.ts`. The setup is the
  standard payment methods (`ensureDefaultPaymentMethods`), a customer, a supplier, and the accounts
  "Meezan Bank · 0101" (default) and "HBL · 0202".

  ```ts
  it('stores the chosen account and its label on a bank payment')
  // POST /api/payments {partyType:'CUSTOMER', paymentMethod:'Bank', paymentMethodId:bankId, bankAccountId:hbl}
  // → body.payment.bankAccountId === hbl, bankAccountLabel === 'HBL · 0202'

  it('falls back to the default account when a bank payment names none')
  it('saves a bank payment without an account when there is no default')

  it('treats a method that matches nothing as not cash and uses the default')
  // paymentMethod:'Cheque' (no such method) → bankAccountLabel 'Meezan Bank · 0101'

  it('refuses an account on a cash payment')
  // → 422, fieldErrors.bankAccountId ['Cash does not go into a bank account.']

  it('saves a cash payment with no account')

  it('refuses an inactive account')
  // → fieldErrors.bankAccountId ['Choose an active bank account.']

  it('links supplier payments the same way')

  it('applies the rules to money taken on a sale')
  // POST /api/invoices {paidAmount:'500', paymentMethod:'Bank', bankAccountId:hbl, clientRequestId}
  // → the Payment row has the HBL id and label

  it('applies the default to money taken when a draft is posted')
  // a draft with paidAmount, business default method 'Bank' → POST /:id/post → payment has the default account

  it('replays an offline sale idempotently without a second payment')
  // the same clientRequestId twice → one Payment, same bankAccountId

  it('keeps the old label on existing payments when an account is renamed')
  ```

- [ ] **Step 2: Run the tests and see them fail**

  Run: `npm --prefix server test -- tests/integration/bank-account-payments.test.ts`. Expected: FAIL
  because `bankAccountId` is undefined in the responses.

- [ ] **Step 3: Implement `resolveBankAccount` and call it on every path**

  - **Shared pattern.** On each path, call
    `const method = await resolvePaymentMethod(...)`, then
    `...method, ...(await resolveBankAccount({ paymentMethodId: method.paymentMethodId, bankAccountId: input.bankAccountId }, tx))`
    in the `data`.
  - **Paths:** `payment.service.ts` `postPayment` (line ~201), `invoice.service.ts` create (~654) and
    draft post (~1084).
  - **Draft post.** It passes no `bankAccountId`. Drafts don't carry one, so they always fall back
    to the default.
  - **View.** Add both fields to `paymentSelect` and `PaymentView` / `toView`.

- [ ] **Step 4: Run the tests and see them pass**

  Run: `npm --prefix server test -- tests/integration/bank-account-payments.test.ts tests/integration/payments.test.ts tests/integration/invoices.test.ts tests/integration/payment-methods.test.ts`.
  Expected: all PASS. The existing suites still pass, because cash payments are unchanged.

- [ ] **Step 5: Commit**

  ```bash
  git commit -am "feat(bank-accounts): link every payment write path to a bank account"
  ```

---

### Task 3: The summary and per-account payments endpoints

**Files:**
- Create: `server/src/modules/bank-accounts/bank-account-report.service.ts`
- Modify: `bank-account.schema.ts`, `bank-account.controller.ts`, `bank-account.routes.ts`
- Test: extend `server/tests/integration/bank-account-payments.test.ts`

**Interfaces:**
- Consumes: `PaymentView` and `toView` from `payment.service.ts` (export `toView` and `paymentSelect`
  if they are not exported yet, so payments are rendered one way), and `localDateBounds` from
  `utils/date-range.ts`, the same range handling the payment log uses.
- Produces:
  - `GET /api/bank-accounts/summary?dateFrom&dateTo` →
    `{ data: BankAccountSummaryRow[] }`, where
    `BankAccountSummaryRow { account: BankAccountView | null /* null = Not recorded */; receivedCount: number; receivedTotal: string; paidOutCount: number; paidOutTotal: string }`
  - `GET /api/bank-accounts/:id/payments?dateFrom&dateTo&page&pageSize` →
    `{ data: PaymentView[], total }`. `:id` is a uuid or the literal `none`.
  - Query params use `localDateField` (the same names as the payment log: `dateFrom`, `dateTo`).

Rules:
- **Which accounts are listed:** every active account, plus inactive accounts that have payments in
  the range.
- **The "Not recorded" row** counts payments with `bankAccountId IS NULL` whose method is not cash
  (`paymentMethodId` is null, or the method's `isCash` is false). It appears only when its count is
  greater than 0.
- **Direction:** received = `partyType CUSTOMER`, paid out = `partyType SUPPLIER`.
- **One query:** a single grouped SQL query (`GROUP BY "bankAccountId", "partyType"`), not one query
  per account.

- [ ] **Step 1: Write the failing tests**

  ```ts
  it('totals received and paid out per account for a date range')
  // HBL: two customer payments 1,000 + 500, one supplier payment 300
  // → {receivedCount:2, receivedTotal:'1500.00', paidOutCount:1, paidOutTotal:'300.00'}

  it('includes the range edges in shop time')
  // payment at 23:30 Asia/Karachi on dateTo is counted; one at 00:10 the day after is not

  it('shows a Not recorded row only for non-cash payments without an account')
  // an old Bank payment with null account → account null, count 1; a Cash payment is not in it

  it('lists an inactive account that has payments in the range, and hides one that has none')

  it('lists one account’s payments newest first, and the Not recorded ones with id none')

  it('requires payments.view')
  // a role without it → 403 on both endpoints
  ```

- [ ] **Step 2: Run the tests and see them fail.** Expected: 404 on `/summary`.

- [ ] **Step 3: Implement the report service, the controller and the routes.** Register `/summary`
  before `/:id` routes, so `summary` isn't parsed as an id.

- [ ] **Step 4: Run the tests and see them pass**

  Run: `npm --prefix server test -- tests/integration/bank-account-payments.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git commit -am "feat(bank-accounts): received and paid-out totals per account"
  ```

---

### Task 4: Client data layer and the account picker

**Files:**
- Create: `client/src/features/bank-accounts/bank-accounts.api.ts`,
  `client/src/features/bank-accounts/use-bank-accounts.ts`,
  `client/src/features/bank-accounts/bank-account-select.tsx`
- Modify: `client/src/features/offline/snapshots.ts` (add `'bankAccounts'` to `SNAPSHOT_KEYS`),
  `client/src/features/payment-methods/use-payment-methods.ts`
- Test: `client/src/features/bank-accounts/bank-account-select.test.tsx`,
  `client/src/features/offline/snapshots.test.ts`

**Interfaces:**
- Consumes: the Task 1 and Task 3 endpoints.
- Produces:
  - `bank-accounts.api.ts`: `BankAccount` (mirrors `BankAccountView`, with string dates),
    `fetchBankAccounts(query: { active?: boolean }, signal?)`, `createBankAccount(payload)`,
    `updateBankAccount(id, payload)`, `fetchBankAccountSummary(query: { dateFrom?: string; dateTo?: string }, signal?)`,
    `fetchBankAccountPayments(id: string | 'none', query, signal?)`, and
    `bankAccountsQueryKey = ['bank-accounts'] as const`.
  - `useActiveBankAccounts(): { accounts: BankAccount[]; isReady: boolean }`. It uses
    `withOfflineCopy('bankAccounts', …)` and the query key `['bank-accounts', 'active']`.
  - `usePaymentMethodOptions(): { options: readonly { name: string; isCash: boolean }[]; isReady: boolean }`
    - Its snapshot `paymentMethods` now stores `{ name, isCash }[]`.
    - A saved snapshot that is a `string[]` (the old shape) is normalised to
      `{ name, isCash: name.toLowerCase() === 'cash' }`.
    - The fallback is `[{name:'Cash',isCash:true},{name:'Bank',isCash:false},{name:'Other',isCash:false}]`.
    - `usePaymentMethodNames()` keeps its signature and maps over the options.
  - `isCashMethod(options, name): boolean | undefined`. It returns `undefined` when the name is not
    one of the options.
  - `BankAccountSelect({ methodName: string; value: string; onChange: (id: string) => void } & SelectProps)`
    - It renders nothing unless `isCashMethod(...) === false` and at least one account exists.
    - When `value === ''` and the accounts have loaded, it calls `onChange(defaultAccount.id)` once.
    - It never chooses before `isReady`.
    - Option text: `"<bankName> · <accountNumber>"`, with `" (default)"` added after the default
      account.
    - It keeps and shows an unknown `value` marked "(not active)", the same pattern
      `PaymentMethodSelect` uses.
    - When the method changes to Cash, the parent clears the value. The component doesn't.

- [ ] **Step 1: Write the failing tests**

  ```tsx
  it('is hidden for Cash')
  it('appears for Bank with the default account already chosen')
  it('does not choose an account before the list has loaded')
  // a delayed fetch; onChange not called until it resolves, then called once with the default id
  it('is hidden when no accounts exist')
  it('keeps an inactive account that a record already uses, marked (not active)')
  // snapshots.test.ts:
  it('reads a payment-method snapshot saved as a list of names')
  // the stored ['Cash','Bank'] → options [{name:'Cash',isCash:true},{name:'Bank',isCash:false}]
  ```

- [ ] **Step 2: Run the tests and see them fail.**
  Run: `npm --prefix client test -- src/features/bank-accounts src/features/offline/snapshots.test.ts`.

- [ ] **Step 3: Implement the API module, the hooks and the component.**

- [ ] **Step 4: Run the tests and see them pass.** Run the same command, plus
  `src/features/payment-methods`. Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git commit -am "feat(bank-accounts): client data layer and account picker"
  ```

---

### Task 5: Settings panel

**Files:**
- Create: `client/src/features/bank-accounts/bank-accounts-panel.tsx`
- Modify: `client/src/features/business/settings-page.tsx` (render `<BankAccountsPanel />` after
  `<PaymentMethodsPanel />` on the `reference` tab, only when the user has `business.manage`)
- Test: `client/src/features/bank-accounts/bank-accounts-panel.test.tsx`

**Interfaces:**
- Consumes: `fetchBankAccounts`, `createBankAccount`, `updateBankAccount`, and `bankAccountsQueryKey`
  from Task 4. Invalidates `['bank-accounts']` after every write.

The panel follows `payment-methods-panel.tsx` for its layout, dialog, `useServerErrors` and toasts:
- **Each row:** bank name, title, number, a "Default" badge, Edit, "Make default" (hidden on the
  default) and Deactivate/Reactivate.
- **Deactivating the default:** the button is disabled, with the hint
  "Choose another default first." while another active account exists.
- **Dialog fields:** Bank name, Account title, Account number, IBAN (optional). The IBAN is shown in
  groups of four.

- [ ] **Step 1: Write the failing tests**

  ```tsx
  it('lists accounts with the default marked')
  it('adds an account and shows server field errors on the right field')
  // the server answers 409 fieldErrors.accountNumber → the message appears under Account number
  it('makes another account the default')
  it('disables Deactivate on the default with the hint')
  it('is not rendered for a user without business.manage')
  ```

- [ ] **Step 2: Run the tests and see them fail.**
  Run: `npm --prefix client test -- src/features/bank-accounts/bank-accounts-panel.test.tsx`.

- [ ] **Step 3: Implement the panel and wire it into the settings page.**

- [ ] **Step 4: Run the tests and see them pass.** Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git commit -am "feat(bank-accounts): settings panel"
  ```

---

### Task 6: The picker in payment forms, offline sales, and the payment log column

**Files:**
- Modify: `client/src/features/payments/payment-dialog.tsx`,
  `client/src/features/payments/payments.api.ts`,
  `client/src/features/payments/payments-page.tsx`,
  `client/src/features/invoices/invoice-form-page.tsx`,
  `client/src/features/invoices/invoices.api.ts`
- Test: the existing `payments-page.test.tsx` and `invoice-form-page.test.tsx`, a new
  `payment-dialog.test.tsx` if none exists, and `client/src/features/offline/outbox.test.ts`

**Interfaces:**
- Consumes: `BankAccountSelect` and `usePaymentMethodOptions` from Task 4.
- Produces:
  - The payment payload type and the invoice create payload type gain `bankAccountId?: string`.
  - `Payment` (client) gains `bankAccountId: string | null` and `bankAccountLabel: string | null`.
  - **Behaviour in both forms.** A form field `bankAccountId: string` (default `''`) sits under the
    method.
    - When the method becomes cash, the form sets `bankAccountId` to `''`.
    - The payload carries `bankAccountId` only when it is not empty.
    - In the sale form, the picker shows only when `paidAmount > 0` and the method is not cash.
  - **Offline.** A queued sale's payload already holds the whole create body, so `bankAccountId`
    travels with it. A sync that comes back with `fieldErrors.bankAccountId` is shown by the
    existing outbox "needs attention" path. No new outbox code is expected; the test proves it.
  - **Payment log.** A new column `{ key: 'bankAccount', header: 'Account', render: row => row.bankAccountLabel ?? '—' }`
    goes right after the `paymentMethod` column.

- [ ] **Step 1: Write the failing tests**

  ```tsx
  it('receive payment: picking Bank shows the account picker with the default, and it is sent')
  it('receive payment: switching back to Cash hides the picker and sends no account')
  it('sale form: the picker appears only when money is taken by a non-cash method')
  it('sale form offline: the queued sale keeps bankAccountId')
  it('outbox: a sync refused with fieldErrors.bankAccountId is kept as needing attention')
  it('payment log shows the Account column, with — when empty')
  ```

- [ ] **Step 2: Run the tests and see them fail.**
  Run: `npm --prefix client test -- src/features/payments src/features/invoices src/features/offline`.

- [ ] **Step 3: Implement it in the two forms, the API types and the log column.**

- [ ] **Step 4: Run the tests and see them pass.** Run the same command. Expected: PASS, with the
  existing tests unchanged.

- [ ] **Step 5: Commit**

  ```bash
  git commit -am "feat(bank-accounts): choose the account when taking or paying money"
  ```

---

### Task 7: The bank accounts page

**Files:**
- Create: `client/src/features/bank-accounts/bank-accounts-page.tsx`
- Modify:
  - `client/src/app/routes.tsx`: `/bank-accounts`, inside
    `<RequirePermission anyOf={[PERMISSIONS.PAYMENTS_VIEW]} />`
  - `client/src/components/nav-model.ts`: an item after "Payments & credits" with label
    "Bank accounts", the `Landmark` icon from lucide-react,
    `anyOf: [PERMISSIONS.PAYMENTS_VIEW]`, and keywords `['bank', 'account', 'iban', 'transfer']`
- Test: `client/src/features/bank-accounts/bank-accounts-page.test.tsx`

**Interfaces:**
- Consumes: `fetchBankAccountSummary` and `fetchBankAccountPayments` from Task 4.

The page:
- **Date range:** the same date-range control the payment log uses, with the same default.
- **One card per summary row:**
  - bank name, title, number with a copy button, and IBAN
  - "Received: N payments, Rs X" and "Paid out: N payments, Rs Y"
  - the "Not recorded" card has the title "Not recorded" and the note "Bank payments recorded
    without an account."
- **Clicking a card** opens that account's payment list below the cards. The list is paginated and
  uses the payment log's columns.
- **No balance figure.**

- [ ] **Step 1: Write the failing tests**

  ```tsx
  it('shows a card per account with received and paid-out totals')
  it('shows the Not recorded card only when the summary has it')
  it('opens an account’s payments when its card is clicked')
  it('copies the account number')
  ```

- [ ] **Step 2: Run the tests and see them fail.**
  Run: `npm --prefix client test -- src/features/bank-accounts/bank-accounts-page.test.tsx`.

- [ ] **Step 3: Implement the page, the route and the nav item.**

- [ ] **Step 4: Run the tests and see them pass.** Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git commit -am "feat(bank-accounts): bank accounts page"
  ```

---

### Task 8: Docs and full verification

**Files:**
- Create: `docs/BANK_ACCOUNTS.md`. It covers what an account is, the default, which payments ask
  for one, the fallback to the default, what "Not recorded" means, why there is no balance, and the
  permissions. It is written for shop staff, in the style of `docs/BULK_STOCK_ENTRY.md`.

- [ ] **Step 1: Run the full checks**

  Run: `npm run lint && npm run typecheck && npm test`. Expected: 0 lint errors, 0 type errors, and
  every suite passing. If a suite reports "skipped" because the database probe timed out under load,
  run it again with the machine idle.

- [ ] **Step 2: Check it in the real app** (the `run` skill, browser-driven):
  1. In Settings, add two accounts and make the second one the default.
  2. Receive a bank payment from a customer and confirm the default is preselected.
  3. Make a sale with a paid amount by Bank.
  4. Switch the network to offline, queue a sale by Bank, then switch back online and let it sync.
  5. Open Bank accounts and confirm the totals.
  6. Take a screenshot of each screen and look at it.

- [ ] **Step 3: Commit**

  ```bash
  git add docs/BANK_ACCOUNTS.md
  git commit -m "docs: bank accounts guide"
  ```
