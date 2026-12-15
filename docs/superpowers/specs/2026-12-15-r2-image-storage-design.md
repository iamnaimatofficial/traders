# Cloudflare R2 image storage — audit and design

Status: **proposed, awaiting approval.** Nothing in the application has been changed yet.
Date: 2026-12-15. Scope: product images, the business logo, and the one-off migration of images that already exist.

## 0. Read this first: the request was written for a different stack

The request describes a MERN project (MongoDB, plain JavaScript). This repository is not that:

| The request says | This repository |
|---|---|
| MongoDB / Mongoose | **PostgreSQL through Prisma 7** (`server/prisma/schema.prisma`) |
| Plain JavaScript, "do not introduce TypeScript" | **TypeScript already** in `server/` and `client/`. We keep following the existing TypeScript; nothing is converted. |
| Express | Express 4 (`server/src/app.ts`) |
| React frontend | React + Vite + Tailwind + TanStack Query (`client/`) |

Everywhere the request says "MongoDB document / collection", read "Prisma model / PostgreSQL table". The rule that matters survives the translation: **only media goes to R2**; products, stock, customers, invoices and payments stay in PostgreSQL.

---

# Part 1 — Audit of what exists today

## 1.1 How an upload works now (followed through the code)

```
<input type="file">                                   client/src/features/products/product-form-page.tsx  (ProductImagePanel)
  → FormData                                          client/src/features/business/logo-field.tsx        (LogoField)
  → POST /api/products/:id/image   (field "image", ≤ 3 MB, permission products.manage)
  → POST /api/business/logo        (field "logo",  ≤ 2 MB, permission business.manage)
  → multer.memoryStorage()                            server/src/modules/{products,business}/*.routes.ts
  → controller → service                              product.service.ts:updateProductImage, business.service.ts:updateBusinessLogo
  → storeFile()                                       server/src/modules/storage/storage.service.ts
  → writes  <UPLOAD_ROOT>/<bucket>/<uuid>.<ext>       bucket = 'products' | 'business'
  → DB stores the URL path  /uploads/<bucket>/<uuid>.<ext>
  → served by express.static('/uploads')              server/src/app.ts:104  (maxAge 7d in production)
  → nginx / Vercel / Docker-nginx proxy /uploads/ to Express
```

Replace is already ordered safely: store new file → commit DB → delete old file → on DB failure delete the new file (`business.service.ts`, `product.service.ts`). Delete clears the DB field first, then removes the file. Both survive into the new design unchanged.

## 1.2 Every upload endpoint

| Endpoint | Field | Limit | Permission | Notes |
|---|---|---|---|---|
| `POST /api/business/logo` | `logo` | 2 MB | `business.manage` | `business.routes.ts` |
| `DELETE /api/business/logo` | – | – | `business.manage` | |
| `POST /api/products/:id/image` | `image` | 3 MB | `products.manage` | `product.routes.ts:104` |
| `DELETE /api/products/:id/image` | – | – | `products.manage` | |
| `POST /api/products/import` | spreadsheet | `IMPORT_MAX_FILE_BYTES` | – | **Not an image.** Parsed in memory and discarded, never stored. Out of scope. |

There is no other upload anywhere in the API (checked every `multer` use). Nothing in payroll, expenses, invoices or customers stores a file.

## 1.3 Every database field that holds an image reference

Exactly two, found by reading the whole schema for `String?` fields named path/url/image/logo/file:

| Model | Field | Holds today |
|---|---|---|
| `Business` | `logoPath String?` (`schema.prisma:261`) | `/uploads/business/<uuid>.<ext>` |
| `Product` | `imagePath String?` (`schema.prisma:448`) | `/uploads/products/<uuid>.<ext>` |

There is **no key column** — the object key is derived from the URL by `keyFromUrl()`. The `StorageBucket` type also lists `'invoices'`, and `ensureStorageReady` creates that folder, but nothing writes to it.

