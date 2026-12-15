# Order Booking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (chosen: Native, in this session) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Order bookers take temporary orders on a phone (also offline); admin or cashier reviews them and turns them into a confirmed or draft sale.

**Architecture:** Bookings live in two new tables and a new server module `modules/bookings`. Approval runs the existing sale-creation code inside one transaction that also closes the booking. The client gets `features/bookings` and reuses the existing offline queue and device copies.

**Tech Stack:** Express 4, Prisma 7, PostgreSQL, zod 3, Vitest + Supertest; React, TanStack Query, React Hook Form, Tailwind, IndexedDB.

**Spec:** `docs/superpowers/specs/2026-12-14-order-booking-design.md`

## Global Constraints

- A booking changes no stock, no ledger, no invoice number and appears in no report until approved.
- A waiting booking expires **3 days** after the server received it. Booking records are deleted **30 days** after they are approved, rejected or expired. Invoices are never deleted by this.
- Bookers cannot change prices; discount (amount or percent, per line and on the order) is allowed. No money is collected in a booking.
- Variants are the product's selling units (`ProductUnit`). No new variant system.
- New permission `bookings.review` (Administrator, Staff). Order Booker loses `invoices.create` and `customers.manage`.
- Sign-in lasts **7 days** for users with `orders.book` and without `invoices.create`; others keep `SESSION_TTL`.
- Booking numbers are `BK-000001`.
- Messages a person reads are plain English and say what to do.
- No git repository: there are no commit steps. The pre-change copy in the scratchpad `baseline/` is the diff base.
- Never touch the PostgreSQL on port 5432. Tests use the temporary one on 5499.

## Review Focus

1. The same order sent twice (lost answer, retry) must make one booking. → Task 1 test `replays a repeated clientRequestId`.
2. Two people approving the same order must make one invoice. → Task 1 test `approves only once under concurrency`.
3. An order older than 3 days must not be approvable, even if nothing has swept it. → Task 1 test `refuses to approve an expired booking`.
4. Stock sold out between booking and confirm: confirm fails, the booking stays waiting. → Task 1 test `keeps the booking waiting when stock is short`.
5. A booker reading or changing another booker's order or customer must be refused. → Task 1 test `keeps each booker to their own`.

---

## File Structure

Server
- `prisma/schema.prisma`, `prisma/migrations/20261214000000_order_bookings/migration.sql`
- `src/modules/bookings/{booking.schema,booking.service,booking.approval,booking.controller,booking.routes,booking.sweeper}.ts`
- `src/modules/invoices/invoice.service.ts` (split `createInvoice`; hook `discardDraft`)
- `src/modules/roles/permissions.ts`, `src/modules/customers/customer.routes.ts`, `src/modules/auth/{session,auth.service,auth.controller}.ts`, `src/app.ts`, `src/server.ts`

Client
- `src/features/bookings/` : `bookings.api.ts`, `book-order-page.tsx`, `product-browser.tsx`, `unit-sheet.tsx`, `order-cart.tsx`, `my-bookings.tsx`, `booked-orders-page.tsx`, `booking-review-page.tsx`
- `src/features/offline/`: `outbox.ts`, `outbox-panel.tsx`, `offline-sync.tsx`, `snapshots.ts`
- `src/app/routes.tsx`, `src/components/{nav-model,app-shell}`, `src/features/auth/permissions.ts`, `src/test/session.ts`, `sw/service-worker.js`

---

### Task 1: Database, permissions, sign-in, booking API

**Files:**
- Create: the migration, the six booking server files, `server/tests/integration/bookings.test.ts`
- Modify: schema, `permissions.ts`, `customer.routes.ts`, `session.ts`, `auth.*`, `invoice.service.ts`, `app.ts`, `server.ts`, `tests/helpers/database.ts` (truncate the new tables), `client/src/features/auth/permissions.ts`, `client/src/test/session.ts`

**Interfaces (Produces):**

