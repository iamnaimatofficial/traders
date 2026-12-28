# Online orders: connecting the shop to the POS

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer sees real products, prices and stock in the shop, and the order lands in Booked orders, where the office confirms it and moves it along while the customer follows it.

**Architecture:** An online order is an ordinary `OrderBooking` with `source = ONLINE` and no booker, so confirming it makes a sale through the approval that exists today. The browser never talks to the POS: the Next.js server does, through a small `/api/shop` part of the POS that needs a shared key. The office gets a source, a filter and a status panel in Booked orders, and one new settings page.

**Tech Stack:** POS server: Express 4, Prisma 7, PostgreSQL, TypeScript. POS web: React 19, TanStack Query, TypeScript. Shop: Next.js 16.5, React 19.3, JavaScript. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-27-customer-ordering-design.md`

## The owner's answers (27 December 2026)

| Question | Answer | What it means here |
|---|---|---|
| Who sees prices? | Everyone | No sign-in anywhere in the shop |
| Packets or cartons? | Every unit, each with its proper price | The base unit and every active selling unit are offered at their own selling price. A unit priced 0 is left out |
| Smallest order, delivery charge? | Smallest order Rs 1,000, changeable by the admin | `Business.onlineMinimumOrder`, default 1000, in Settings. 0 turns it off |

Assumed, because the answer did not say: there is no delivery charge, and the smallest order is the same for delivery and collection.

## Global Constraints

- Shop code is JavaScript; POS server and POS web stay TypeScript.
- No commit, push, live migration or live server change without a separate yes. Tasks end with green tests, not a commit.
- Never use the PostgreSQL on port 5432. Tests use a throwaway one on `127.0.0.1:5499`.
- The server sets every price. The shop sends product, unit and quantity, and the total the customer saw, only to be compared.
- No answer to the shop holds a cost, a supplier, a balance, a credit limit, a staff name, a registered customer's name, or stock above the low level.
- Nothing is online until the owner ticks it.
- Order secrets and phone numbers never go in a web address or a log line.
- Bookers' orders behave exactly as before; every existing test stays green unchanged, except where a type gains a field.
- Plain words on every screen; the POS keeps its current look.

## Review Focus

1. **Two customers send the last carton in the same second.** One order is made; the other is told how many are left. (Task 4)
2. **An online order saved as a draft sale.** Its stock is still on the shelf and must stay promised. (Task 2)
3. **The POS is switched off or slow.** The shop still opens with what it last knew; Place order says it could not confirm, keeps the cart, and the second press makes no second order. (Tasks 6 and 7)
4. **A real product, not a sample:** no picture, one unit, three units, a price of Rs 12.50, two products with one name. (Task 6)
5. **The office changes the items of a waiting online order.** The customer sees the order as it is now, and that the shop changed it. (Tasks 4 and 5)

## Decisions made here

- **No column for the order's secret.** It is an HMAC of the order's id with the server's own secret, so there is nothing to leak from the database, and a repeated send can give it back.
- **The status is worked out, not stored twice.** Pending, Confirmed and Cancelled come from the booking and its sale, so cancelling the sale or discarding its draft is right by itself. Only the four later steps are stored.
- **An online order waits 7 days, not 3,** so a holiday does not throw orders away. After that the customer sees it as cancelled. Finished online orders are kept for a year.
- **The office rejects an online order; it cannot delete one.** A deleted order would vanish from the customer's phone without a word.
- **A wrong step can be put right.** Choosing an earlier step removes the later ones.
- **`/api/shop` sits before the general request limit.** Every customer arrives from the shop server's one address, so that limit would close the shop for all of them. It has its own, counted by the customer's address, which the shop passes on.
- **Not now:** WhatsApp messages on each step, customer accounts, online payment.

---

### Task 1: Orders without a booker

**Files:**
- Create: `server/prisma/migrations/20261227000000_online_orders/migration.sql`
- Modify: `server/prisma/schema.prisma`, `server/src/modules/bookings/booking.service.ts`, `booking.lifecycle.ts`, `server/src/modules/gps/staff.service.ts`
- Test: `server/tests/integration/online-bookings.test.ts`, `server/tests/unit/booking-lifecycle.test.ts`

**Interfaces — produces:**
- Enums `BookingSource { BOOKER ONLINE }`, `DeliveryMethod { DELIVER COLLECT }`, `OrderStep { PROCESSING READY DISPATCHED DELIVERED }`
- `OrderBooking`: `source` (default `BOOKER`), `bookerId` optional, `delivery DeliveryMethod?`, `cancelledByCustomer Boolean @default(false)`, `shopEditedAt DateTime?`, `steps OrderStepChange[]`; index on `[source, status]`
- `OrderStepChange { id, bookingId (cascade), step, at, byId? }`, unique on `[bookingId, step]`
- `Product`: `showOnline Boolean @default(false)`, `featured Boolean @default(false)`; `Business`: `onlineMinimumOrder Decimal(14,2) @default(1000)`
- `ONLINE_ORDER_LIFE_MS` (7 days), `ONLINE_ORDER_KEEP_MS` (365 days)
- `BookingSummary`: `source`, `bookerId: string | null`, `bookerName: string | null`, `online: { name; phone; address; delivery; cancelledByCustomer } | null`
- Exported for Task 4: `priceBooking`, `takeBookingNumber(tx): Promise<string>` (moved out of `createBooking`)

- [ ] **Step 1: Write the failing tests.** Make rows directly with Prisma.
  - `the staff map ignores online orders`: one booker order of 500 and one online order of 900 today; `GET /api/gps/staff` answers 200 and its order total is 500.
  - `an online order is listed for the office with no booker`: `source` is `ONLINE`, `bookerName` is `null`, `online.phone` is `03001234567`, also after a registered customer is chosen.
  - `a booker never sees an online order`: `GET /api/bookings` leaves it out; `GET /api/bookings/:id` answers 404.
  - `online orders are not swept away after 30 days`: closed 31 days ago, a booker's order goes and the online one stays; closed 366 days ago, it goes too.
  - `a discarded draft gives an online order 7 days again`, and a booker's order 3.
  - `an online order cannot be deleted`: `DELETE` answers 409, "Reject this order instead, so the customer can see it."
  - `changing the items of an online order is marked`: `shopEditedAt` is set when items or discount change, and stays null when only the customer is chosen.
- [ ] **Step 2: Run them** (`npx vitest run tests/integration/online-bookings.test.ts`). Expected: FAIL, unknown field `source`.
- [ ] **Step 3: Write the schema and the migration.** It only adds, and drops `NOT NULL` from `bookerId`. Check that `prisma migrate diff` from the migrations to the schema is empty.
- [ ] **Step 4: Write the code.** In `staff.service.ts` the day's orders are read with `bookerId: { not: null }`. `purgeOldBookings` and `returnBookingToWaiting` treat the two sources apart.
- [ ] **Step 5: Run the new tests, then every booking, GPS, invoice and unit-migration test, and the type check.** Expected: PASS.

### Task 2: What the shop may know

**Files:**
- Create: `server/src/modules/shop/{shop.routes,shop.controller,shop.schema,shop-access,catalogue.service,availability}.ts`
- Modify: `server/src/app.ts`, `server/src/config/env.ts`, `server/src/middleware/rate-limit.ts`, `server/.env.example`
- Test: `server/tests/integration/shop-catalogue.test.ts`, `server/tests/unit/shop-access.test.ts`

**Interfaces — produces:**
- `SHOP_API_KEY` (optional, at least 32 characters). Not set: every `/api/shop` address answers 404. Header `x-shop-key`, compared in constant time; wrong: 401
- `x-shop-client`: the customer's address, believed only after the key. `shopLimiter(name, limit, windowMs, keyOf?)`, using `ipKeyGenerator` for IPv6. Limits for one address: reading 600 per 15 minutes, placing 30 per hour, finding 20 per 15 minutes. They are loose because many customers of one mobile network share an address. Finding also allows only 10 tries per hour for one order number, which is what stops somebody guessing its phone number
- `availableStock(client: Tx | typeof prisma, productIds?: string[]): Promise<Map<string, Prisma.Decimal>>`: `currentStock`, less waiting online orders that have not expired, less online orders whose sale is still a draft, never below 0
- `GET /api/shop/catalogue`:

```ts
{ minimumOrder: string,
  categories: { id, name }[],
  products: { id, slug, name, sku, barcode, description, categoryId,
              image: string | null, featured: boolean, popular: number | null,
              units: { id, name, size: string, price: string }[],        // largest first
              stock: { state: 'in' | 'low' | 'out', left: string | null } }[] }
