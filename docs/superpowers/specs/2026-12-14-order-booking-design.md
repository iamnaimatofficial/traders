# Order booking — design

Status: waiting for approval. Nothing is built yet.

## Intent

An order booker visits customers on a route and takes their orders, every day.
An order is **not a sale**. It waits in its own temporary tables until an
administrator or cashier checks it. Only then does it enter the sales table.

Until approval an order moves no stock, writes no ledger entry, takes no invoice
number and appears in no report or dashboard figure.

## The flow

1. Booker opens **Book order**, picks a registered customer or types a new one,
   adds products and sends the order. This works with no connection.
2. The order waits as a booking (`BK-000001`).
3. Admin or cashier opens **Booked orders**, checks it and edits it.
4. For a new customer the screen shows **NEW**. The reviewer registers the
   customer (or picks an existing one) first.
5. The reviewer chooses:
   - **Confirm sale**: a normal posted invoice.
   - **Save as draft**: a normal draft invoice.
   - **Reject**: nothing is created.
   - **Save changes**: it stays waiting.

## Decisions made with the owner

- The 30 days apply to the **booking copy only**. It is removed 30 days after
  approval. The invoice, stock and customer balance are never removed.
- "Variants / options" means the **selling units** products already have
  (carton, piece, bundle). No new variant system.
- The booker can give a **discount** but cannot change the price.
- The system is **hosted online**. The office and the bookers' phones use the
  same server and database.
- An order booker stays **signed in for 7 days**.

## Check before building: product pictures

`client/vercel.json` sends the app to a Vercel-hosted API, and the guide for
that setup (`docs/VERCEL-BACKEND.md`) sets `STORAGE_DRIVER=readonly`, which
refuses picture uploads. The hosting settings are not in this folder, so the
live value is not confirmed. Test: add a photo to one product in the live app.

If it is refused, the picture grid has no photos until one of these is done
first: add online picture storage for the Vercel API (pictures still served
under `/uploads`, so offline copies and security rules keep working), or move
the API to Render with the disk already described in `render.yaml`.

## Screens

### Book order (booker, phone first)

```
+----------------------------------------------+-----------------------+
| Customer: [search...]      [+ New customer]  |  Order (3)            |
| [search product...]          [Grid] [Table]  |  [img] Rice    ctn    |
| (All) (Rice) (Oil) (Soap)                    |        - 2 +   8,000  |
| +--------+ +--------+ +--------+             |  [img] Oil     pcs    |
| | photo  | | photo  | | photo  |             |        - 6 +   3,300  |
| | Rice   | | Oil    | | Soap   |             |  Discount  [      ]   |
| | 4,000  | |   550  | |    90  |             |  Total       11,300   |
| | 12 ctn | | 40 pcs | | out    |             |  [Send for approval]  |
| +--------+ +--------+ +--------+             |                       |
+----------------------------------------------+-----------------------+
```

- Tapping a product opens a sheet: unit buttons with their prices, quantity,
  discount (amount or percent), **Add**. The same product in the same unit adds
  to the existing line.
- Grid shows large pictures; Table shows the same list as rows. The choice is
  remembered on the device.
- On a phone the order panel is a bottom bar ("3 items, 11,300. View order").
- Out of stock products are shown greyed and cannot be added. A quantity above
  the stock shows a warning but is allowed.
- No price field and no money field.
- The unfinished order is kept on the device if the app is closed.
- **New customer**: name (required), phone, address, area (required when the
  booker has routes, and only their own routes).
- A **My bookings** tab lists the booker's orders and their state: Saved on
  this phone, Needs attention, Waiting, Expired, Rejected (with reason),
  Draft, Confirmed (invoice number), Cancelled. The booker may delete an order
  that is still waiting.

### Booked orders (admin, cashier)

- List of waiting bookings: booking number, booker, customer, NEW badge, total,
  time left before expiry. The sidebar shows the waiting count.
- Review screen: the booking as an editable sale (customer, lines, units,
  quantities, price, discounts, paid amount, payment method, bank account,
  notes).
- Warnings on the screen:
  - stock short on a line;
  - today's list price differs from the booked price (with "Use today's price");
  - inactive product or customer;
  - credit limit exceeded (advisory, as on New sale);
  - the booker is no longer an active order booker (pick another, or none).
- New customer: **Register customer** opens the existing customer form filled
  with the booker's details. The reviewer adds type, credit limit and so on.
  **This is an existing customer** picks one instead; customers with the same
  phone number are suggested. Confirm and Draft stay disabled until the booking
  has a registered customer.

## Rules

- **Expiry:** a waiting booking expires 3 days after the **server receives
  it**, so an order written offline is not lost before anyone sees it.
  An expired booking cannot be approved, edited or revived.
