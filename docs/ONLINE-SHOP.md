# The online shop

The website where customers order (`shop/`) and how it works with the POS. The website keeps no products, stock or orders of its own: it asks the POS server, and every order lands in **Booked orders**.

## Every day in the office

1. **Settings, Online shop:** tick the products customers may see, mark the featured ones, and set the smallest order (0 means no smallest order). A product also has a "Show online" switch on its own page. Nothing is online until it is ticked.
2. **Booked orders:** an online order has an "Online" badge, and the list can show only those.
3. Open the order. Choose which customer in your books it belongs to, change items or prices if you agreed on that by phone, then **confirm** it. It becomes a normal sale. Or **reject** it with a reason, which the customer reads.
4. Press **Processing, Ready, Dispatched, Delivered** as you go. The customer sees each step within a minute.

Good to know:

- Stock in a waiting online order is held, so it cannot be ordered twice online. The counter can still sell it: the POS warns nobody about held stock, so look at waiting orders first.
- A waiting online order runs out after 7 days. The customer then sees it as cancelled.
- The customer can cancel until you confirm it or save it as a draft sale. After that they are told to call.
- The customer can read the **Notes** of an online order. Do not write anything there that is only for the office.
- An online order cannot be deleted, only rejected, because the customer is following it.
- Shown to customers: name, description, picture, price of each unit, and "Only 3 left" when stock is low. Never shown: costs, suppliers, balances, staff names, or how much there is when there is plenty.

## Settings

On the **POS server** (`server/.env.example`):

| Setting | What it is |
|---|---|
| `SHOP_API_KEY` | The password between the website's server and the POS: a long random secret of 32 characters or more. Empty: the POS has no online shop at all. |

On the **website** (`shop/.env.example`):

| Setting | What it is |
|---|---|
| `POS_URL` | Where the POS server answers, without `/api`. |
| `POS_KEY` | The same secret as `SHOP_API_KEY`. |
| `PICTURES_URL` | Only when the POS keeps pictures in Cloudflare R2: the same address as its `R2_PUBLIC_URL`. |
| `SHOP_URL` | The address customers open. |
| `SHOP_PHONE` | The number behind "Call the shop". |
| `SHOP_LIVE` | `false` shows a test bar and keeps Google away. `true` opens the shop. |

Build the website again after changing any of them.

**Why there is a key:** the POS is on the internet, so anyone could send it requests. The key lets it answer only your own website. Customers never see it: it stays on the website's server.

**Test key:** both example files hold the same test key, so a copy of each works on one computer. Anyone who can read the code knows it, so the live server and the live website refuse to start with it.

The website must run behind a proxy that puts the visitor's address last in `X-Forwarded-For`; the POS counts tries by that address. nginx does this. **Check it on your host before going live:** if the last address belongs to the host itself, all customers together share 30 orders an hour.

## Going live

The order matters. The new server code reads columns the old database does not have. **If it is published before step 2, Booked orders, products and settings stop opening.** Check whether your server publishes itself from GitHub; if so, do steps 1 and 2 before you push.

1. Back up the live database.
2. Run every waiting database update with `npx prisma migrate deploy` in `server/`. The online shop needs `20261227000000_online_orders`; `20261225000000_field_gps` and `20261226000000_staff_locate` belong to the staff app. These three only add things, so the POS running today carries on.
3. Make a secret, set it as `SHOP_API_KEY` on the server, publish the server, then the POS website.

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

4. In **Settings, Online shop**, check the smallest order and tick the products. Add photos and selling prices where the page asks for them.
5. Publish the website with `POS_URL`, `POS_KEY`, `SHOP_URL`, `SHOP_PHONE` and `SHOP_LIVE=false`. Orders are real from this moment, even with the test bar. Place one order, take it through every step, then cancel its sale.
6. Set `SHOP_LIVE=true` and publish again.

**There is no simple way back to the old server code** once the first online order exists: the old code expects a booker on every order, so Booked orders would stop opening. To stop online orders, close the shop as below and keep the new code.

## Closing the shop

- **No new orders for a while:** untick the products in Settings, Online shop. Customers can still follow their orders.
- **Closed completely:** remove `SHOP_API_KEY` from the server and restart it. The website keeps showing the products it last knew until it is restarted, but no order can be placed.
- **The key got out:** make a new one, set it in both places, and publish both.

## When something is wrong

| What the customer sees | Why |
|---|---|
| "We could not confirm your order." | The POS did not answer. Pressing "Place order" again is safe: it never makes a second order. |
| "Too many orders from this connection." | 30 orders in an hour from one address. |
| "Too many tries." when finding an order | More than 20 tries in 15 minutes from one address, or 10 in an hour for one order. |
| A product is missing | It is not ticked, not active, or none of its units has a price. |
| "The shop is not available right now." | The POS has not given its products since the website was built. The page opens by itself within seconds of the POS answering; nothing has to be built again. |

If the POS does not answer while the website is being built, the build still finishes and every page says "The shop is not available right now." The build log says why, and which setting to put right. A POS that goes away later changes nothing: the last known products stay.