## 1.4 Everything that reads a stored image

| Reader | Where | Needs |
|---|---|---|
| Browser `<img>` | `ProductImage` (lists, picker, cart, invoice lines, bookings) and `ImageWithFallback` (product form and detail page), `LogoField`, `BusinessCard` | a URL the browser can load |
| Invoice, challan, payslip, report PDFs and Excel | `invoice-document.service.ts:175`, `recovery.service.ts:132` → `readStoredFile()` → `printableLogo()` (`documents/logo.ts`) | the logo **bytes**, server-side. pdfkit and Excel accept only PNG/JPEG, so `logo.ts` already redraws a WebP logo as PNG |
| WhatsApp pictures | `pictures.ts:71` takes the logo bytes from the same document services and embeds them as a data URL | nothing extra — it is downstream of the two above |
| Offline mode | `client/sw/service-worker.js` (`/uploads/` stale-while-revalidate, cache `naimat-uploads`, 3000 entries) and `client/src/features/offline/pictures.ts` (`keepPictures` pre-fetches every product picture) | **same-origin** `/uploads/…` URLs — see risk R2 below |
| Offline snapshots in IndexedDB | `offline-sync.tsx:216` | just the stored `imagePath` strings |

Product images are **not** embedded in any PDF or Excel export (searched `documents/`); only the logo is.

## 1.5 What each deployment really uses

| Deployment | Evidence | Storage in practice |
|---|---|---|
| **Vercel API** (`server/vercel.json`, `server/api/index.js`) | `docs/VERCEL-BACKEND.md`; `client/vercel.json` rewrites `/api` and `/uploads` to `naimat-trader-api-eight.vercel.app` | `STORAGE_DRIVER=readonly`. Read-only filesystem, so uploads answer **501 STORAGE_READ_ONLY**, the settings screen hides the upload control, documents print the bundled `server/assets/logo.png`. **No uploaded image can exist on this deployment.** |
| **PM2 box** (`deploy/ecosystem.config.cjs`, `deploy/nginx/`) | `docs/DEPLOYMENT.md` | `STORAGE_DRIVER=local`, files in `server/uploads`, served by Express behind nginx, backed up with `rsync` |
| Render (`render.yaml`) | persistent disk at `/var/data/uploads` | `local` |
| Docker (`docker-compose.yml`) | `uploads` volume | `local` |
| Windows app | runs the API on the shop's PC | `local` |

So today **nothing in the repository uses object storage**, and the only places that can hold existing images are the `local` installs. `docs/VERCEL-BACKEND.md` already says object storage "belongs behind `storage.service.ts`" — this design follows that.

This checkout has no `server/uploads` folder and no database content, so I cannot list real images here. **The migration has to run on the machine that has the files** (see questions, §4).

## 1.6 Problems found in the current code

| # | Finding | Why it matters |
|---|---|---|
| R1 | **The file type is trusted from the browser's `Content-Type`.** `storeFile` checks `file.mimetype` only; it never looks at the bytes. The existing test stores a bare 16-byte PNG header and passes. | A renamed script or a corrupt file is accepted and stored under an image extension. |
| R2 | **Offline pictures are tied to same-origin `/uploads/`.** The service worker ignores other origins (`url.origin !== self.location.origin → return`), and `keepPictures` caches `/uploads/…` paths. | Moving images to an R2 domain would silently end offline product pictures unless the worker and CSP are updated too. This is the biggest hidden cost of the migration. |
| R3 | **CSP is `img-src 'self' data: blob:`** in four places: `deploy/nginx/naimat-traders.conf`, `client/docker/app-body.conf`, `client/vercel.json`, `server/src/middleware/web-app.ts` (Windows app; `tests/unit/web-app.test.ts` pins it). | The browser will block every R2 image until the media domain is added to each. |
| R4 | **No resize or compression.** A 3 MB phone photo is stored and sent as-is to every 56-pixel thumbnail. EXIF data, including GPS position, is kept. | Slow lists on mobile data; privacy leak. |
| R5 | **No de-duplication.** Every upload gets a random UUID name. | Same picture re-uploaded = another copy. |
| R6 | `uploadsEnabled` is computed as `STORAGE_DRIVER === 'local'` (`business.service.ts:66`). | Must become "not readonly", or R2 would hide the upload controls. |
| R7 | `npm run db:clean` (`scripts/reset-databases.mjs:189`) deletes the local upload folder. | It will never touch R2; stale objects are possible after a reset. Document it. |
| R8 | `sharp` is **not installed**, and `server/vercel.json` lists `sharp` and `@img` in `excludeFiles`. | Using Sharp on Vercel needs it as a direct dependency **and** those two excludes removed. |
| R9 | Nginx caps bodies at 5 MB, Vercel at 4.5 MB, the API at 3 MB. | Backend-mediated uploads fit under all three. |