```

- [ ] **Step 1: Write the failing tests.**
  - `is closed without a key`: not set 404, wrong 401, right 200.
  - `shows only what the owner put online`: inactive, not ticked, and priced 0 are all left out.
  - `offers every active unit at its own price`: pcs 10, dozen 115, carton 540 come back carton, dozen, pcs; a retired unit and one priced 0 are missing.
  - `never tells more than it should`: the exact list of keys of a product, a unit and `stock` is asserted, and the whole answer does not contain the purchase price, wholesale price or supplier used in the test.
  - `gives the number left only when it is low`: threshold 5, stock 100 gives `in` and `left: null`; stock 4 gives `low` and `"4"`; `minimumStock` 20 with stock 15 gives `low`; a product sold only by the carton of 60 with 59 left gives `out`.
  - `keeps promised stock back`: stock 10; a waiting online order of 6 leaves 4; the same order saved as a draft sale still leaves 4; confirmed, 4 (now from `currentStock`); rejected or expired, 10; a booker's waiting order changes nothing.
  - `two products with one name get two addresses`: `spicy-nimko-woow-sn-001` and `spicy-nimko-woow-sn-002`.
  - `popular`: ranked by the number of posted sales in 30 days, at most 10.
  - `reads the client address only with the right key`.
- [ ] **Step 2: Run them.** Expected: FAIL, 404.
- [ ] **Step 3: Write it.** Mount the router after `/health` and before `apiRateLimiter`, with `refreshStorageUsage` inside it, since pictures go through `offerPicture`. Read the catalogue in one transaction with a fixed number of queries, however many products there are.
- [ ] **Step 4: Run them, then `app-wiring.test.ts` and the type check.** Expected: PASS.

### Task 3: Settings, Online shop

**Files:**
- Create: `client/src/features/online-shop/{online-shop-section.tsx,online-shop.api.ts,online-shop-section.test.tsx}`
- Modify: `server/src/modules/business/{business.schema,business.service}.ts`, `server/src/modules/products/{product.schema,product.service,product.controller,product.routes}.ts`, `client/src/features/settings/{settings-sections,settings-screens}.ts`, `client/src/features/business/business.api.ts`, `client/src/features/products/{products.api.ts,product-form-page.tsx}`
- Test: `server/tests/integration/products-online.test.ts`, `business.test.ts`

**Interfaces — produces:**
- `PUT /api/business` accepts `onlineMinimumOrder` (money, 0 or more), and `GET` returns it
- `PATCH /api/products/online`, needs `products.manage`: `{ productIds: string[] (1 to 500) | 'all', showOnline?: boolean, featured?: boolean }` answers `{ changed: number }`. `'all'` means every active product. Declared before `/:id`
- `ProductView` gains `showOnline` and `featured`; the list takes `online=true|false`; create and update accept both

- [ ] **Step 1: Write the failing server tests:** the smallest order starts at 1000, saves 1500 and 0, and refuses -1; `'all'` ticks active products only; a cashier gets 403; an empty change gets 422.
- [ ] **Step 2: Run, see them fail, write it, run again.** Expected: PASS.
- [ ] **Step 3: Write the failing web tests** for the new section, "Online shop", in the group "Your business". Each part is shown only to those who may use it (`business.manage`, `products.manage`).
  - A money field "Smallest order", with "Customers cannot place an order below this. Enter 0 for no limit."
  - Products with a search, a switch "Show in shop" and a star "Featured" on each row, and the buttons "Show all" and "Hide all", both of which ask first. The top line says "24 of 60 products are in the shop."
  - A row warns "No picture" or "No selling price"; a product with no price says it will not appear.
- [ ] **Step 4: Write the section, and add the same two switches to the product form.** Run the web tests, type check and lint. Expected: PASS.

### Task 4: Placing, following and cancelling an order

**Files:**
- Create: `server/src/modules/shop/{shop-order.service,shop-order.view,order-secret}.ts`
- Modify: `server/src/modules/shop/{shop.routes,shop.controller,shop.schema}.ts`
- Test: `server/tests/integration/shop-orders.test.ts`, `server/tests/unit/shop-order-view.test.ts`

**Interfaces**
- Consumes: `priceBooking`, `takeBookingNumber`, `lockBooking`, `availableStock`, `lockProducts`, `localDateKey`
- Produces: `orderSecret(bookingId): string`, HMAC-SHA256 of `shop-order:<id>` with `JWT_SECRET`, base64url, compared in constant time
- Produces: `customerStatus(booking): 'pending' | 'confirmed' | 'processing' | 'ready' | 'dispatched' | 'delivered' | 'cancelled'`

| Request (all `POST /api/shop/…`) | Body | Answer |
|---|---|---|
| `cart/check` | `{ items: { productId, unitId, quantity }[] }` | `{ problems, total }` |
| `orders` | `{ requestId, items, expectedTotal, delivery, name, phone, address, notes }` | 201 `{ order, secret }`; 200 for a repeat; 409 `{ problems }`; 422 field errors |
| `orders/read` | `{ orders: { number, secret }[] }`, at most 50 | the ones that match; the rest are left out |
| `orders/find` | `{ number, phone }` | `{ order, secret }` or 404 |
| `orders/cancel` | `{ number, secret }` | the order, or 409 |

Problems: `{ kind: 'gone', productId, unitId }`, `{ kind: 'less', productId, unitId, left }`, `{ kind: 'price', total }`, `{ kind: 'minimum', minimum, total }`.

`order`: `number, status, delivery, name, phone, address, notes, placedAt, total, changedByShop, reason, history: { status, at }[], lines: { productId, unitId, name, unitName, quantity, price, sum }[]`.

Statuses: waiting is pending; approved with a draft sale is still pending; approved with a posted sale is its latest step, or confirmed; rejected, expired, or a cancelled sale is cancelled.

- [ ] **Step 1: Write the failing tests.**
  - `an order lands in Booked orders`: 2 cartons at 540 and 3 pcs at 10, total 1110; it is `ONLINE`, waiting, has a `BK-` number and no booker; stock, ledgers and invoices are untouched.
  - `prices come from the POS`: a body with `unitPrice: "1"` still totals 1110; an `expectedTotal` of 1000 gives 409 `price` with 1110.
  - `the smallest order`: 999.99 is refused with `minimum`, 1000 is taken, and with the setting at 0 so is 10.
  - `never more than there is`: cartons and pieces of one product are counted together; 11 of 10 gives `less` with `left: 10`; a fraction or 0 gives 422.
  - `the last carton goes once`: two different orders sent together for the last one give one 201 and one 409.
  - `sent twice is one order`: the same `requestId` five times at once makes one row; every answer has the same number and secret. A `requestId` belonging to a booker's order gives 409 and shows nothing of it.
  - `phone numbers`: `0321 1234567`, `+923211234567` and `923211234567` are saved as `03211234567`; `12345` gives 422.
  - `only the secret opens an order`: a wrong secret, another order's secret, and a booker's order number are all left out.
  - `find`: needs the right number and phone; a wrong phone and an unknown number give the same 404.
  - `cancel`: a waiting order becomes cancelled and its stock is free again; a confirmed one, or one saved as a draft, gives 409 "The shop has already started on this order. Call the shop to cancel it."; cancelling at the same moment as the office confirms leaves exactly one of the two.
  - `customerStatus`: one row for each line of the table above, and a history in order of time.
  - `after the office matches a registered customer, the shop still shows the name the customer typed`.
- [ ] **Step 2: Run them.** Expected: FAIL, 404.
- [ ] **Step 3: Write it.** In one transaction: lock the products in id order, read stock and prices, compare, take the number, write. That is the order a sale locks in, so the two cannot block each other. The customer's details go in the `newCustomer…` columns, so registering or matching a customer works as it does today. A clash on `clientRequestId` answers with the first order, as in `createBooking`.
- [ ] **Step 4: Run them, then the whole server suite in parts.** Expected: PASS.

### Task 5: The office

**Files:**
- Create: `server/src/modules/bookings/booking.steps.ts`, `client/src/features/bookings/online-order-panel.tsx` with its test
- Modify: `server/src/modules/bookings/{booking.schema,booking.routes,booking.controller,booking.service}.ts`; in `client/src/features/bookings/`: `bookings.api.ts`, `booking-status.ts`, `booked-orders-page.tsx`, `booked-order-actions.tsx`, `booking-review-page.tsx`, `booking-view-dialog.tsx`, `review-customer.tsx`
- Test: `server/tests/integration/online-steps.test.ts` and the existing web tests beside each screen

**Interfaces — produces:**
- `POST /api/bookings/:id/step`, needs `bookings.review`: `{ step: OrderStep | null }`; `null` goes back to Confirmed. Answers `BookingView`, which gains `steps: { step, at, byName }[]`
- `GET /api/bookings?source=all|booker|online` (default `all`)

- [ ] **Step 1: Write the failing server tests:** steps may be skipped; an earlier step removes the later ones; the shop reads the new status at once; `DISPATCHED` on a collection gives 422; a waiting, rejected, draft or cancelled order and a booker's order give 409; a booker gets 403; the filter returns the right orders.
- [ ] **Step 2: Run, see them fail, write it, run again.** Expected: PASS.
- [ ] **Step 3: Write the failing web tests,** as in the mockups "Your POS":
  - The column "Order booker" becomes "Taken by". An online order shows the badge "Online" there; a filter offers Everyone, Bookers, Online.
  - The review page says "Placed online on …" and shows name, phone (a call link), delivery or collection, address and notes, also after a customer is matched.
  - "Use this customer" also matches `+92 321 1234567` with `03211234567`: the last ten digits are compared.
  - An online order has no Delete button. Its reject dialog says "The customer will see this reason."
  - A confirmed online order shows the panel with its steps, the time and who pressed each; "Dispatched" is missing for a collection.
  - A cancelled one says "Cancelled by the customer".
- [ ] **Step 4: Write it. Run the web tests, type check and lint.** Expected: PASS.

### Task 6: Real products in the shop

**Files (in `shop/`):**
- Create: `src/data/pos.js`, `tests/unit/{pos-catalogue,real-products}.test.js`
- Modify: `src/data/catalogue.js`, `src/lib/{settings,stock,money,words,filters,cart-lines,order-check}.js`, `src/components/product/*`, `src/components/cart/cart-view.js`, `src/components/shop-provider.js`, `src/app/{page,layout}.js`, `src/app/product/[slug]/page.js`, `src/app/category/[slug]/page.js`, `next.config.mjs`, `.env.example`

**Interfaces — produces:**
- Settings `POS_URL` and `POS_KEY`, both or neither. Neither: the samples, as today. `SHOP_LIVE=true` without them stops the build
- `askPos(path, body?)`: server only, 10 second limit, sends the key and the customer's address, throws `PosError { status, details }`
- `getShop(): { products, categories, minimumOrder }`, cached with `cacheLife({ stale: 300, revalidate: 30, expire: 86400 })` and the tag `products`
- Unit in the shop: `{ id, word, name, size, price }`. `word` is the reading of the POS name (`pcs` is piece, `ctn` carton, `pkt` packet, anything else as it is written) and `name` is `Carton of 60` or `Single piece`. Every place that prints `unit.id` prints `unit.word`
- `stock.left` may be `null`: more than enough, so only the 9,999 limit applies

- [ ] **Step 1: Write the failing unit tests:** the POS answer above becomes shop products; `formatRupees(12.5)` is `Rs 12.50` and `formatRupees(600)` stays `Rs 600`; 3 at 0.10 is exactly 0.30 (sums are made in paisa); `left: null` allows 9,999; one unit shows no choice and three units show three; no picture gives the placeholder `public/products/none.svg`; price filters are offered only when there are six prices or fewer; `minimum` is a problem on the cart, with how much is missing.
- [ ] **Step 2: Run, see them fail, write it, run again.** Expected: PASS.
- [ ] **Step 3: Screens.** The tint comes from the category's place in a fixed list of six. "Packet size" and the banner's fixed sample ids go. An empty shop says "Products are coming soon." The cart shows "Add Rs 350 more. The smallest order is Rs 1,000." and Checkout stays off until then.
- [ ] **Step 4: Building.** Pictures from `POS_URL` and the R2 address are allowed in `next.config.mjs`. `generateStaticParams` gives one placeholder when nothing is online yet, because an empty list stops the build. The strip at the top says "Test shop. Orders go to the test system." when it is connected but not live.
- [ ] **Step 5: Run the unit tests, lint, build and all 82 browser tests on the samples.** Expected: PASS. The samples get the new unit shape; their numbers stay.

### Task 7: Real orders in the shop

**Files (in `shop/`):**
- Create: `src/app/orders/actions.js`, `src/components/orders/keep-fresh.js`, `src/components/orders/save-link.js`, `tests/pos/{playwright.config.mjs,start-pos.mjs,orders.spec.js}`
- Modify: `src/app/checkout/actions.js`, `src/components/checkout/checkout-form.js`, `src/components/cart/cart-view.js`, `src/stores/orders.js`, `src/lib/saved-orders.js`, `src/components/orders/{orders-view,cancel-order,find-order,order-placed}.js`

**Interfaces**
- Consumes: Task 4's five requests through `askPos`
- Produces: server actions `placeOrder(form)`, `checkCart(items)`, `readOrders([{ number, secret }])`, `findOrder({ number, phone })`, `cancelOrder({ number, secret })`. The device keeps the last answer of each order and its `secret`, so My orders opens without internet

- [ ] **Step 1: Write the failing tests against a real POS.** `start-pos.mjs` starts the server on port 4011 with a throwaway database on 5499 and fills in 6 products, one of them with 1 carton left.
  - Order to office and back: place an order for 1,110; it is in `GET /api/bookings?source=online`; confirm it and set Processing and Delivered through the API; the open order page shows each within a minute, or at once on coming back to the page.
  - Last carton bought by somebody else while it is in the cart: the cart says so when it opens, and Place order is refused with the number left.
  - A price raised in the POS: "A price has changed", and the second press places it at the new price.
  - Below the smallest order: Checkout is off; raising the setting to 2,000 after checkout opened gives the message on Place order.
  - The POS stopped: pages still open; Place order says it could not confirm; started again, the second press makes one order.
  - Answer lost on the way back: one order in the POS, and the cart is empty after the second press.
  - "Save this order link" opens the order in a clean browser. The secret sits after `#`, so it is in no server log, and it is taken out of the address bar.
  - Find an order: right number and phone opens it; a wrong phone says "We could not find that order."; the eleventh try for one order number within an hour says to wait.
  - Cancel: works while pending; after the office confirms, says to call the shop.
  - The office changes the items: "The shop changed this order." and the new total.
- [ ] **Step 2: Run, see them fail, write it.** `placeOrder` calls `updateTag('products')` after an order, so the stock shown is right. An open order asks again every 60 seconds, only while the page is visible.
- [ ] **Step 3: Run these tests, the sample tests, the unit tests and lint.** Expected: PASS.

### Task 8: Prove it, write it down, review it

- [ ] A catalogue of 500 products: the home page still scores 90 or more for speed on the phone setting; if not, only names, prices and stock go to every page. Write down the figures.
- [ ] Look at every changed screen at 320, 390 and 1280 wide, with real-looking products: long names, no picture, three units.
- [ ] Run everything: server, POS web, shop unit, shop browser, shop with POS. Accessibility check on the changed pages.
- [ ] One independent review of the whole change, with the Review Focus above; fix what it finds, test first.
- [ ] Write `docs/ONLINE-SHOP.md`: the settings, the steps below, how to take the shop offline (remove `SHOP_API_KEY`), and what the office does with an order.
- [ ] `git status`: only `server/`, `client/`, `shop/` and `docs/` changed.

## Going live (each step needs the owner's yes)

The order matters. The new server code reads columns the old database does not have, so publishing it before step 2 would stop Booked orders, products and settings from opening.

1. Back up the live database.
2. Run the waiting migrations: `20261225000000_field_gps`, `20261226000000_staff_locate`, `20261227000000_online_orders`. They only add, so the POS running today carries on.
3. The owner makes a long random `SHOP_API_KEY` and sets it on the server. Publish the server, then the POS website.
4. In Settings, Online shop: check the smallest order and tick the products. Add photos and selling prices where the page warns.
5. Publish the shop as its own site with `POS_URL`, `POS_KEY`, `SHOP_URL`, `SHOP_PHONE` and `SHOP_LIVE=false`. Place one real order, take it through every step, then cancel its sale.
6. Set `SHOP_LIVE=true` and publish again. Google may list it from then on.

## Spec coverage

Prices, stock and duplicates: Tasks 2 and 4. "Show online" switch: Task 3. Statuses, office filter and panel: Task 5. Kept orders and optional booker: Task 1. My orders without a password: Tasks 4 and 7. Limits and privacy: Tasks 2 and 4. Phase 5 tests: Tasks 4, 7 and 8. Changed from the spec: the order's secret is computed instead of stored, and only the later steps are stored as history.
