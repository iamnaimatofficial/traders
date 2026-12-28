# Customer shop, screens first: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [x]`) syntax. Nothing is committed: the owner commits.

**Goal:** Every screen of the customer shop, working on phone and computer with sample products, in a new `shop/` folder. The POS is connected later.

**Architecture:** A Next.js App Router site that is prepared ahead of time and sent as finished pages. Product data comes through one file, `src/data/catalogue.js`; today it returns samples, later it calls the POS. The cart lives on the customer's device. Only the parts a customer touches run as browser code.

**Tech stack:** Next.js 16.5, React 19.3, React Compiler, Tailwind CSS 4.3, shadcn/ui on Base UI, Zustand 5, Zod 4, Lucide, Vitest 5, Playwright 1.66. JavaScript.

**Spec:** `docs/superpowers/specs/2026-12-27-customer-ordering-design.md`
**Design:** https://claude.ai/artifact/Gmp2e1xbQn65dNJj3zJ3eB (pages "Phone" and "Computer")

## Not in this plan

No change to `server/` or `client/`. No database, no real orders, no sign-in, no POS screens, no publishing. Those belong to the connection plan that follows.

## Modern methods, and what each replaces

| Now | Instead of | Why |
|---|---|---|
| Server Components, with small browser parts | The whole page as browser code | Less to download on a slow phone |
| Cache Components (`'use cache'`, `cacheLife`, `cacheTag`) | Every visit asking the server | Pages open at once; one product can be refreshed alone later |
| Server Action with `useActionState` | A hand-made API call and loading flags | The server checks the form and sets the prices |
| React Compiler | `useMemo` and `useCallback` by hand | Redraws only what changed |
| Cart as an intercepted route | A panel kept in memory | The phone's Back button closes it, and `/cart` can be opened directly |
| `<ViewTransition>` | An animation library | The picture grows into the product page, built into React |
| Filters kept in the address | Filters lost on refresh | A filtered list can be shared |
| Colours as CSS theme variables (Tailwind 4 `@theme`) | A JavaScript config file | One place for the look |

## Global constraints

- JavaScript only, `.js` and `.jsx`. Newest stable versions, exact numbers in the lockfile.
- Browsers: Chrome 111+, Edge 111+, Safari 16.4+ (2023 and later). This is the floor of both Next.js 16 and Tailwind 4.
- Colours: navy `#131624`, emerald `#10B981`, emerald text `#047857`, canvas `#F2F4F9`, ink `#0F1424`, muted `#596179`, line `#E3E7F0`, amber text `#9A4708`, red `#BE123C`. Font Inter through `next/font`. Light theme only.
- Buttons at least 44 px tall. Keyboard focus always visible. Motion off when the phone asks for less motion.
- Phone layout below 768 px, with the bottom bar; computer layout from 1024 px. One set of pages, not two.
- Money is in whole rupees, shown as `Rs 5,760`.
- No made-up ratings, discounts or countdowns.
- **While on sample data** every page carries a thin "Test shop. Orders are not sent." strip, order numbers start `TEST-`, and search engines are told not to list the site. One setting, `SHOP_LIVE=false`, controls all three.
- The shop's name and phone number come from settings (`SHOP_NAME`, `SHOP_PHONE`). Without a number, "Call the shop" is not shown.
- Before using a Next.js feature, read its page in `shop/node_modules/next/dist/docs/`.

## Review focus

- A cart saved yesterday holds a product that is now gone, or more than is left: the line says so, nothing crashes, checkout waits until it is settled.
- The page arrives before the saved cart is read: no flash of a wrong total, no React mismatch warning.
- Place order tapped twice, or sent twice: one order.
- A price or quantity changed by hand in the browser: the server's own price is used, and too many is refused.
- Checkout opened with an empty cart, or an unknown product or order address: a helpful page, not an error.

## Files

```
shop/
  src/app/
    layout.js  page.js  not-found.js  error.js  sitemap.js  robots.js  manifest.js
    products/page.js            category/[slug]/page.js      product/[slug]/page.js
    cart/page.js                checkout/page.js             checkout/actions.js
    orders/page.js              orders/[number]/page.js
    @panel/default.js  @panel/[...rest]/page.js  @panel/(.)cart/page.js
  src/data/       catalogue.js  samples.js        the only files that know where data comes from
  src/lib/        money.js  stock.js  cart-lines.js  filters.js  order-check.js  seo.js
  src/stores/     cart.js  orders.js  hydrated.js
  src/components/ ui/ (shadcn)  layout/  product/  cart/  checkout/  orders/
  public/products/*.svg         sample pack drawings, replaced by POS photos later
  tests/unit/  tests/e2e/
```