## 1.7 Every location that needs integration

**Server**
- `src/config/env.ts` — new `r2` driver and its variables, validated at boot.
- `src/modules/storage/storage.service.ts` — stays the single entry point; gains the R2 driver. New files beside it for the R2 client and the Sharp pipeline.
- `src/modules/products/product.service.ts` (`updateProductImage`, `removeProductImage`), `src/modules/business/business.service.ts` (`updateBusinessLogo`, `removeBusinessLogo`, `uploadsEnabled`) — pass the owner id, store the key, release the old object by key.
- `src/modules/documents/invoice-document.service.ts:175`, `src/modules/recovery/recovery.service.ts:132` — read the logo bytes from whichever storage holds it.
- `src/app.ts` — `/uploads` static route stays (legacy files keep working).
- `prisma/schema.prisma` + one additive migration — `Product.imageKey`, `Business.logoKey`.
- `src/middleware/web-app.ts` — add the media origin to `img-src`.
- `src/middleware/error-handler.ts` — map storage failures to a clear 503 (it already handles `MulterError`).
- `package.json`, `package-lock.json`, `vercel.json` — dependencies, remove Sharp excludes.
- `.env.example` (server), `.env.docker.example`, `.github/workflows/ci.yml` (no change expected).
- **New:** `src/scripts/migrate-images-to-r2.ts` (migration), `src/scripts/check-storage.ts` (smoke test against real R2).

**Client**
- `client/sw/service-worker.js` — cache cross-origin images that the page fetched with CORS.
- `client/src/components/ui/product-image.tsx` — `crossOrigin="anonymous"` for absolute URLs, so the worker can store them.
- `client/src/features/offline/pictures.ts` — `keepPictures` works with absolute URLs.
- `client/vercel.json`, `client/docker/app-body.conf`, `deploy/nginx/naimat-traders.conf` — CSP `img-src` plus the media domain.
- No change to `logo-field.tsx` / `product-form-page.tsx` flow (same endpoints, same field names). Small wording change only if the 503 message needs one.

**Docs:** `docs/ARCHITECTURE.md`, `DEPLOYMENT.md`, `VERCEL-BACKEND.md`, `RENDER-VERCEL.md`, `DOCKER.md`, `README.md`, new `docs/R2-STORAGE.md`.

---

# Part 2 — Recommended R2 architecture

## 2.1 Decisions, with the reason for each

