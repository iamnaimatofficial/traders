# Shop Redesign and Shop Banners Implementation Plan

**Goal:** Give the online shop the approved premium design, honest suggestions from real sales, and banners the owner changes in the POS.

**Architecture:** The POS keeps one published design (`ShopDesign`) and counts suggestions in SQL. Both travel in the catalogue answer the shop already reads. The shop turns ids into its own products and draws everything on the server; only the cart, the pack choice and the turning banners run in the browser.

**Tech stack:** POS server Express 4, Prisma 7, zod 4 (TypeScript). POS web React 19, Tailwind 3 (TypeScript). Shop Next.js 16.5, React 19, Tailwind 4 (JavaScript).

**Spec:** ../specs/2026-12-28-shop-redesign-design.md. Exact sizes and markup: the approved canvas.

## Global constraints

- No commit, push or live migration without the owner's yes. Tests use 127.0.0.1:5499, never 5432.
- Shop code is JavaScript. No new packages in any of the three projects.
- Cart, checkout, order and stock rules do not change. All addresses stay.
- A missing or unreadable design never breaks a page.
- No sales number, cost, wholesale price or exact stock reaches the shop.
- Text at least 4.5:1, controls at least 44 px (40 px for filter ticks). No sideways scrolling from 320 px.

## Interfaces

```
ShopDesign.content = { line, banners: Item[0..5], posters: Item[0..3] }
line  = { on, text<=120, pos, bg, ink }
Item  = { id, on, style: 'products'|'picture'|'plain', heading<=60, text<=120, button<=24,
          opens: { to: 'products'|'quick'|'category'|'product', id: uuid|null },
          pos: 'left'|'center'|'right', bg: '#RRGGBB', ink: 'auto'|'white'|'dark',
          products: uuid[], picture: string|null, phonePicture: string|null, alt<=160,
          from: 'YYYY-MM-DD'|null, until: 'YYYY-MM-DD'|null }

GET  /api/shop-design            -> { version, content, updatedAt, updatedBy, today, uploadsEnabled }
PUT  /api/shop-design            <- { version, content }   409 when somebody published first
POST /api/shop-design/pictures   <- multipart `picture`    -> { url }

GET /api/shop/catalogue gains  design: { line|null, banners, posters } | null   (on today, no dates)
                    product gains  rising: number|null, isNew: boolean, goesWith: uuid[0..6]
```

An item that is on must have: a heading (products, plain); a product (products); a picture, and a heading or `alt` (picture). An item that is off may be half finished.

## Tasks

1. **POS: suggestions.** `server/src/modules/shop/suggestions.service.ts`: `rising(): Promise<Map<string, number>>`, `goesWith(): Promise<Map<string, string[]>>` (kept for an hour, because the shop asks every 30 seconds). Tests in `tests/integration/shop-suggestions.test.ts`: a pair needs 3 shared sales; a product in every sale is not a suggestion; drafts, cancelled and old sales do not count; hidden products are not named; rising needs 3 and more than before; new for 30 days.
2. **POS: design.** Migration `20261228120000_shop_design` (`ShopDesign`, `ShopPicture`), `server/src/modules/shop-design/`, storage bucket `banners` with profile `banner`. Tests in `tests/integration/shop-design.test.ts`: permission; nothing published yet; publish and read; the second of two is refused; what an item must have; only pictures uploaded here; days by the shop's clock; hidden and empty products leave; an unreadable design gives null; an unused picture goes, one in use or used until now stays.
3. **POS web: Settings, Shop banners.** `client/src/features/shop-banners/`. Tests: add, edit, move, turn off, remove, publish, discard, conflict, contrast warning, picture upload, five and three at most.
4. **Shop: base.** Colours, font, buttons, header, footer, phone bars, card with pack ladder, products page and its filters.
5. **Shop: product page and Quick order.** `lib/quick-order.js` (stock shared between the packs of one product), `/quick-order`.
6. **Shop: homepage.** `lib/home.js` (one list per product), `lib/suggest.js`, `lib/design.js` (contrast, ink), banner, posters.
7. **Shop: cart, checkout, orders** in the new design, with "Often bought with".
8. **Everything:** server shards, POS web tests and build, shop unit, browser and POS tests, eslint, axe, widths 320 to 1920, Lighthouse, fresh review.

## Review focus

- Two admins publish at once, or a tab stays open for a day.
- A banner names a product or category that was later hidden, deleted or sold out.
- The shop is published before the POS, or the other way round: a catalogue answer without the new fields.
- A long Urdu heading, a very light or very dark background, a picture that does not load.
- A customer types more in Quick order than there is in stock, in two packs of one product.