```ts
// invoice.service.ts
export async function writeInvoice(tx: Prisma.TransactionClient, input: CreateInvoiceInput, actorId: string):
  Promise<{ id: string; invoiceNumber: string }>;   // everything createInvoice did inside its transaction

// session.ts
export function sessionTtlFor(permissions: readonly string[]): string;  // '7d' or env.SESSION_TTL
export function issueSessionToken(payload: SessionPayload, ttl?: string): string;

// booking.service.ts — Actor = { id: string; permissions: string[] }
export type BookingState = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
export interface BookingView {
  id: string; number: string; state: BookingState;
  bookerId: string; bookerName: string;
  customerId: string | null; customerName: string;
  newCustomer: { name: string; phone: string | null; address: string | null; areaId: string | null; areaName: string | null } | null;
  subtotal: string; itemDiscount: string; discount: string; total: string; notes: string | null;
  bookedAt: string; receivedAt: string; expiresAt: string; closedAt: string | null; closedByName: string | null;
  rejectReason: string | null; invoiceId: string | null; invoiceNumber: string | null; invoiceStatus: 'DRAFT'|'POSTED'|'CANCELLED'|null;
  itemCount: number;
  items: { productId: string; productName: string; unitId: string | null; unitName: string; conversion: string;
           quantity: string; unitPrice: string; discountType: 'AMOUNT'|'PERCENT'; discountValue: string;
           discount: string; lineTotal: string; listPrice: string; inStock: string; productActive: boolean;
           imagePath: string | null }[];
}
```

**HTTP (all under `/api/bookings`):**

| Method, path | Permission | Body / query | Answer |
|---|---|---|---|
| POST `/` | orders.book | `{clientRequestId, customerId? \| newCustomer?, items[], discount, notes, bookedAt?}` | 201 view; 200 on replay |
| GET `/` | orders.book or bookings.review | `status=waiting\|all`, `page`, `pageSize` | list; a booker (no review) sees own only |
| GET `/pending-count` | bookings.review | | `{count}` |
| GET `/:id` | either | | view; another booker's → 404 |
| PATCH `/:id` | bookings.review | `{customerId?, items?, discount?, notes?, bookerId?: uuid\|null}` | view |
| DELETE `/:id` | orders.book | | 204; own and waiting only |
| POST `/:id/approve` | bookings.review and invoices.create | `{mode:'confirm'\|'draft', paidAmount?, paymentMethod?, bankAccountId?}` | `{booking, invoiceId, invoiceNumber}` |
| POST `/:id/reject` | bookings.review | `{reason}` | view |

`items[]` = `invoiceItemSchema` (`{productId, unitId?, quantity, unitPrice, discountType, discountValue}`), 1–200, quantity > 0, one line per product+unit.

- [ ] **Step 1: Write failing tests** in `bookings.test.ts`, one `it` per rule:
  `creates a booking without touching stock, ledger or invoice numbers` (number `BK-000001`, `currentStock` unchanged, `customerTransaction.count()===0`, `invoice.count()===0`, expiresAt − receivedAt = 3 days) · `replays a repeated clientRequestId` · `refuses empty, zero quantity, duplicate line, foreign unit, customer outside routes` · `keeps each booker to their own` · `lets a booker delete only a waiting order` · `requires a registered customer before approval` · `confirms into a posted invoice` (stock down by qty×conversion, orderBookerId = booker, date = now, paid amount recorded) · `saves a draft that takes no money` (paidAmount → 422; stock unchanged) · `returns the booking to waiting when its draft is discarded` · `approves only once under concurrency` (two parallel approves → one 200, one 409, one invoice) · `keeps the booking waiting when stock is short` · `refuses to approve an expired booking` · `rejects with a reason` · `purges closed bookings after 30 days, never the invoice` · `gives the roles the new permissions` · `lets bookers read customers and pause reminders but not edit` · `signs a booker in for 7 days and staff for SESSION_TTL` (cookie Max-Age 604800 vs 28800).