| Topic | Decision | Why |
|---|---|---|
| **Upload path** | **Backend-mediated.** Browser → API → Sharp → R2. No presigned URLs. | This is already how uploads work, so no client change. The API must open the bytes anyway to verify the format and re-encode them; a presigned upload would put unchecked bytes in the bucket and need a second process to clean them. R2 secrets never leave the server and the bucket needs no upload CORS. Files are ≤ 3 MB, under every proxy limit. Presigned uploads pay off for large files and video, which this app does not have. |
| **Selecting R2** | `STORAGE_DRIVER=r2`, explicit. Default stays `local`. | Nothing changes for any deployment until its owner switches it. Missing R2 settings stop the boot with a readable message instead of failing on the first upload. |
| **Variables** | The five requested, plus one optional `R2_ENDPOINT` (defaults to `https://<CLOUDFLARE_ACCOUNT_ID>.r2.cloudflarestorage.com`). | `R2_ENDPOINT` lets tests and a local S3 stand-in point the same code elsewhere. |
| **SDK** | `@aws-sdk/client-s3` only. No `lib-storage`, no presigner. | One small client; files are small enough for a single `PutObject`. |
| **Image tool** | `sharp` as an explicit dependency. Not `@napi-rs/canvas` (that stays for WhatsApp pictures). | It decodes the real bytes (the validation R1 lacks), resizes, strips EXIF and writes WebP. |
| **Database** | Keep `imagePath` / `logoPath` as the **public URL**; add nullable `Product.imageKey` and `Business.logoKey` holding the object key. | The request asks for both. Keeping the URL column means every existing read path (lists, bookings, invoices, offline snapshots, the client) works untouched. The key column means deletes never parse a URL, a later domain change never orphans objects, and the migration can tell "done" from "pending" with one `IS NULL`. Additive migration, no data changes. |
| **Object keys** | `products/<productId>/<sha256-12>.webp` and `business/<businessId>/logo-<sha256-12>.png` | Predictable (owner + content), unique per content. Same bytes for the same owner give the same key, so a repeat upload finds the object and skips the write. Because content decides the name, objects are immutable and can be cached for a year. Scoping by owner means deleting one product's image can never remove another's. |
| **Optimisation** | Products: longest side ≤ 1024 px, EXIF-rotated, metadata stripped, WebP quality 80. Logo: ≤ 600 px wide, PNG (transparency kept; pdfkit and Excel need PNG/JPEG). Input pixel cap 40 MP; animated input uses the first frame. | Typical product image drops from ~3 MB to well under 150 KB. Constants live in one file, easy to tune. |
| **Accepted types** | JPEG, PNG, WebP, decided from the **bytes** (Sharp), not the header. Anything else (SVG, GIF, HEIC, scripts) is refused with 422. Existing size limits kept (2 MB logo, 3 MB product). | "Others only where truly required" — none are. SVG is refused deliberately: it can carry script. |
| **Caching** | Objects carry `Cache-Control: public, max-age=31536000, immutable` and the right `Content-Type`. | Safe because keys change when content changes. |
| **Public domain** | A custom domain connected to the bucket (e.g. `media.<your-domain>`), set as `R2_PUBLIC_URL`. Not `r2.dev`. | Cloudflare documents `r2.dev` as rate-limited and for development; a custom domain gets the CDN cache. |
| **Failures** | SDK timeouts (connect 5 s, request 15 s), 3 attempts. Any storage failure becomes `503 STORAGE_UNAVAILABLE` with a plain message; the database is never written first. | Failed uploads cannot leave a dangling reference. |
| **R2 down** | No R2 call at boot. `/api/health` unchanged. Pictures load straight from R2 to the browser, so the API does not sit in that path. PDF logos: one-entry cache by key (content-addressed, never stale), and on failure fall back to the bundled default logo — the code already does that for a missing file. | The shop can keep selling while R2 is briefly away; only uploading is affected. |
| **Not blocking other requests** | Uploads run through Sharp and the SDK asynchronously, with at most two image jobs at once. | A burst of uploads cannot starve the thread pool the rest of the API uses. |
| **Legacy files** | `/uploads` static route stays. Rows with `imageKey IS NULL` and a `/uploads/…` path keep working exactly as now. The `r2` driver **never deletes a local file**. | Old references stay compatible for as long as the files exist. |
| **Wrong-object protection** | Deletes use the stored key only, and only if it starts with `<bucket>/<ownerId>/`. A replacement is skipped if old key equals new key. | A replace can never remove an object that belongs to another record or the one just written. |
| **Vercel** | Switching it to `STORAGE_DRIVER=r2` is what makes uploads possible there for the first time (R2 is reached over HTTPS, not the filesystem). Needs the Sharp excludes removed from `server/vercel.json`. | Optional and the owner's decision; the PM2 box works either way. |