- **Cleanup:** booking records are deleted 30 days after they were approved,
  rejected or expired.
- **Stock** is not reserved. Confirm checks stock exactly as New sale does;
  Save as draft does not.
- **A draft takes no payment.** Drafts store no payment method or bank account,
  so Save as draft is allowed only with the paid amount empty.
- **Discarded draft:** the app cannot edit a draft today. If a draft made from a
  booking is discarded, the booking returns to Booked orders with a new 3 days,
  so it can be corrected without typing it again (or rejected).
- **Sale date** is the moment of approval, the same rule drafts follow today.
- **Credit for the sale:** the invoice's order booker is the person who booked.
- **Once only:** two people approving the same booking create one invoice. The
  second is told it was already handled.
- **What the server refuses at submission:** no lines, zero quantity, a
  duplicate product and unit, a unit that is not the product's, or a customer
  outside the booker's routes. An inactive product or customer is accepted and
  flagged for the reviewer, so a field order is not lost.
- **Price:** the booking keeps the price the booker's device showed. The
  reviewer's comparison with today's price is the control.

## Permissions

Today the Order Booker role has `invoices.create` and `customers.manage`, so a
booker can post real sales and create real customers. That must end or approval
can be bypassed.

- Book order page: `orders.book` (exists).
- New `bookings.review`: given to Administrator and Staff. Staff is the
  cashier. Approving also needs `invoices.create`; registering a customer needs
  `customers.manage`.
- Order Booker role loses `invoices.create` and `customers.manage`.
- Bookers keep the **Customers screen, read only**, limited to their routes, and
  can still pause and resume payment reminders (`orders.book` allows these).
  Adding and editing customers stays under `customers.manage`.
- Roles the shop made itself are not changed.
- Users whose role changes are signed out once.
- **7-day sign-in** applies to users who have `orders.book` but not
  `invoices.create`. Administrators hold every permission, so they, and the
  cashier, keep 8 hours. Deactivating a user still ends the session at once.

**Before upgrading:** every booker's device must send its saved offline sales.
After the change the server refuses a booker's direct sale.

## Offline (required)

- An order is saved on the device and sent automatically when the connection
  returns. It uses the existing sales outbox, extended with a "booking" kind, so
  it is never sent twice.
- Kept on the device: products (with category, units, prices, stock, picture
  address), the booker's customers, their areas, business settings.
- All product pictures are downloaded in the background while online. The saved
  picture limit (400 today) is raised to cover the whole catalogue.
- A refused order stays on the device with the reason.
- **Condition:** each phone opens the online app (https) and signs in once
  while connected; after that it can take orders with no signal.

## Data

- `OrderBooking`: number, `clientRequestId` (unique), status (`PENDING`,
  `APPROVED`, `REJECTED`; expired is computed from `expiresAt`), booker,
  customer (nullable), new customer fields, order discount, totals, notes,
  booked at (device), received at, expires at, closed at and by, reject reason,
  invoice (nullable, cleared if the draft is discarded).
- `OrderBookingItem`: product, product name, unit, unit name, conversion,
  quantity, unit price, discount type and value.
- `Business.nextBookingNumber`.

## How it fits the code

- Server: new module `server/src/modules/bookings/`. Endpoints: create (safe to
  repeat), list (a booker sees only their own), detail, save changes, delete
  (booker, own, waiting), reject, approve as confirm or draft.
- Approval runs in **one transaction**: lock the booking, check it is waiting,
  create the invoice, close the booking. `createInvoice` in
  `invoice.service.ts` is split so the same code can run inside that
  transaction; New sale behaves as before.
- Expiry is checked when data is read or changed, so it works without a
  background job. A job (and the list request) only does the deleting.
- Client: new `client/src/features/bookings/`; reuse product units, image,
  totals and customer form; extend `features/offline/`.

## Approaches considered

1. **Separate booking tables (chosen).** It is the temporary table the owner
   asked for. No report can count a booking.
2. A "pending" status on the sales table. Less code, but orders would sit in the
   sales table, every report and numbering rule would have to skip them, and
   expiry would delete rows from sales.
3. Orders kept only on the booker's phone until approved. The cashier could not
   see them.

## Build order

Each step is tested before the next.

0. Test picture upload on the live app; add picture storage if it is refused.
1. Database, permissions, sign-in length, booking create/list/delete.
2. Book order page (grid/table, units, cart, customers, My bookings).
3. Booked orders list and review screen; confirm, draft, reject; expiry.
4. Offline: order outbox, device copies, pictures.

## Not included

Size/flavour/colour variants, collecting money in a booking, reserving stock,
editing drafts, settings for the 3 and 30 days, WhatsApp notices.

## Noticed, not part of this

The product list the app already gives a booker includes cost price. The Book
order page will not show it, but the data still reaches the device.