- [ ] **Step 2:** Run `npx vitest run tests/integration/bookings.test.ts` — expected FAIL (404s, missing table).
- [ ] **Step 3: Schema and migration.** Enum `BookingStatus {PENDING APPROVED REJECTED}`; `OrderBooking`, `OrderBookingItem` as in the spec; `Business.nextBookingNumber Int @default(1)`; `invoiceId` unique, `onDelete: SetNull`. Migration also inserts `bookings.review` for slugs `administrator`, `staff`; deletes `invoices.create`, `customers.manage` from `order-booker`; increments `tokenVersion` for users of those three roles.
- [ ] **Step 4:** Permissions catalogue, seeds, per-route customer permissions, 7-day sign-in.
- [ ] **Step 5:** Split `writeInvoice` out of `createInvoice`; booking service, approval (lock booking row `FOR UPDATE` → check waiting and not expired → `writeInvoice` → close booking), routes, sweeper (hourly: delete closed > 30 days), draft-discard hook.
- [ ] **Step 6:** Run the new tests, then the whole server suite; `npm run typecheck && npm run lint`. Expected: all pass.

### Task 2: Book order page

**Files:** Create `features/bookings/{bookings.api,book-order-page,product-browser,unit-sheet,order-cart,my-bookings,cart}.ts(x)`, `book-order-page.test.tsx`, `cart.test.ts`; Modify routes, nav-model, product-options (add `category`), customers page (read-only without `customers.manage`), payments/ledger pause button (also `orders.book`), dashboard/invoice "New sale" buttons hidden without `invoices.create`.

**Interfaces (Produces):**

```ts
// cart.ts — pure
export interface CartLine { productId: string; productName: string; unitId: string; unitName: string; conversion: string;
  quantity: string; unitPrice: string; discountType: 'AMOUNT'|'PERCENT'; discountValue: string }
export function addToCart(lines: CartLine[], line: CartLine): CartLine[];   // same product+unit adds quantity
export function cartTotals(lines: CartLine[], orderDiscount: string): { subtotal: number; itemDiscount: number; total: number };
export function toBookingPayload(draft: OrderDraft, clientRequestId: string, bookedAt: string): CreateBookingPayload;
```

Route `/order-booking` behind `orders.book`; tabs "New order" and "My bookings". Grid/Table choice in `localStorage['naimat.booking.view']`; unfinished order in `localStorage['naimat.booking.draft.<userId>']`.

- [ ] Failing tests: `adds the same product and unit to one line`; `shows pictures and both views`; `picks a unit and sends the order with the list price`; `blocks an out-of-stock product`; `has no price field`; `needs an area for a new customer when the booker has routes`; `deletes a waiting order`.
- [ ] Implement; run tests; `npm run typecheck && npm run lint`.

### Task 3: Booked orders list and review

**Files:** Create `booked-orders-page.tsx`, `booking-review-page.tsx`, their tests; Modify routes (`/bookings`, `/bookings/:id` behind `bookings.review`), nav-model (badge `pendingBookings`), app-shell, `customer-form-dialog.tsx` (prop `defaults?: {name?,phone?,address?,areaId?}`).

- [ ] Failing tests: `lists waiting orders with NEW badge and time left`; `disables Confirm until the customer is registered`; `registers the customer with the booker's details`; `saves edits before confirming`; `rejects with a reason`; `warns on short stock and changed price`.
- [ ] Implement; run tests, typecheck, lint.

### Task 4: Offline

**Files:** Modify `outbox.ts`, `outbox-panel.tsx`, `offline-sync.tsx`, `snapshots.ts`, `sw/service-worker.js` and their tests.

**Interfaces:** an outbox entry gains `kind?: 'sale' | 'booking'` (absent = sale) and `booking?: CreateBookingPayload`; `queueBooking(userId, userName, payload, summary): Promise<OutboxSale>`. A booking entry posts to `/bookings`. `queued-stock.ts` ignores booking entries. Snapshot key `areas` added. Device loads snapshots when the user has `invoices.create` or `orders.book`, then fetches every product picture in the background. `MAX_UPLOADS` 400 → 3000.

- [ ] Failing tests: `queues a booking when offline and sends it once`; `keeps a refused booking with its reason`; `does not subtract booked quantities from stock`; `opens Book order from device copies`.
- [ ] Implement; run whole client suite, typecheck, lint, build.

### Task 5: Final checks

- [ ] Both suites, typecheck, lint, both builds.
- [ ] Run the app on the temporary database; in the built-in browser walk: booker books (new customer) → office registers, edits, confirms → draft path → offline order then reconnect.
- [ ] One fresh reviewer over the diff against `baseline/`; fix what it finds.
- [ ] Stop the temporary servers and database; remove any file added only for testing.