## 2.2 The storage service

`storage.service.ts` keeps its current exports (`storeFile`, `deleteFile`, `keyFromUrl`, `readStoredFile`, `ensureStorageReady`, `defaultLogo`, `IMAGE_TYPES`) so the existing 15 storage unit tests and every caller keep working. Behind them:

```
storage.service.ts        public API, picks the driver from env
  ├─ local driver         today's code, moved unchanged
  ├─ r2 driver            PutObject / HeadObject / GetObject / DeleteObject, retries, timeouts, error mapping
  └─ image-pipeline.ts    sniff bytes → validate → resize/encode → sha256 → key
```

Callers change by a few lines: pass the owner id, save `stored.key` next to `stored.url`, and release the previous object through one helper that takes both URL and key (R2 object by key; legacy local file only when the driver is `local`).

## 2.3 Browser side

- `R2_PUBLIC_URL`'s origin is added to `img-src` **and `connect-src`** (the service worker's and the offline cache's fetches are governed by the latter) in the CSP locations (R3). As built: automatic for the Windows app; a placeholder in the Nginx and Docker files; `client/vercel.json` is left for the owner to edit once the domain is known.
- R2 bucket CORS: allow `GET`/`HEAD` from the app origin.
- `ProductImage` / `ImageWithFallback` set `crossOrigin="anonymous"` on absolute URLs. The service worker then caches those CORS responses (never opaque ones: Chrome counts each opaque response as roughly 7 MB of quota, so 3000 pictures could push the browser into deleting the offline sale data).
- If CORS is not configured, pictures still show with no `crossOrigin`; only offline caching is lost. The smoke script checks this.

## 2.4 Migration script

`npm run storage:migrate` (compiled, so it runs on a PM2 or Docker box that has no `tsx`).

| Aspect | Behaviour |
|---|---|
| **Mode** | **Dry run is the default.** Writing needs `--apply`. Dry run reads files, validates, computes the keys and sizes, reads R2 only to see what already exists, and writes nothing anywhere except the report. |
| **Discovery** | Rows from the database: `Product.imagePath LIKE '/uploads/%' AND imageKey IS NULL`, same for `Business.logoPath`. Then the upload folder is scanned and files that **no row references** are listed in the report (never uploaded, never touched). |
| **Per image** | read local file → validate with Sharp → same pipeline as new uploads (`--keep-original-bytes` copies as is) → key from content → `HEAD`; if the object is already there it is counted as a duplicate and not rewritten → `PUT` → **verify** (`HEAD` size, `GET` and SHA-256 compare, and with `--verify-public` a fetch from `R2_PUBLIC_URL`) → only then update the row. |
| **Safe DB update** | `UPDATE … SET imagePath = <public URL>, imageKey = <key> WHERE id = ? AND imagePath = <old path> AND imageKey IS NULL`. If someone replaced the image while the script ran, the update touches nothing and the entry is reported as "changed during migration". Only these two columns are written; name, price, stock, category and everything else are never in the statement. |
| **Idempotent and resumable** | State is the database itself (`imageKey IS NULL` = pending) plus content-derived keys. Run it twice, or after a crash, and finished rows are skipped. Each entry is also appended to a JSONL journal as it happens. |
| **Retry** | Each file is retried with back-off (`--retries`, default 3). A failed row keeps no key, so simply running the command again retries exactly those — there is no separate flag. |
| **Report** | `storage-migration-<timestamp>.json` (path set with `--report`, default the current folder) and a printed summary: **succeeded, failed, duplicates, skipped** (with the reason: file missing, unreadable image, already migrated, changed during migration), plus unreferenced files and total bytes before and after. |
| **Never deletes** | The script has no code that deletes or moves a local file. After a clean run and a separate `--verify-all` pass (re-checks every migrated row in R2 and at the public URL), the operator decides when to remove the old folder. Until then it is also the rollback. |

