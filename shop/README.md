# Customer shop

The website where customers look at products, order and track their orders. JavaScript, Next.js, Tailwind CSS and shadcn/ui.

**It runs on sample products for now.** Orders are checked on the server and get a `TEST-` number, but they are kept only in the customer's own browser. Nothing reaches the POS, and a bar at the top of every page says so.

## Start it

Needs Node.js 20.9 or newer.

```
npm install
npm run dev
```

Then open http://localhost:3100. For the fast version customers would get: `npm run build`, then `npm start`.

## Settings

Copy `.env.example` to `.env.local`. **Build again after changing a setting:** the pages are prepared in advance.

| Setting | What it does |
|---|---|
| `SHOP_LIVE` | `false`: the test bar shows and Google is told to stay away. Set `true` only when the POS is connected: until then a live shop refuses every order, so none can be lost. |
| `SHOP_NAME` | The name in the header and in page titles. |
| `SHOP_PHONE` | Shows a "Call the shop" button on orders. Empty: no button. |
| `SHOP_URL` | The address of the website, used for Google and for shared links. Needed when `SHOP_LIVE` is `true`, or the build stops. |

The logo letters and the shared picture are drawn files. After changing the name, edit `src/app/icon.svg` and `scripts/make-pictures.mjs`, then run `node scripts/make-pictures.mjs`.

## Tests

```
npm test
npm run test:e2e
npm run lint
```

The browser tests use the Chrome on this computer and the built website, so run `npm run build` first.

## Where things are

| Folder | What is in it |
|---|---|
| `src/app` | The pages. `@panel` is the cart that slides over a page. |
| `src/components` | The parts of the pages. `ui` holds the shadcn/ui parts. |
| `src/lib` | The rules: stock, cart, filters, checking an order, order steps. No screens, all tested. |
| `src/stores` | The cart and the orders kept in the browser. |
| `src/data` | Where products come from. |

## Connecting the POS later

Only these should change: `src/data/catalogue.js` (products, prices and stock), `src/app/checkout/actions.js` (saving the order) and `src/stores/orders.js` (reading the status). The rules and the plan are in `docs/superpowers/specs/2026-12-27-customer-ordering-design.md`.

An unknown product answers with status 200 and a `noindex` tag on its first visit, because Next.js has already started sending the page. That keeps it out of Google.