---

### Task 1: The project, look and frame

**Produces:** `shop/` with `npm run dev`, `build`, `lint`, `test`, `test:e2e`; `<SiteHeader>`, `<SiteFooter>`, `<BottomBar>`, `<TestStrip>`.

- [x] Create: `npx create-next-app@latest shop --js --app --src-dir --tailwind --eslint --react-compiler --cache-components --import-alias "@/*" --use-npm --disable-git --empty --yes`, port 3100 in `dev` and `start`.
- [x] `npx shadcn@latest init -b base` in `shop/`, check `components.json` has `"tsx": false`, then add button, sheet, select, checkbox, input, textarea, radio-group, skeleton, sonner.
- [x] Put the colours above in `src/app/globals.css` under `@theme`; Inter in `layout.js`.
- [x] Header (logo, search, My orders, cart with count and total, category links), footer, phone bottom bar (Home, Products, My orders, Cart) as in the design.
- [x] Playwright, at 390x844 and 1280x900: the bar shows only on the phone, the category links only on the computer, and the page never scrolls sideways.
- [x] `npm run lint`, `npm run build`: both clean.

### Task 2: Sample products and the rules

**Produces:**
- `getProducts()`, `getProduct(slug)`, `getCategories()` in `catalogue.js`, all async and `'use cache'`, tagged `products` and `product:<id>`.
- Product: `{ id, slug, name, sku, packSize, category: { slug, name }, image, tint, popular, units: [{ id, name, size, price }], stock: { state: 'in' | 'low' | 'out', left } }`. `left` is a count in single packets. In the sample phase it is always given; the connection plan decides what the POS reveals.
- `formatRupees(n)`; `maxQuantity(product, unitId)`; `buildCart(saved, products) -> { lines, total, count, problems }`; `applyFilters(products, { q, stock, price, sort })`.

- [x] Write the unit tests first and see them fail:

```js
expect(formatRupees(5760)).toBe('Rs 5,760');
expect(maxQuantity(slanty, 'carton')).toBe(3);            // 200 packets, 60 in a carton
expect(buildCart({ 'nimko:carton': 3, 'straw:carton': 2 }, products).total).toBe(3720);
expect(buildCart({ 'gone:carton': 1 }, products).problems).toEqual([{ key: 'gone:carton', kind: 'gone' }]);
expect(buildCart({ 'slanty:carton': 5 }, products).problems).toEqual([{ key: 'slanty:carton', kind: 'less', left: 3 }]);
expect(applyFilters(products, { q: 'woow-cc-013' }).map((p) => p.id)).toEqual(['choco']);
expect(applyFilters(products, { stock: 'in' })).toHaveLength(13);
```

- [x] Also: cartons and packets of one product together may not pass its stock (`slanty` 3 cartons and 21 packets gives a `less` problem).
- [x] Add the 15 sample products and their drawings, write the functions, see the tests pass.

### Task 3: Home, products, category

**Consumes:** Task 2. **Produces:** `<ProductCard product>`, `<ProductPicture product size priority>`, `<ProductBrowser products>`.

- [x] Home: banner, three facts, categories, popular, more snacks. "Your last order" shows only when this device has one.
- [x] Products and `/category/[slug]`: filters at the side on a computer and in a sheet on a phone, sorting, count, empty state. Filtering happens on the device with `window.history.replaceState`, so there is no waiting. The full list is in the page's HTML before any script runs.
- [x] Playwright: search by SKU, sort by price, in stock only, refresh keeps the filter, "No products match." and its button.
- [x] Playwright with JavaScript off: `/products` still lists all 15 names and prices.

### Task 4: Product page

**Consumes:** Tasks 2 and 3. **Produces:** `<BuyBox product>`.

- [x] Picture, name, SKU, stock, packet or carton, quantity with live total, facts, related products. All product pages are prepared ahead with `generateStaticParams`.
- [x] The picture moves from the card to the page with `<ViewTransition name="product-<id>">`. A product shown twice on one page gives the name to one card only.
- [x] Playwright: carton of 60 at Rs 600, two of them say Rs 1,200; an out-of-stock product cannot be added; an unknown address shows "We could not find that product."

