# Naimat Traders shop redesign

Status: approved by the owner on 2026-12-28. Plan: docs/superpowers/plans/2026-12-28-shop-redesign-and-banners.md
Mockups: https://claude.ai/artifact/7cNqd7wtGqQF7fyV8eprAP (computer, phone, your POS, design system)
Audited: https://naimat-traders-shop.vercel.app on 2026-12-28, at 1366 and 390 px wide, and the code in `shop/`.

## Audit

### Data the owner must correct in the POS

| Product | Now | Expected |
|---|---|---|
| Piyazzz French Onion Hoops Rs.20 (on sale, on the homepage) | Boora of 60 at Rs 570 | Rs 5,700, as 60 packets at Rs 95 |
| Fish'O Bugles, Simple Salty (out of stock) | Boora of 60 at Rs 540 | Rs 5,700, as above |
| Ramzan Achar Rs.10 | Carton of 24 at Rs 3,840 | Dearer than 24 singles (Rs 3,600). Check both |

- 27 of 55 products have no working photo: 21 have none, and 6 have a link that answers 404 (files once kept on the POS server's own disk).
- Three photos were taken on a table: Bacha Party, Commando Rs.20, Kabab Masala Rs.20.
- The pack's printed price is written three ways ("Rs.10", "Rs-10", "RS.10"), and eight snacks have none in their name.
- A Rs 10 snack costs "Rs 95 a packet" and nothing says how many are inside.

### Problems in the design

| Problem | Solution |
|---|---|
| Homepage repeats itself: Desi Bhindi, Nimbu Biryani and 3 Idiots are in both Featured and Popular | A product appears in one homepage list only |
| 4,800 px of nearly identical cards; the last list is the product page again | Each list has one job, and small lists are rows, not cards |
| Featured has 6 products in rows of 5, so one stands alone | Rows are always full |
| Categories are alphabetical, so Snacks (37 of 55) comes last, alone on its own row | Largest category first and largest tile |
| 27 grey boxes look like broken pictures | A drawing for each category, with "Photo coming" |
| Six pastel colours carry no meaning | Navy, blue and white; yellow for the next step and the shelf edge |
| The unit is fixed on a card; a bundle or packet needs the product page | The pack ladder on every card |
| No fast way to order many products | Quick order: one list, a number for each pack |
| Large photos are cut off on the product page | The whole pack is always shown |
| Footer has no address, hours or categories | Contact, categories and order links |
| Nothing suggests more in the cart | "Often bought with", from real orders |

### Keep

Cart and checkout rules, live stock checks, price-change warnings, the same cart never ordered twice, cancel until confirmed, order tracking, find an order, repeat last order, search by name, code or barcode, filters, sorting, all addresses (URLs).

## Homepage, in order

| Section | Job | Rule | When there is not enough data |
|---|---|---|---|
| Banner | Say what the shop does, or the main offer | Set by the admin, see "Shop banners" | A built-in banner: best sellers with a photo, in stock |
| Offers | Promotions | Set by the admin | Hidden |
| Categories | Start browsing | Most products first | Always shown |
| Buy again | Fastest order for a known shop | Last orders kept on this device | Hidden |
| Often bought with these | Personal suggestion | Pairs from past orders | Hidden |
| Best sellers | Safe choice for a new shop | In most orders, 30 days (exists) | Featured products |
| Selling faster | Show what is rising | Orders in 30 days against the 30 before | Hidden |
| New in the shop | Show new stock | Added to the POS in 30 days | Hidden |
| Delivery and trust | Answer the last worries | Fixed text | Always shown |

## Shop banners

The admin changes these in the POS: Settings, Shop banners. Needs the existing "Manage business settings" permission.

| Part | What can be changed | Limit |
|---|---|---|
| Top line | Show or hide, text, position, background and text colour | 1 |
| Banners | Style, heading, small text, button and where it opens, position, colours, order, on or off, first and last day | 5 |
| Offer posters | The same | 3, side by side under the banner |

- **Styles:** My products (up to 5 on a banner, 2 on a poster), My own picture, Only text.
- **Position:** left, middle or right. On a phone the text is always above the products.
- **Colours:** six shop colours or any other. Text colour is automatic: white or navy, whichever is easier to read. The page warns when a chosen pair is under 4.5:1.
- **Own picture:** 1600 x 520 for a banner, 800 x 400 for a poster, and an optional 800 x 800 for phones. It fills the banner. Any text sits on it in a box of the background colour. A picture with words on it needs "What the picture says".
- **Button opens:** all products, a category, one product, or Quick order. No addresses of other websites.
- **Days:** in the shop's own time zone. An ended offer hides itself.
- **Several banners:** change every 7 seconds, with Pause, next and back. They do not move by themselves for people whose device asks for less motion.
- **Urdu:** each text takes its direction from its own letters.
- Nothing is seen by customers before Publish. The shop then shows it in about a minute.
- "Repeat last order" and the header with the logo, search and cart stay fixed.

**A poster only advertises.** It changes no price. A price written on it must match the product in the POS, and the page says so. Product tickets on a banner always show the live price. A product that is hidden or out of stock leaves the banner by itself.

### How it is built

Approaches considered:

1. **One published design, saved as a whole (chosen).** Publish is one step, so customers never see half a change, and two admins cannot mix their edits: the second is told to reload.
2. A table row for each banner, saved one by one. Simple, but every small save is live at once.
3. A separate website editor (CMS). More power, another login and another cost. Not needed for banners.

- New table `ShopDesign` (one row): `content` JSON checked by zod on the server, `version`, `updatedAt`, `updatedById`. One new migration, run on the live database before the POS is published.
- `GET` and `PUT /api/shop-design`, `POST /api/shop-design/pictures`. Pictures use the existing storage with a new size, `banner` (1600 px, WebP). A picture is removed only when no published banner uses it.
- The shop's catalogue answer gains `design`, already filtered to what is on today. A missing or unreadable design gives the built-in banner, never an error page.
- The first banner is drawn on the server and its picture loads first, so the homepage stays fast.

## Recommendations

The POS database is PostgreSQL, not MongoDB. The counts are SQL over posted sales (`Invoice`, `InvoiceItem`), all indexed already.

- **Often bought together:** for products A and B, the number of posted sales with both in the last 180 days, divided by the number with A. Shown only from 3 shared sales up. Sorted by that share, compared with how common B is overall, so best sellers do not fill every list.
- **Selling faster:** more sales than the previous 30 days, and at least 3.
- **Similar:** same category, then the same printed price and units.
- **Fallback:** best sellers, then featured.
- Out-of-stock products are never suggested. No number of sales is ever sent to the shop, only the order of products.
- The shop has no customer accounts. "Buy again" uses orders on this device, or one opened with "Find an order".

The catalogue answer gains per product `rising` (rank or null), `isNew` and `goesWith` (up to 6 product ids). The recommendations need no database change; the banners do.

## Not included

- Offers that change the price ("10% off", "buy 5, get 1"): the POS has none, so the cart cannot apply one. Banners and posters only, as the owner asked for now.
- Moving or restyling other parts of the page, such as the header, cards or footer.
- Product ratings and "x people bought this": there is no such data.
- Wholesale prices stay private, as today.

## Design system

On the canvas page "Design system": colours, type, spaces, shelf edge, pack ladder, buttons, labels, cards in every state, no-photo tiles and forms.

- Font: Plus Jakarta Sans. Corners: 6 px controls, 8 px panels. Lines, no shadows.
- Text is at least 4.5:1 against its background. Controls are at least 44 px high (40 px for filter ticks).

## Building it, after approval

1. Colours, type, buttons, header, footer and phone bar.
2. Product card with the pack ladder, product list, no-photo tiles.
3. Product page.
4. Quick order.
5. POS: rising, new, bought together.
6. POS: Shop banners page, its table and pictures.
7. Homepage, with banners and offers.
8. Cart, checkout and orders.
9. Every shopping test, phone to computer widths, speed and accessibility.

Photo backgrounds were cleared for the mockups by a script. The same step can run once on the existing photos and on each new upload.

## Questions for the owner

1. How many small packs are in one Rs 95 packet?
2. Shop phone, address and opening hours for the footer.
