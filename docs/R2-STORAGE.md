# Pictures in Cloudflare R2

Product pictures and the business logo can be kept in a Cloudflare R2 bucket
instead of on the server's disk. R2 is reached over the S3 protocol with the
official AWS SDK. Nothing else moves: products, stock, customers, invoices and
ledgers stay in PostgreSQL, and no document or invoice is ever stored in R2.

It is **off unless you turn it on.** `STORAGE_DRIVER` stays `local`, and every
deployment behaves exactly as before until its owner sets `STORAGE_DRIVER=r2`.

Contents: [how it works](#how-it-works) · [Cloudflare setup](#1-cloudflare-setup) ·
[configuration](#2-configuration) · [the page's security policy](#3-let-the-page-show-the-pictures) ·
[checking the settings](#4-check-the-settings) · [moving the existing pictures](#5-move-the-existing-pictures) ·
[switching over](#6-switch-over) · [going back](#going-back) · [troubleshooting](#troubleshooting)

## How it works

The browser still uploads to the API (`POST /api/products/:id/image`,
`POST /api/business/logo`), as it always did. The API checks the bytes, redraws
the picture, and writes it to R2. Credentials never leave the server; the browser
only ever sees the public address of a finished picture.

| | Product picture | Logo |
| --- | --- | --- |
| Accepted | PNG, JPEG or WebP, up to 3 MB | PNG, JPEG or WebP, up to 2 MB |
| Stored as | WebP, longest side at most 1024 px | PNG, longest side at most 600 px |
| Object name | `products/<product id>/<12-hex content hash>.webp` | `business/<business id>/logo-<12-hex content hash>.png` |

A user's own profile picture is stored the same way, as `users/<user id>/<12-hex content hash>.webp`
(at most 512 px). `storage:migrate` moves only product pictures and logos, so a profile picture added while
`STORAGE_DRIVER=local` stays on the disk until its owner uploads it again.

- **What is checked.** The file's own first bytes decide what it is, not the type
  the browser declared; anything that is not a PNG, JPEG or WebP is refused with
  `422`. Pictures over 40 million pixels are refused, so a small file that
  expands into a huge image cannot exhaust memory. Rotation from a phone's EXIF
  data is applied, and then all metadata (location, camera) is dropped.
- **Names come from the content.** Uploading the same picture twice stores it
  once, and a name never changes meaning, so every object is sent with
  `Cache-Control: public, max-age=31536000, immutable`.
- **The database.** `Product.imagePath` / `Business.logoPath` keep holding the
  address the browser loads, now `https://<your media domain>/products/…`.
  Two new nullable columns, `Product.imageKey` and `Business.logoKey`, hold the
  object name. A row with a key is in R2; a row without one still points at a
  local file (`/uploads/…`), which is served exactly as before. Both kinds can
  exist side by side, which is what makes the migration safe to do gradually.
- **Replacing and removing.** The new object is stored, then the row is updated,
  and only then is the old object removed. If the row cannot be saved, the object
  that was just written is taken back; an object another row is already using is
  never touched. The `r2` driver **never deletes a local file**.
- **When R2 is not reachable.** An upload answers `503` with the code
  `STORAGE_UNAVAILABLE` and the message "Image storage is not reachable right now.
  Please try again in a moment."; the row is left as it was. Nothing else in the
  system is affected: the product list, sales, and invoices all work, and a
  printed invoice falls back to the logo bundled with the API. A request to
  R2 waits at most 5 s to connect and gives up after 15 s without an answer, and is
  tried up to three times in all, so a dead network cannot hold the till for long.
  R2 is not contacted when the server starts.
- **Two people at once.** If two requests change the same product's picture (or the
  logo) at the same moment, the one that read the record first is refused with
  `409 CONFLICT` ("changed by someone else a moment ago") and nothing of the other
  is touched; the same picture sent twice together simply succeeds.
- **A monthly ceiling.** The server counts every request it makes to R2 and, once the
  month's free allowance is used up, stops using R2 until the next month: uploads are
  refused, and pictures kept in R2 show as the default image. It is on by default;
  see [the monthly request limit](#the-monthly-request-limit).
- **Offline.** The order screen keeps pictures on the device. Pictures on the
  media domain are asked for with CORS so the service worker can read and keep
  them; see [CORS](#cors-rule) below.

## How few requests reach R2

A busy shop does not make a busy bucket, because a picture passes through four layers and
only what the first three did not answer reaches R2:

| Layer | Where | What it saves | Setting |
| --- | --- | --- | --- |
| 1. The device | the browser's own cache, and the offline store of the web app | A device downloads a picture **once**. Every later order, search, invoice or screen on that device uses its own copy, with no request at all. A picture's name is its content and it is sent `immutable` for a year, so the copy is never checked again. | built in |
| 2. Cloudflare's cache | in front of your media domain | The devices of a city share one copy: only the first request for a picture from each Cloudflare location reaches R2. | a **custom domain** on the bucket; `npm run storage:check` proves it works |
| 3. This server | a folder on its disk | The business logo is read from R2 **once**, not once per restart or per process, and a printed document still carries the real logo while R2 is unreachable or the month's allowance is used up. | `R2_LOCAL_CACHE_DIR`, `R2_LOCAL_CACHE_MAX_MB` |
| 4. R2 | the bucket | Whatever is left. | the monthly limit |

**What 100,000 orders cost.** Nothing. Taking an order, searching products, posting
an invoice or printing a slip never asks R2 for a product picture: the address is in the
database and the device loads it from its own copy (layer 1). What reaches R2 in a day is an
upload (one check and one write), the occasional logo read, and the first request for each
picture from each Cloudflare location. For example, a catalogue of 5,000 pictures used on 20
devices in one city is about 5,000 requests to R2 on the first day with Cloudflare's cache
in front (each new device downloads the pictures once, to work offline, and the cache
answers all but the first), and close to none after that. Without the cache it would be up
to 5,000 × 20 = 100,000 reads on the first day, still only once per device.

- **Use a custom domain, never the `r2.dev` address.** Cloudflare says an `r2.dev` address
  is rate limited, meant for development, and has no caching; caching needs a custom
  domain. Cloudflare caches `.webp` and `.png` files by default and honours the
  `Cache-Control: public, max-age=31536000, immutable` these pictures are sent with, so
  no Cache Rule is needed. `npm run storage:check` asks for its probe picture twice and
  reports `Cloudflare cache`: `PASS` when the second answer came from the cache, and
  otherwise says what it saw (no header, `DYNAMIC`, `BYPASS`) and what to change.
- **Each Cloudflare location keeps its own copy** (the cache pages say a resource is cached
  in the data centre that served the request), so a new location's first request for a
  picture still reaches R2 once. `storage:check` can only show the location it runs from.
- **Not stated on Cloudflare's pricing page:** whether a request answered from the cache is
  billed. It follows from R2 billing the requests *it* receives, and the cache answering
  means R2 never receives it, but it is an inference; watch R2's own usage figures in the
  Cloudflare dashboard for the first weeks.
- **What the monthly counter sees.** Only this server's own requests (uploads, checks, logo
  reads). Browsers fetch pictures from the public address directly, so neither the cache hits
  nor the misses are visible here; the dashboard is the source of truth for those.
- **The copy on this server** holds only what this server reads: the business logo for
  documents. Names are content, so a copy is never stale and is never refreshed. It lives in
  the machine's temporary folder by default (set `R2_LOCAL_CACHE_DIR` to keep it elsewhere,
  `R2_LOCAL_CACHE_MAX_MB` for its size, 64 by default; `0` turns it off). It is only a
  convenience: if the folder cannot be written the server works as before and asks R2.
  The copy is not served to browsers; they use the media domain.

## 1. Cloudflare setup

1. **Create a bucket** (R2 → Create bucket). Note its name.
2. **Give it a public address.** Open the bucket → Settings → Custom Domains →
   Connect Domain, and use a name on a domain you have in Cloudflare, e.g.
   `media.yourshop.com`. Use a custom domain rather than the `r2.dev` address:
   `r2.dev` is rate-limited and not cached, and is meant for trying things out.
3. **Create an API token** (R2 → Manage API tokens → Create). Permission:
   **Object Read & Write**, scoped to this one bucket. Copy the Access Key ID and
   Secret Access Key now; the secret is shown once. Your **Account ID** is on the
   R2 overview page.

### CORS rule

Bucket → Settings → CORS policy → add, with your web app's own address:

```json
[
  {
    "AllowedOrigins": ["https://shop.example.com"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "MaxAgeSeconds": 86400
  }
]
```

Without it the pictures still **show** — the app retries a refused request the
plain way — but they are not kept for offline use, and the browser console reports
each refusal. `npm run storage:check` tells you which case you are in.

The app asks for the CORS copy of a picture at its address plus `?cors=1` (the
bucket ignores the query). A browser that showed pictures before the rule existed
keeps those answers, without the CORS header, for a year; a separate address means
it never reuses them, and nothing has to be cleared by hand. Each device downloads
each picture once more.

## 2. Configuration

Set these in `server/.env` (or in the host's environment) — on the server only.
The secret must never be placed in the client or committed. (`server/.env` is the
file the API reads first; a value in a `.env` at the repository root is ignored
whenever `server/.env` also sets that name, and a normal install copied from
`server/.env.example` already sets `STORAGE_DRIVER` and the blank `R2_*` lines.)

| Variable | Value |
| --- | --- |
| `STORAGE_DRIVER` | `r2` (leave `local` until the checks below pass) |
| `CLOUDFLARE_ACCOUNT_ID` | the Account ID |
| `R2_ACCESS_KEY_ID` | the token's Access Key ID |
| `R2_SECRET_ACCESS_KEY` | the token's Secret Access Key |
| `R2_BUCKET_NAME` | the bucket's name |
| `R2_PUBLIC_URL` | the public address, `https://media.yourshop.com` (origin only — no path, no trailing `/`; must be `https` in production) |
| `R2_ENDPOINT` | optional. Defaults to `https://<account id>.r2.cloudflarestorage.com`; set it only for an EU/FedRAMP jurisdiction bucket or a test stand-in |
| `R2_LOCAL_CACHE_DIR` | optional. Where this server keeps its copy of the pictures it reads ([how few requests reach R2](#how-few-requests-reach-r2)). Blank means the machine's temporary folder |
| `R2_LOCAL_CACHE_MAX_MB` | optional. The most that folder may hold; the picture used longest ago goes first. `64` by default, `0` turns the copy off |

If `STORAGE_DRIVER=r2`, or any of `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
`R2_BUCKET_NAME`, `R2_PUBLIC_URL` is set, the server **refuses to start** unless
all five are present, and the message names each one that is missing.
(`CLOUDFLARE_ACCOUNT_ID` on its own does not count: other Cloudflare tools read the
same variable.) A blank value counts as not set. The five can be set while the
driver is still `local`: that is how you run the checks and the migration before
switching.

Docker: `docker-compose.yml` passes all of these (including `R2_ENDPOINT`) through
from `.env.docker`.
Render: add them under the service's Environment tab. Vercel API: see
[the note in VERCEL-BACKEND.md](VERCEL-BACKEND.md#pictures-in-r2).

### The monthly request limit

Cloudflare's free tier gives each month **1 million Class A** requests (writes such as
`PutObject`, and listings) and **10 million Class B** requests (reads such as
`GetObject` and `HeadObject`); deletes and the data transfer itself (egress) are free
([pricing](https://developers.cloudflare.com/r2/pricing/)). To stay inside it, the
server counts every request it makes to R2 — before making it, in the database
(`StorageUsage`, one row a month) — and once **either** class reaches its limit it
**stops using R2 until the next month**.

| Variable | Default | Meaning |
| --- | --- | --- |
| `R2_USAGE_LIMIT_ENABLED` | `true` | `false` turns the limit off: nothing is counted and nothing is refused. For a paid plan. |
| `R2_MONTHLY_CLASS_A_LIMIT` | `1000000` | Writes allowed per month. |
| `R2_MONTHLY_CLASS_B_LIMIT` | `10000000` | Reads allowed per month. |

A blank value means the default; a value that is not a whole number above zero
stops the server from starting, so a typo cannot quietly switch the protection off.
Docker passes all three through from `.env.docker`.

**While the limit is reached**

- A new product picture or logo is refused with `503 STORAGE_LIMIT_REACHED` and the
  message "Picture storage has used up its request allowance for this month…". The row
  keeps what it had, and nothing is sent to R2.
- A picture that lives in R2 is left out of the answers (its address is `null`) — in
  the product list, a single product, the business settings, and the lines of an
  invoice or a booking — so every screen shows its default image and the browser
  makes no request to R2 for it. The row still holds the picture; it comes back by
  itself when the month turns. Pictures still on the local disk (`/uploads/…`)
  are not affected.
- Printed invoices and recovery slips make no request to R2: they use the logo bundled
  with the API (a logo this process read a moment earlier may still be drawn from its
  memory).
- Removing a picture still clears the product; the object stays in the bucket, since
  R2 is not used. It is a few kilobytes and harmless.
- `npm run storage:migrate` stops at the first picture it cannot finish, says how many
  it did not get to (they are untouched) and exits with 1. Run it again next month, or
  raise the limit. `--verify-all` stops the same way and does not call the rest fine.
- The upload buttons stay on the screen; the message above explains why a try fails.
  (The screens hide them only for a deployment that cannot store files at all.)

**What is counted — read this**

- Only the requests **this server** makes: the check before an upload, the upload, the
  logo read for a document, and a migration. The requests a browser makes to the public
  address are made straight to Cloudflare and **cannot be seen here**, and they are
  where most Class B requests come from. Cloudflare's own count is therefore always the
  higher one. If that matters, set the limits a little lower than the real ones (for
  example 800000 and 8000000), and watch Cloudflare's dashboard (R2 → Metrics). The
  pricing page does not say whether a picture served from Cloudflare's cache on a
  custom domain counts as an R2 request, so this has not been assumed either way.
- A call counts once, even if the SDK had to retry it (up to three attempts).
- The month is the **calendar month in UTC**. Cloudflare's page says its allowance is
  monthly but not where the month starts, so the two may differ by up to a day.
- `storage:check` makes about five requests that are not counted.
- If the count cannot be read or written (the database is down), R2 is **not used** and
  an upload answers `503 STORAGE_UNAVAILABLE`: it fails safe.

**Timing.** Each process asks the database at most every 30 seconds whether the limit
has been reached, so one that did not make the last request itself may keep showing
R2 pictures for up to that long. When the month turns, everything is back at once.
A process remembers "reached" until the month turns or it restarts: after raising a
limit mid-month, restart the API.

```bash
cd server
npm run storage:usage
```

lists the last twelve months against the limits. In Docker:
`docker compose --env-file .env.docker exec api node dist/scripts/storage-usage.js`.

## 3. Let the page show the pictures

The web page's security policy allows images from its own address only. The media
domain has to be added to two directives — `img-src` (so the page may show the
pictures) and `connect-src` (so the service worker may fetch a copy for offline
use). Nothing else is widened.

| How the web app is served | What to do |
| --- | --- |
| **Nginx** (`deploy/nginx/naimat-traders.conf`) | Replace `https://media.example.com` with your media domain in **both** `Content-Security-Policy` lines (the server block and the `/index.html` block), then `sudo nginx -t && sudo systemctl reload nginx`. |
| **Docker** (`client/docker/app-body.conf`) | The same, in both lines; then `docker compose --env-file .env.docker up -d --build web`. |
| **Vercel** (`client/vercel.json`) | Add the origin after `'self'` in `img-src` and `connect-src` in the `Content-Security-Policy` header and redeploy. Vercel cannot read an environment variable here, so the domain has to be written in. |
| **Windows app** (served by the API itself) | Nothing: the API adds the origin of `R2_PUBLIC_URL` to the page's policy by itself. |

The placeholder in the Nginx and Docker files allows an address nothing uses, so
it is harmless until you replace it.

## 4. Check the settings

After installing the update, with the five `R2_*` values set, run once:

```bash
cd server
npm run build           # compiles the commands below into dist/
npm run storage:check
```

In Docker, run it inside the API container instead (the image is built with the
commands already compiled in):

```bash
docker compose --env-file .env.docker exec api node dist/scripts/check-storage.js
```

It writes a small probe picture, reads it back through the API and through the
public address, looks at the cache header and the CORS answer, asks for it again to
see whether Cloudflare's cache answers the repeat, and deletes the probe. Every line is `PASS`, `WARN` or `FAIL`:

```
  PASS  upload — the credentials can write to the bucket
  PASS  size — 45 bytes
  PASS  read back — the bytes are the ones that were sent
  PASS  public address — serves the same bytes
  PASS  cache header — public, max-age=31536000, immutable
  WARN  CORS for the app — no Access-Control-Allow-Origin for https://shop.example.com. …
  PASS  Cloudflare cache — request 2 was answered from Cloudflare's cache, so repeats like it do not reach R2. …
  PASS  cleanup — the probe object is removed
```

It exits `0` when nothing failed (warnings allowed), `1` on a failure, `2` when R2
is not configured. Fix any `FAIL` before going on; fix a CORS `WARN` if you want
offline pictures.

## 5. Move the existing pictures

**Run this on the machine that holds the real pictures** (the one whose
`UPLOAD_DIR` has the files), against the database that machine uses. Pictures
that exist only on another machine cannot be moved from here — the command only
reads the folder it is pointed at.

### Before you start

1. **Back up both** — the database (`pg_dump`, see DEPLOYMENT.md §7) and the
   uploads folder. This is your way back; take it even though nothing local is
   ever deleted.
2. Install the update and apply the database migration. It is additive — two new
   empty columns — and does not change any existing data:

   ```bash
   cd server
   npm ci
   npx prisma migrate deploy
   npm run build
   ```

   On the **Windows app**, after `git pull` run `npm run setup` and
   `npm run db:deploy` (the update adds packages and a database change; see
   WINDOWS_APP.md). With **Docker**, rebuild and restart:
   `docker compose --env-file .env.docker up -d --build` (its `migrate` service
   applies the database change).
3. Run [`storage:check`](#4-check-the-settings) and get no `FAIL`.

### Dry run

The command **does nothing unless you add `--apply`.** The dry run reads every
local file, redraws it exactly as a new upload would be, works out its object
name, asks R2 what it already holds, and writes a report. The database and the
bucket are not touched.

```bash
npm run storage:migrate
```

```
DRY RUN: nothing is uploaded and nothing in the database changes.
Reading pictures from /var/www/naimat-traders/server/uploads

  would-migrate Product  c97cd8d2-…  /uploads/products/RICE.jpg -> products/c97cd8d2-…/0db79337cbab.webp
  skipped       Product  a7e43b99-…  /uploads/products/gone.jpg  (the local file was not found)
  would-migrate Business 5ee7e68f-…  /uploads/business/logo.png -> business/5ee7e68f-…/logo-0de78ab2c493.png

Dry run finished: 2 would move, 0 already in R2, 0 failed, 1 skipped, 0 were done before.
Report: /var/www/naimat-traders/server/storage-migration-2026-12-15T10-00-00-000Z.json
Nothing has been changed. Add --apply to do it for real.
```

Read the report (`entries`, `sharedContent`, `localFilesNotReferenced`) before
applying. What the statuses mean:

| Status | Meaning |
| --- | --- |
| `would-migrate` / `succeeded` | Uploaded, read back and checked, and the row now points at R2 (or would). |
| `duplicate` | The same picture was already in R2; only the row is updated. |
| `skipped` | Nothing safe to do, with the reason: the local file is missing, the stored path is not a plain `/uploads/<folder>/<file>`, or the row was changed by someone while its picture was being copied (their change wins). |
| `failed` | Could not be done (unreadable file, not a picture, R2 refused). **The row is untouched**; running the command again retries it. |

The report also lists `sharedContent` (rows whose local files are the same file —
each gets its own copy under its own id) and `localFilesNotReferenced` (files in
the folder that no record points at: reported, never uploaded or touched).

### Apply

```bash
npm run storage:migrate -- --apply --verify-public --journal migration-journal.jsonl
```

For each picture, in this order: read the local file → redraw → upload (skipped if
that exact object is already there) → **read it back and compare its hash** (and
with `--verify-public`, fetch it from the public address and compare again) → only
then update the row, and only if the row still says what it said when it was read.
A picture that fails any step leaves its row pointing at the local file. Only the
two picture columns are written; `updatedAt` is not moved. The local files are not
touched.

It is safe to stop (Ctrl+C) and to run again: finished rows have a key and are not
looked at again, and an upload that was interrupted is simply redone. A second run
after a clean migration prints `0 moved` and sends nothing.

Options (`npm run storage:migrate -- --help` for the list):

| Option | |
| --- | --- |
| `--apply` | Do it. Without it, nothing is written anywhere. |
| `--source <folder>` | The folder that holds `products/` and `business/`. Default: `UPLOAD_DIR`. |
| `--verify-public` | Also fetch every picture from `R2_PUBLIC_URL` and compare. Needs the custom domain to be live. |
| `--keep-original-bytes` | Copy the files exactly as they are instead of redrawing them like a new upload. Larger, and not resized. |
| `--only products\|business` | Do one kind. |
| `--limit <n>` | Stop after *n* pictures — useful for trying five first. |
| `--retries <n>` | Attempts per picture before it is reported as failed (default 3). |
| `--report <file>` / `--journal <file>` | Where the JSON report goes (default: a timestamped file in the current folder) / one JSON line per picture, written as it happens. |

Exit status: `0` all fine, `1` some pictures failed (the rest are done), `2` could
not start.

### Docker, Render

Docker: `docker compose --env-file .env.docker exec api node dist/scripts/migrate-images-to-r2.js [options]`
(the uploads volume is already where the command looks). Render: the same, from the
service's shell, with the disk mounted.

### Check afterwards

```bash
npm run storage:migrate -- --verify-all --verify-public
```

It re-checks every picture the database says is in R2: the object is there and its
bytes still hash to the name it was given. Run it again
before you ever decide to remove the local files.

## 6. Switch over

1. Set `STORAGE_DRIVER=r2` and restart (`pm2 restart naimat-api`,
   `docker compose --env-file .env.docker up -d`). From now on **new uploads go to R2**; pictures already
   in R2 keep working whichever driver is set.
2. In the app: open a product, upload a picture, reload; open Settings, change the
   logo and print an invoice.
3. **Keep the local `uploads` folder and its backups** for a few weeks. Nothing
   uses those files once a row has a key, but they are the original copies. When
   you are sure, remove them yourself; the software never does.

## Going back

The local files were never touched, so going back is a database question:

1. Set `STORAGE_DRIVER=local` and restart. New uploads are written to disk again;
   pictures already moved to R2 keep showing from R2.
2. To put the rows back as they were, restore the pre-migration database backup —
   the paths in it point at the local files, which are all still there. The
   journal (`--journal`) also records every row's previous path.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| The server will not start: `Invalid R2 configuration` | A variable is missing; the message names it. Or `R2_PUBLIC_URL` is not `https` in production. |
| Upload answers `503 STORAGE_UNAVAILABLE` | R2 could not be reached or refused the request. The server log has the reason (operation, status, error name; never the credentials). Run `npm run storage:check`. A wrong key or bucket name shows as `AccessDenied`/`NoSuchBucket`. |
| Uploads answer `503 STORAGE_LIMIT_REACHED` and pictures show as the default image | This month's request allowance is used up (see [the monthly request limit](#the-monthly-request-limit)). `npm run storage:usage` shows the numbers. Wait for the next month, raise `R2_MONTHLY_CLASS_A_LIMIT` / `R2_MONTHLY_CLASS_B_LIMIT` and restart, or set `R2_USAGE_LIMIT_ENABLED=false` on a paid plan. |
| Pictures are blank, the console says the image was blocked by Content Security Policy | [Step 3](#3-let-the-page-show-the-pictures) was not done, or the domain written there is not the one in `R2_PUBLIC_URL`. |
| `storage:check` warns `Cloudflare cache` (no header, `DYNAMIC`, `BYPASS`, or never a hit) | Pictures are not being answered by Cloudflare's cache, so every request reaches R2 and counts. Almost always `R2_PUBLIC_URL` is an `r2.dev` address or a domain that is not connected to the bucket as a custom domain; otherwise a Cache Rule or a cookie rule on that hostname is bypassing the cache. The line says which. Run the check again after the fix. |
| Pictures show but are missing when offline | The CORS rule (step 1) is missing, or does not list the web app's exact address. `storage:check` shows `WARN`. |
| The migration reports `failed: its content differs from what was sent` | R2 returned different bytes than were sent. The row was not changed; run it again. If it repeats, check `storage:check` and the network between the server and R2. |
| The migration reports `skipped: the local file was not found` | The row points at a file that is not in `--source`. Either the file was already lost, or you are running on the wrong machine/folder. The row is left alone. |
| Vercel: uploads still answer `501 STORAGE_READ_ONLY` | That deployment still has `STORAGE_DRIVER=readonly`. See [VERCEL-BACKEND.md](VERCEL-BACKEND.md#pictures-in-r2). |

## What was and was not tested

The suite runs the real AWS SDK against an in-process S3-compatible stand-in
(`server/tests/helpers/fake-s3.ts`), including retries, timeouts, a stopped
server, truncated and corrupted downloads. That proves the application's own
behaviour; it cannot prove that **your** bucket accepts the credentials, serves
the domain, or carries the CORS rule. `npm run storage:check` is that proof, and
has to be run once with the real values. The verdict `storage:check` gives about Cloudflare's cache was tested
on the header values Cloudflare documents, and the command was rehearsed against stand-ins that mimic a working
cache, a `DYNAMIC` answer and no header; whether your domain's cache really answers is what the real run shows.
Likewise, the monthly counter was tested against
the stand-in and a real database, not compared with Cloudflare's dashboard: check the two
agree after the first week.
