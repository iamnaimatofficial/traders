# Customer ordering website: audit and design proposal

Status: design accepted by the owner on 27 December 2026 ("first build the UI"), screens first and the POS connection later. The screens are built on sample data; the connection is planned, not built.
Plan for the screens: `docs/superpowers/plans/2026-12-27-customer-shop-screens.md`
Plan for the connection: `docs/superpowers/plans/2026-12-27-online-orders-connection.md`
Mockups: https://claude.ai/artifact/Gmp2e1xbQn65dNJj3zJ3eB

## Intent

Shops order from Naimat Traders on their own phone, at any hour, and the order lands in the POS the office already uses.
Open website, browse, check stock, add, place order, track it.

This is for the Naimat Traders POS (this repository). It is one business, so there are no tenants to separate.

## What exists today

| Part | Today | Use it as is? |
|---|---|---|
| Web | React 19, Vite, Tailwind, TypeScript, on Vercel | Look and tokens reused |
| Server | Express 4, Prisma, PostgreSQL, TypeScript, `/api` | Yes, with a new customer-facing part |
| Orders | `OrderBooking` and its lines; the office confirms one and it becomes a sales invoice | Yes. An online order is an `OrderBooking` |
| Stock | `Product.currentStock`, one figure in base units; falls when an invoice is posted; can never go below zero | Yes |
| Units | A product can sell by packet and by carton, each with its own price | Yes |
| Low stock | `minimumStock`, or the shop's default threshold | Yes |
| Customers | `Customer` with type, area, credit limit; no sign-in | Yes, matched by the office |
| New shops | A booking can carry a new customer's name, phone and address for the office to register | Yes |
| Duplicate protection | `clientRequestId`, unique per order | Yes |
| Office screen | Booked orders, refreshed every 60 seconds, with a waiting count in the menu | Yes, with a source and a status |

## What the audit found that must change

1. **Prices come from the device.** `createBooking` accepts `unitPrice` and discounts, because a booker may agree a price. An online order must send only product, unit and quantity. The server sets every price and allows no discount.
2. **Stock is not checked when an order is taken**, only when the invoice is posted. Online orders need a check when they are placed as well.
3. **The product list is for staff.** It needs a staff sign-in and returns exact stock, reorder levels and (for some roles) cost. Customers get a separate, small answer: name, SKU, picture, category, units, price, stock status, and the number left only when it is low.
4. **There is no "show online" switch.** A product is only active or inactive. Add one, off by default, so nothing appears online by accident.
5. **Orders have three states**: pending, approved, rejected. The delivery statuses are new.
6. **Closed orders are deleted after 30 days**, and a waiting order expires after 3 days. Online orders must be kept, or My orders would empty itself.
7. **Every order needs a staff member** (`bookerId`). An online order has none, so that field becomes optional and the order carries a source.
8. **`wholesalePrice` is stored but no sale uses it.** The website shows the normal selling price, the same as the sale screen.

## Goals, non-goals

Goals: order in under a minute; nobody can order more than there is; the office does not open a second system.

Left out of the first version: online payment, customer passwords, reviews, wish lists, discount codes, dark mode, balances and credit limits on the website.

Would make it a failure: a customer seeing somebody else's order, balance, cost prices or supplier details.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A. Separate small website, same server (recommended)** | New `shop/` folder in JavaScript with Next.js (the owner's choice, for search engines), its own address, talking to new `/api/shop` routes | Small and fast; staff code never reaches customers; one more site to publish |
| B. Pages inside the POS website | Public pages in the current web app | One site to publish, but customers download part of a staff app and the two share a sign-in address |
| C. A shop service such as Shopify | Ready-made shop, synced to the POS | A second product list and second stock figure, and a monthly fee. Breaks the "no separate system" rule |

The website is JavaScript. The server part stays TypeScript, like the rest of the server, as already decided.

## Design decisions

Second version, after the owner asked for a more professional e-commerce look.

- **Navy, emerald and Inter**, from the POS, so the shop and the office look like one business. The colour comes from the products: each picture sits on a light tint of its own pack.
- **Emerald means "in your cart"** or "in stock". Navy is the button to press. Amber means something needs a look.
- **Home page:** a banner of real products, categories with pictures, the last order, what is popular this month, then more products.
- **Products page:** category, availability and packet-price filters, sorting, and search by name, SKU or barcode.
- **Product page:** a large picture, packet or carton, quantity with a live total, pack details and related products.
- **Cart:** slides out over the page on a computer and is its own page on a phone, as the brief suggested.
- **Phone:** two products across, a plus button on each picture, and a bar at the bottom with Home, Products, My orders and Cart.
- **The order slip**, a paper bill with a torn edge, is used for the phone cart, the order summary and tracking.
- **Order again** fills the cart from an earlier order, leaving out what is no longer sold.
- Buttons are at least 44 px tall.
- No made-up ratings, discounts or countdowns. The POS has no such data.

Pictures matter most here. Each product shown online needs a clear photo in the POS. The packs in the mockups are drawings.

## Behaviour

**Stock.** In stock; Low stock with the number left; Out of stock; Unavailable for something no longer shown online. Available means the current stock less what other online orders are waiting for, so two shops cannot both be promised the last carton. Nothing is taken off the shelf until the office confirms.

**When stock or price changes.** Checked when the cart opens and again on Place order. The order is never quietly altered: the line says what changed, and the customer places it again.

**Placing an order.** Name, phone, address (hidden for collection) and notes. The phone remembers them. Pressing twice, or a lost connection, still makes one order.

**My orders without a password.** The phone that placed an order keeps a secret for it. "Save this order link" opens it on another phone. "Find an order" needs the order number and the phone number, is limited to a few tries, and shows only that order.

**Customers.** The office matches an online order to a customer by phone number, or registers a new one, with the existing screen. The website never says whether a phone number is known, and shows no balance.

**Statuses.** Pending, Confirmed, Processing, Ready for delivery, Dispatched, Delivered, Cancelled. Confirming makes the sale through the existing approval. The later steps are pressed by the office and any of them can be skipped. The customer can cancel only while it is Pending.

**Office.** Booked orders gains "Taken by", an Everyone / Bookers / Online filter, and a status panel. Confirm and reject keep their permissions.

**Safety.** Its own limits on how often one phone may order or search, no staff session accepted or needed, and no costs, suppliers or exact stock in any answer.

## Data changes

- `OrderBooking`: `source` (booker or online), `bookerId` optional, delivery or collection, delivery status, and a hashed link secret.
- `OrderStatusChange`: order, status, time and who changed it, for the tracking screen.
- `Product`: `showOnline`, `featured`.

All of these add to the database and leave existing orders as they are.

## Testing (phase 5)

Stock and price checks, including two customers after the last carton; double sending; order creation through to the invoice; status changes reaching the customer; one customer trying to open another's order; phone and computer sizes; slow and lost connections. On a throwaway database, never the one on port 5432.

## Questions for the owner, answered 27 December 2026

1. May anyone see prices, or only shops you have approved? **Anyone.**
2. Should a customer be able to buy single packets, or cartons only? **Every unit is shown, each with its proper price.**
3. Is there a smallest order or a delivery charge? **The smallest order is Rs 1,000, and the admin can change it in Settings.** No delivery charge was asked for.