## 2.5 Rollout order

1. Approve this document.
2. Add migration + code behind `STORAGE_DRIVER=local` (default): application behaves as today.
3. Create the bucket, custom domain, CORS rule and an API token scoped to that bucket; run `npm run storage:check` with real credentials.
4. Run `storage:migrate` as a dry run on the machine with the files; review the report.
5. Run `--apply`, then `--verify-all`.
6. Set `STORAGE_DRIVER=r2` and restart. New uploads go to R2.
7. Keep the old folder for a few weeks; delete it by hand.

Steps 4–6 touch real data and happen only on explicit approval.

## 2.6 Test plan

Automated, runs in CI with no network and no real credentials: a small in-process S3-compatible server (the real SDK talks to it over HTTP, so retries, timeouts and error mapping are exercised for real) covering new upload, replace, delete, invalid format, oversized file, corrupt image, duplicate upload, R2 refusing connections, DB references after each failure, migration dry run and apply on fixtures (including idempotent re-run and resume), plus the existing suites. Then the client `npm run build` and vitest. The throwaway PostgreSQL on port 5499 is used for the integration tests, never the one on 5432.

What cannot be proven without your credentials: that objects land in your real bucket and load from your real domain. `storage:check` does that in one command (put, head, get, public fetch, CORS check, delete) when you run it.

---

# Part 3 — Risks I am accepting, and the open points

- Offline pictures depend on R2 CORS being configured (§2.3). Without it the app works, but pictures are not kept offline.
- Deleting the previous R2 object is best-effort after the database commit (as it is for local files today). A failure leaves an orphan object and a log line, never a broken reference.
- Thumbnail variants (a 200 px copy for lists) are left out; one optimised copy is the simplest thing that works. Easy to add later.
- `db:clean` does not clear R2 (R7).

# Part 4 — Decisions I need from you

1. **Where are the real images and the real database?** Per the repo, the live Vercel API cannot hold any, so I assume they are on the PM2/Render/Docker/Windows install. The migration must run there. Which one, and does it share the database with the Vercel deployment?
2. **What is the public media domain** (for example `media.yourdomain.com`)? It has to be written into the static CSP files; `client/vercel.json` cannot read an environment variable.
3. **Approve the additive migration** (`imageKey`, `logoKey`, both nullable).
4. **Approve two new dependencies:** `@aws-sdk/client-s3` and `sharp`.
5. **Turn uploads on for Vercel too** (`STORAGE_DRIVER=r2` there), or leave Vercel on `readonly`?
6. My calls you can overrule: migration re-encodes old images with the same pipeline (default; copying bytes untouched is one flag); the script never deletes local files; one rendition per image, no thumbnails.

# As built — where it differs from the above

- **CSP:** `connect-src` is widened as well as `img-src`; without it a service worker cannot fetch a picture from another origin, so nothing would be kept for offline use.
- **`client/vercel.json`** is not edited (the domain is not known and Vercel cannot read an environment variable); the runbook says what to add.
- **Pictures that CORS refuses** are retried once without `crossorigin`, so a bucket without its CORS rule shows its pictures (only offline copies are lost) instead of blanking them.
- **Local driver:** gained a byte-signature check and names files after what they really are.
- **Migration:** a plain re-run retries failures (no `--retry-failed`); `--verify-all` re-checks every migrated picture; `--help` lists the options.
- **Docker:** `docker-compose.yml` passes `STORAGE_DRIVER` and the five R2 values through (all blank by default, which changes nothing).
