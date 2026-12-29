# Customer shop

The website where customers look at products, order and track their orders. JavaScript, Next.js, Tailwind CSS and shadcn/ui.

It asks the POS server for products, prices and stock, and sends every order there. How the two work together, and how to go live, is in [docs/ONLINE-SHOP.md](../docs/ONLINE-SHOP.md).

**Without a POS it runs on sample products.** Orders then get a `TEST-` number and stay in the customer's own browser, and a bar at the top of every page says so.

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
| `SHOP_LIVE` | `false`: the test bar shows and Google is told to stay away. `true` needs `POS_URL` and `POS_KEY`, or the build stops. |
| `POS_URL`, `POS_KEY` | Where the POS server answers, and the secret it knows as `SHOP_API_KEY`. Both empty: sample products. |
| `PICTURES_URL` | Only when the POS keeps its pictures in Cloudflare R2: its `R2_PUBLIC_URL`. |
| `SHOP_NAME`, `SHOP_PHONE`, `SHOP_ADDRESS` | Only for what is empty in the POS under Settings, Business details, or while there is no POS. |
| `SHOP_HOURS` | When the shop is open. Empty: not shown. |
| `SHOP_URL` | The address of the website, used for Google and for shared links. Needed when `SHOP_LIVE` is `true`, or the build stops. |

The name, logo and colours come from the POS. The browser icon and the picture beside a shared link are drawn from them (`src/app/brand`), so there is nothing to edit here for another business.

## Tests

```
npm test
npm run test:e2e
npm run test:pos
npm run lint
```

The browser tests use the Chrome on this computer. `test:e2e` uses the built website with samples, so run `npm run build` first, without `POS_URL`.

`test:pos` tests orders with a real POS from `../server`. It needs a PostgreSQL that holds nothing you want to keep, on another port than 5432, and makes and throws away a database named `shop_browser_test` on it:

```
POS_TEST_DATABASE=postgresql://user:password@127.0.0.1:5499 npm run test:pos
```

Add `-- --keep` to leave the filled shop open at http://localhost:3101 afterwards.

## Where things are

| Folder | What is in it |
|---|---|
| `src/app` | The pages. `@panel` is the cart that slides over a page. |
| `src/components` | The parts of the pages. `ui` holds the shadcn/ui parts. |
| `src/lib` | The rules: stock, cart, filters, checking an order, order steps. No screens, all tested. |
| `src/stores` | The cart and the orders kept in the browser. |
| `src/data` | Where products come from: `pos.js` asks the POS, `samples.js` is for when there is none. |

## Good to know

Products are kept for half a minute and asked for again after an order. While the POS is away the shop shows what it last knew; that is kept in the memory of the running website, so do not restart it just then.

An unknown product answers with status 200 and a `noindex` tag on its first visit, because Next.js has already started sending the page. That keeps it out of Google.