### Task 5: Cart

**Consumes:** Tasks 2 to 4. **Produces:** `useCart` with `items` (`{ 'nimko:carton': 3 }`), `setQuantity(key, n)`, `add(key, n)`, `replaceAll(items)`, `clear()`; `useHydrated()`; `<CartView products>`.

- [x] Store tests first: adds up, zero removes, survives a reload, ignores a damaged saved value, follows a change made in another tab.
- [x] The cart keeps products and quantities only, never prices.
- [x] `@panel/(.)cart`: slides in from the side on a computer and fills the screen on a phone. `/cart` opened directly is a page. `[...rest]` closes the panel on any other page.
- [x] Playwright: add from a card, change, remove, empty state; Back closes the panel and stays on the same page; the two problems from Review focus; no console errors.

### Task 6: Checkout and order placed

**Consumes:** Tasks 2 and 5. **Produces:** `placeOrder(previous, formData)` returning `{ errors }`, `{ problems }` or `{ order }`; `checkOrder(input, products)` in `order-check.js`.

- [x] Unit tests first for `checkOrder`: uses catalogue prices and ignores any price sent; refuses too many; name needed; phone must be a Pakistani mobile (`03xx xxxxxxx` or `+92 3xx xxxxxxx`, saved as `03xxxxxxxxx`); address needed only for delivery; notes up to 300 letters.
- [x] Deliver or collect, details, payment note, summary. Errors sit beside their field and focus moves to the first. Details are remembered on the device after an order.
- [x] Each checkout has one request id, so a second tap gives back the same order. The sample phase keeps it on the device; the POS already has `clientRequestId` for the real thing.
- [x] Order placed: number, status, summary, Track order. The cart is emptied only after success.
- [x] Playwright: whole order on both sizes, total Rs 5,760; double tap makes one order; empty cart shows the empty state.

### Task 7: My orders and tracking

**Consumes:** Task 6. **Produces:** `useOrders`, `<OrderCard>`, `<OrderProgress>`.

- [x] List with Current and Earlier, order page with progress (across on a computer, down on a phone), Order again, Cancel while Pending with a question first.
- [x] Orders placed on this device appear here. With `SHOP_LIVE=false`, one link, "Add sample orders", fills in examples of every status, so nothing pretends to be the customer's own.
- [x] "Find an order from another phone" has its form and wrong-details message; the lookup itself comes with the connection.
- [x] "Save this order link" waits for the connection: an order on sample data exists on this device only, so its link would open nowhere else.
- [x] Unit tests for the progress steps, including Cancelled and skipped steps. Playwright: order again, cancel.

### Task 8: Search engines, speed and final checks

- [x] Title, description and canonical address for every page; product and category pages have their own. Product JSON-LD (name, picture, SKU, price in PKR, availability) and breadcrumbs. `sitemap.js`, `robots.js`, a link picture for WhatsApp, a home-screen icon.
- [x] Cart, checkout and orders are never listed. With `SHOP_LIVE=false` nothing is. Tests for both settings.
- [x] Loading, error, not-found and no-internet states from the design.
- [x] Lighthouse on a production build, phone setting, home and one product page: 95 or more for performance, accessibility and best practices. SEO 95 or more with `SHOP_LIVE=true`. Write down the real figures, also if they miss.
- [x] Automatic accessibility check (axe) on every page; keyboard only, from home to order placed.
- [x] Compare each screen with the design at 390 and 1280 wide, and look at 768 and 360.
- [x] `shop/README.md`: how to start it, the settings, where the data comes from.
- [x] Full `lint`, unit, `build` and Playwright runs; then one independent review and its fixes.
- [x] `git status`: only `shop/` and `docs/` changed.

### Result, 27 December 2026

- 100 unit tests and 82 browser tests (phone and computer). Lighthouse, phone setting, live settings: home 96 speed, product page 99; accessibility, best practices and SEO 100 on both.
- One independent review: 15 findings, all fixed.
- Changed from the plan: "Order again" adds to the cart instead of replacing it; native select and radio buttons; an unknown product answers 200 with `noindex` on its first visit; `SHOP_LIVE=true` refuses orders until the POS is connected; the build stops when it is live without a real `SHOP_URL`.

## After this plan

The connection plan: a public `/api/shop` on the POS server, "Show online" for products, online orders in Booked orders, statuses, and real photos. Only `src/data/`, `checkout/actions.js` and the orders store change here.
