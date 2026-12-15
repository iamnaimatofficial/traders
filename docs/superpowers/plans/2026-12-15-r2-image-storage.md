# Cloudflare R2 Image Storage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New product images and logos are validated, optimised and stored in Cloudflare R2; existing local images can be moved there safely by a verified, resumable script; nothing changes for a deployment that does not opt in.

**Architecture:** `storage.service.ts` stays the single entry point and gains an `r2` driver (selected by `STORAGE_DRIVER=r2`) beside the unchanged `local` driver. A Sharp pipeline decides what bytes are stored; a thin S3 wrapper (`r2-store.ts`) talks to R2. The database keeps the URL column and gains a key column. A compiled CLI migrates old files and a second one smoke-tests real credentials.

**Tech Stack:** TypeScript, Express 4, Prisma 7 / PostgreSQL, multer (memory), `@aws-sdk/client-s3`, `sharp`, vitest + supertest; React + Vite + service worker on the client.

**Spec:** `docs/superpowers/specs/2026-12-15-r2-image-storage-design.md` (approved 2026-12-15). Differences from the spec, decided while planning: there is **no `--retry-failed` flag** (a failed row keeps `imageKey IS NULL`, so a plain re-run retries it); `client/vercel.json` is **not edited** until the media domain is known; the migration's row update is raw SQL so `updatedAt` is not touched.

## Global Constraints

- Keep the existing TypeScript style; **no `prisma format`**; source files keep their existing line endings (`git config core.autocrlf` is `true`; edit with tools that preserve them, never `sed -i`).
- `STORAGE_DRIVER` default stays `local`; `local` behaviour is unchanged except one added byte-signature check. The `r2` driver **never deletes a local file**.
- Env names exactly: `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_URL`, plus optional `R2_ENDPOINT` (default `https://<CLOUDFLARE_ACCOUNT_ID>.r2.cloudflarestorage.com`). Secrets live in the API only; nothing about R2 credentials reaches the client or logs.
- Accepted formats JPEG, PNG, WebP decided from the bytes. Limits unchanged: logo 2 MB, product image 3 MB. Input pixel cap 40 000 000.
- Output: product `≤1024` px longest side, WebP quality 80, key `products/<productId>/<sha256[0..12]>.webp`; logo `≤600` px, PNG, key `business/<businessId>/logo-<sha256[0..12]>.png`. `sha256` is of the **stored bytes**.
- Object headers: `Cache-Control: public, max-age=31536000, immutable`, correct `Content-Type`.
- SDK: `forcePathStyle: true`, `region: 'auto'`, `maxAttempts: 3`, connect timeout 5 s, request timeout 15 s, `requestChecksumCalculation` and `responseChecksumValidation` both `'WHEN_REQUIRED'`.
- Any R2 failure becomes `AppError(503, 'STORAGE_UNAVAILABLE', ...)` with a plain message; the database is written only after the object is stored; a fresh object is removed if the database write fails, **only if this upload created it**.
- At most 2 image jobs at once; no R2 call at boot; `/api/health` unchanged.
- Server tests never use the user's PostgreSQL on 5432: use the throwaway cluster on 5499 (memory note `testing-on-this-machine`). Run the client `npm run build` as well as vitest.
- Never run the migration against any real database, and never commit or push, without being asked.

## Review Focus

1. R2 refusing connections or answering 5xx during upload, replace and delete: expected 503, row unchanged, no leftover object, app otherwise usable (Tasks 3, 4, 5).
2. Re-uploading the same bytes for the same owner, then a database failure: the rollback must not delete the object the row already uses (Task 4).
3. Awkward images: EXIF-rotated JPEG, CMYK JPEG, animated WebP, 1×1 image, a 60-megapixel PNG, truncated file, a text file labelled `image/png`, SVG (Task 2).
4. A tampered or odd stored key (`../`, another owner's prefix, empty string) must never reach `DeleteObject` (Task 4).
5. Migration edge cases: row edited mid-run, missing local file, two rows sharing one file, corrupt file, killed half-way then re-run, GET returning different bytes than were put (Task 6).
6. Legacy `/uploads/...` rows while the driver is `r2`: still served; replacing one leaves the old local file alone (Task 5).

---

### Task 1: Dependencies, environment, database columns

**Files:**
- Modify: `server/package.json`, `server/package-lock.json`, `server/vercel.json`, `server/src/config/env.ts`, `server/src/utils/app-error.ts`, `server/prisma/schema.prisma`
- Create: `server/prisma/migrations/20261215000000_image_keys/migration.sql`
- Test: `server/tests/unit/storage-env.test.ts`

**Interfaces:**
- Produces: `env.R2: R2Config | undefined` where `R2Config = { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string; publicUrl: string /* no trailing slash */; endpoint: string }` (exported type from `env.ts`); `env.STORAGE_DRIVER: 'local' | 'readonly' | 'r2'`; `ErrorCode` gains `'STORAGE_UNAVAILABLE'`; Prisma fields `Product.imageKey String?`, `Business.logoKey String?`.

- [ ] **Step 1:** Write `storage-env.test.ts` (resetModules + stubEnv, as `storage.service.test.ts` does): `STORAGE_DRIVER=r2` with any of the five variables missing throws and the message names each missing one; with all five, `env.R2` is defined, `publicUrl` has no trailing slash, `endpoint` defaults to `https://acct.r2.cloudflarestorage.com`; `R2_PUBLIC_URL=not a url` is rejected; with `local` and all five set, `env.R2` is still defined (the migration needs it); with `local` and none set, `env.R2` is `undefined`; production safety rejects an `http://` `R2_PUBLIC_URL` when the driver is `r2`. Run: `npx vitest run tests/unit/storage-env.test.ts` — Expected: FAIL.
- [ ] **Step 2:** Install with the user's approval already given: `npm install @aws-sdk/client-s3 sharp` in `server/` (exact versions land in the lockfile); in `server/vercel.json` remove `sharp` and `@img` from `excludeFiles`.
- [ ] **Step 3:** Extend `env.ts`: enum `['local','readonly','r2']`, the six optional variables, the checks above (aggregate message in the style of the WhatsApp block), `env.R2`, and an `assertProductionSafety` line. Add `'STORAGE_UNAVAILABLE'` to `ErrorCode`.
- [ ] **Step 4:** Add the two nullable columns to `schema.prisma` (hand-edited, next to `logoPath` / `imagePath`, with a `///` comment that the key is the R2 object key and is null for legacy local files). Write the migration SQL by hand: `ALTER TABLE "Business" ADD COLUMN "logoKey" TEXT;` and `ALTER TABLE "Product" ADD COLUMN "imageKey" TEXT;`. Apply to the throwaway database with `prisma migrate deploy`, confirm `prisma migrate diff --from-migrations … --to-schema …` reports no drift, then `npm run db:generate`.
- [ ] **Step 5:** Run the new test (PASS), `npm run typecheck`, `npm run lint`.

### Task 2: Image pipeline

**Files:**
- Create: `server/src/modules/storage/image-pipeline.ts`
- Test: `server/tests/unit/image-pipeline.test.ts`

**Interfaces:**
- Produces:
  - `type ImageProfile = 'product' | 'logo'`
  - `type DetectedFormat = 'jpeg' | 'png' | 'webp'`
  - `interface ProcessedImage { buffer: Buffer; contentType: 'image/webp' | 'image/png' | 'image/jpeg'; extension: '.webp' | '.png' | '.jpg'; sha256: string; width: number; height: number }`
  - `detectFormat(bytes: Buffer): DetectedFormat | null` — signatures only, no decoding (PNG `89504e47…`, JPEG `ffd8ff`, WebP `RIFF????WEBP`)
  - `processImage(bytes: Buffer, profile: ImageProfile): Promise<ProcessedImage>` — throws `unprocessable(...)` with a user-readable message for anything not decodable as JPEG/PNG/WebP
  - `passThroughImage(bytes: Buffer): Promise<ProcessedImage>` — validates by decoding but returns the original bytes and their own content type (used by the migration's `--keep-original-bytes`)

- [ ] **Step 1:** Write the tests, building fixtures with `sharp` itself (`sharp({ create: … })`): a 3000×2000 JPEG becomes WebP with longest side exactly 1024 and a `RIFF…WEBP` signature; a 300×200 image is not enlarged; a logo of 1200×400 becomes PNG 600×200; an EXIF-orientation-6 JPEG comes out upright (width/height swapped) with no EXIF block (`sharp(out).metadata().exif` undefined); a PNG with transparency keeps alpha in the logo profile; a CMYK JPEG processes; an animated WebP yields a single frame; the same input twice gives identical `sha256`; `sha256` equals a fresh hash of `buffer`; rejects with `status 422` and distinct messages: empty buffer, truncated JPEG, text bytes, an SVG document, a GIF, and a 60 000 000-pixel PNG (build it as a tiny highly-compressible PNG); `detectFormat` returns the right value for each signature and `null` for SVG/GIF/random bytes; `passThroughImage` returns the identical buffer. Run — Expected: FAIL (module missing).
- [ ] **Step 2:** Implement with Sharp options `{ failOn: 'error', limitInputPixels: 40_000_000, animated: false }`, `.rotate()`, `.resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true })`, then `.webp({ quality: 80 })` or `.png({ compressionLevel: 9 })`; accept only `metadata().format` in jpeg/png/webp. A module-level gate allows 2 concurrent jobs (small promise queue, no new dependency). Constants for sizes/quality in one exported `PROFILES` object.
- [ ] **Step 3:** Run the tests (PASS), typecheck, lint.

### Task 3: R2 store and the S3 stand-in

**Files:**
- Create: `server/src/modules/storage/r2-store.ts`, `server/tests/helpers/fake-s3.ts`
- Test: `server/tests/unit/r2-store.test.ts`

**Interfaces:**
- Consumes: `R2Config` (Task 1).
- Produces:
  - `interface R2Store { put(key: string, body: Buffer, options: { contentType: string; cacheControl: string }): Promise<void>; head(key: string): Promise<{ bytes: number } | null>; get(key: string): Promise<Buffer | null>; remove(key: string): Promise<void>; publicUrl(key: string): string }`
  - `createR2Store(config: R2Config): R2Store`; `r2Store(): R2Store | null` (memoised, from `env.R2`)
  - `fake-s3.ts`: `startFakeS3(): Promise<FakeS3>` with `FakeS3 = { endpoint: string; objects: Map<string, { body: Buffer; contentType: string; cacheControl: string }>; calls: { method: string; key: string }[]; failNext(count: number, behaviour: 'status500' | 'reset'): void; corruptGets(on: boolean): void; stop(): Promise<void> }` — an `http` server speaking path-style `PUT/HEAD/GET/DELETE /<bucket>/<key>`, answering 404 `NoSuchKey` XML, `DELETE` 204.
- Failure mapping: not-found → `head` returns `null`, `get` returns `null`; everything else logs (`logger.error`, with operation and key, never credentials) and throws `AppError(503, 'STORAGE_UNAVAILABLE', 'Image storage is not reachable right now. Please try again in a moment.')`.

- [ ] **Step 1:** Write tests against the stand-in: put then head returns the byte length; get returns identical bytes; head/get of a missing key return `null`; remove is idempotent; the stored object has `Cache-Control: public, max-age=31536000, immutable` and the content type; `publicUrl('products/a/b.webp')` equals `<R2_PUBLIC_URL>/products/a/b.webp`; one injected `status500` is retried and the call succeeds; three in a row throw 503 `STORAGE_UNAVAILABLE`; a stopped server (connection refused) throws the same 503 quickly; the thrown message contains neither the access key nor the secret. FAIL first.
- [ ] **Step 2:** Implement the stand-in (≈80 lines) and the store with the SDK settings from Global Constraints (`endpoint` from config, `credentials` from config).
- [ ] **Step 3:** Run (PASS), typecheck, lint. If the SDK sends `aws-chunked` or checksum headers the stand-in cannot parse, fix the SDK options, not the stand-in.

### Task 4: Storage service, r2 driver

**Files:**
- Modify: `server/src/modules/storage/storage.service.ts`
- Test: `server/tests/unit/storage-r2.test.ts` (new); `server/tests/unit/storage.service.test.ts` stays green and gains one case for the byte-signature check

**Interfaces:**
- Consumes: `processImage`, `detectFormat` (Task 2); `r2Store`, `createR2Store` (Task 3).
- Produces (existing exports unchanged):
  - `StoredFile` becomes `{ url: string; key: string; bytes: number; objectKey: string | null; created: boolean }` (`objectKey` is the R2 key or `null` for `local`; `created` is `false` when R2 already held the identical object)
  - `StoreFileInput` gains `ownerId?: string` (required when the driver is `r2`)
  - `interface StoredRef { url: string | null; key: string | null }`
  - `objectKeyFor(bucket: StorageBucket, ownerId: string, image: ProcessedImage): string`
  - `releaseStored(bucket: StorageBucket, ownerId: string, previous: StoredRef, keep?: string): Promise<void>` — best-effort, never throws
  - `discardStored(bucket: StorageBucket, ownerId: string, stored: StoredFile): Promise<void>` — no-op unless `stored.created`
  - `readStoredImage(bucket: StorageBucket, ref: StoredRef): Promise<Buffer | null>` — R2 object by key (small content-addressed in-memory cache, 4 entries) else legacy local file via `keyFromUrl`; any failure logs and returns `null`
  - `uploadsEnabled(): boolean` (`STORAGE_DRIVER !== 'readonly'`)

- [ ] **Step 1:** Write `storage-r2.test.ts` (stand-in server + `vi.stubEnv` + `vi.resetModules()` per test): `storeFile` with a real JPEG for owner `o1` stores `products/o1/<12 hex>.webp`, returns `url = <public>/products/o1/….webp`, `objectKey` equal to that key, `created: true`, one `PUT`; the same bytes again returns the same key, `created: false`, and **no second PUT**; a text file labelled `image/png` → 422 and no PUT; a 3 MB + 1 byte buffer → 422 "smaller than"; stand-in down → 503 `STORAGE_UNAVAILABLE` and `objects` empty; `discardStored` removes an object it created but leaves one with `created: false`; `releaseStored` removes `previous.key`, skips it when equal to `keep`, skips keys not starting with `<bucket>/<ownerId>/` (cases: `../x`, `products/other-owner/a.webp`, `''`), never calls R2 for a legacy `/uploads/…` ref when the driver is `r2` and never deletes the local file, swallows a 503 from R2; `readStoredImage` returns bytes, serves a repeat from cache (one GET), returns `null` when the object is missing or R2 is down; `uploadsEnabled()` is true for `local` and `r2`, false for `readonly`; the `local` driver rejects a file whose bytes are not PNG/JPEG/WebP even when the declared type is `image/png`. FAIL first.
- [ ] **Step 2:** Implement. `r2` branch of `storeFile`: size/empty checks as today → `processImage(buffer, bucket === 'business' ? 'logo' : 'product')` → key → `head` (skip `put` when present, `created=false`) → `put` → return. `local` branch: today's code plus the `detectFormat` check. `releaseStored` effective key is `previous.key ?? keyFromUrl(bucket, previous.url)`; R2 keys go to `r2Store().remove` only after the prefix check; legacy local deletion only when the driver is `local`. `ensureStorageReady` for `r2` logs once and does nothing else.
- [ ] **Step 3:** Run both storage test files (PASS), typecheck, lint.

### Task 5: Wire the callers

**Files:**
- Modify: `server/src/modules/products/product.service.ts` (`updateProductImage`, `removeProductImage`), `server/src/modules/business/business.service.ts` (`updateBusinessLogo`, `removeBusinessLogo`, `toView` → `uploadsEnabled()`), `server/src/modules/documents/invoice-document.service.ts`, `server/src/modules/recovery/recovery.service.ts`, `server/src/middleware/error-handler.ts` only if `AppError` 503 is not already passed through
- Test: `server/tests/integration/r2-images.test.ts` (new); existing `products.test.ts`, `business.test.ts`, `invoice-images.test.ts` must stay green unchanged

**Interfaces:** Consumes Task 4. Behaviour: product/logo upload passes `ownerId` (product id / business id) and saves `imagePath: stored.url, imageKey: stored.objectKey` (`logoPath`/`logoKey` likewise); after the database commit `releaseStored(bucket, ownerId, { url: previousUrl, key: previousKey }, stored.key)`; on database failure `discardStored`. Removal clears both columns first, then `releaseStored`. The document services select `logoKey` and call `readStoredImage('business', { url: logoPath, key: logoKey })` before falling back to `defaultLogo()`. Read the key in a separate `findUnique`, so `BusinessView` and `productSelect` do not expose it.

- [ ] **Step 1:** Write `r2-images.test.ts` (top-level `await startFakeS3()`, set `STORAGE_DRIVER=r2` and the R2 variables on `process.env`, then dynamic-import the helpers; throwaway database; real JPEG/PNG fixtures from `sharp`): product upload returns an absolute `imagePath` under `R2_PUBLIC_URL`, the row has `imageKey`, the object exists in the stand-in with the immutable `Cache-Control`; replace leaves exactly one object (the new one) and the new row values; delete clears both columns and removes the object; `.sh` payload, SVG, and a text file labelled PNG → 422 with no object and the row unchanged; 3 MB + 1 → 413; stand-in stopped → 503 `STORAGE_UNAVAILABLE`, row unchanged, and `GET /api/products` still 200; a failure injected on the database write (monkey-patch `prisma.product.update` once) removes a freshly created object but not a pre-existing identical one; business logo upload/replace/delete mirror the product cases and `uploadsEnabled` stays true; a legacy row (`imagePath '/uploads/products/x.png'`, `imageKey null`, file present in `UPLOAD_ROOT`) is still served by `GET /uploads/products/x.png`, and replacing it stores to R2 while the old local file remains; an invoice PDF request with an R2 logo succeeds, and with R2 stopped still succeeds (default logo). Run — Expected: FAIL.
- [ ] **Step 2:** Make the edits above.
- [ ] **Step 3:** Run `r2-images.test.ts`, `products.test.ts`, `business.test.ts`, `invoice-images.test.ts`, `storage.service.test.ts` against the throwaway database (PASS), typecheck, lint.

### Task 6: Migration script and storage check

**Files:**
- Create: `server/src/modules/storage/migrate-to-r2.ts`, `server/src/scripts/migrate-images-to-r2.ts`, `server/src/scripts/check-storage.ts`
- Modify: `server/package.json` (scripts `storage:migrate` → `node dist/scripts/migrate-images-to-r2.js`, `storage:check` → `node dist/scripts/check-storage.js`), `.gitignore` only if reports could land in the repo
- Test: `server/tests/integration/storage-migration.test.ts`

**Interfaces:**
- Consumes: `processImage`, `passThroughImage`, `objectKeyFor`, `R2Store`, `prisma`.
- Produces:
  - `interface MigrationOptions { apply: boolean; sourceDir: string; keepOriginalBytes: boolean; verifyPublic: boolean; retries: number; limit?: number; only?: 'products' | 'business'; journalPath?: string }`
  - `interface MigrationDeps { prisma: PrismaClient; store: R2Store | null; fetchPublic?: typeof fetch; sleep?: (ms: number) => Promise<void> }`
  - `type EntryStatus = 'succeeded' | 'duplicate' | 'failed' | 'skipped' | 'would-migrate'`
  - `interface EntryResult { table: 'Product' | 'Business'; id: string; path: string; status: EntryStatus; reason?: string; key?: string; bytesBefore?: number; bytesAfter?: number }`
  - `interface MigrationReport { mode: 'dry-run' | 'apply'; startedAt: string; finishedAt: string; counts: Record<EntryStatus, number>; entries: EntryResult[]; sharedContent: { sha256: string; ids: string[] }[]; localFilesNotReferenced: string[]; totals: { bytesBefore: number; bytesAfter: number } }`
  - `migrateImages(options: MigrationOptions, deps: MigrationDeps): Promise<MigrationReport>`
  - `verifyMigrated(deps: MigrationDeps, options: { verifyPublic: boolean }): Promise<{ checked: number; problems: { table: string; id: string; key: string; reason: string }[] }>`
- Behaviour fixed by the spec: candidates are rows with `imagePath`/`logoPath LIKE '/uploads/%'` and key `NULL`; path must match `^/uploads/(products|business)/[^/\\]+$` and resolve inside `sourceDir`; dry run never calls `put`, never writes the database and never creates the journal, and tolerates `store: null`; apply order is read → process → `head` (existing identical object ⇒ status `duplicate`, no put) → `put` → verify (`head` size, `get` bytes whose sha256 equals the one in the key, and a public fetch when `verifyPublic`) → raw-SQL compare-and-set `UPDATE "<Table>" SET "<url col>"=…, "<key col>"=… WHERE id=… AND "<url col>"=<old path> AND "<key col>" IS NULL` (0 rows ⇒ `skipped`, "changed during migration"); each file retried `retries` times with back-off; every entry appended as one JSON line to the journal; `check-storage` puts/heads/gets/public-fetches/CORS-checks (sends `Origin: APP_ORIGIN`)/removes a probe object under `_storage-check/` and prints PASS/FAIL per step with a non-zero exit on any failure. The CLI parses `--apply --source <dir> --report <file> --journal <file> --keep-original-bytes --verify-public --retries <n> --limit <n> --only products|business --verify-all`, defaults to a dry run, and prints the summary and report path. **No code in these files deletes or moves a local file.**

- [ ] **Step 1:** Write `storage-migration.test.ts` against the stand-in, the throwaway database and a temp source folder built from real images: dry run reports `would-migrate`, `get`/`put` counts in `calls` are zero for put, the database snapshot is byte-identical and local files untouched; apply uploads, rows now hold absolute URL + key, **every other column of every row is unchanged including `updatedAt`**, local files still present, objects verified; a second apply makes no `put` and reports nothing to do; a missing file → `skipped` with reason, row untouched; a corrupt file → `failed`, row untouched; an unrecognised path (`https://…`, `/uploads/../x`) → `skipped`; two products sharing one source file → both migrated, one `sharedContent` group; a row edited between read and update (use a `deps.prisma` wrapper that edits after `put`) → `skipped`, not clobbered; one injected `status500` burst on the second product → that row `failed`, the first migrated, and a re-run migrates the failed one and leaves the first alone; `corruptGets(true)` → verification fails, row untouched; `verifyMigrated` reports a deleted object and a tampered body; an unreferenced file in the source folder appears in `localFilesNotReferenced`; `--keep-original-bytes` stores the original bytes (sha256 of body equals the source file's); logo rows migrate to `business/<id>/logo-….png`. FAIL first.
- [ ] **Step 2:** Implement `migrate-to-r2.ts`, the two CLI wrappers and the package scripts. Import `env` first in each CLI so `.env` loads; close the Prisma pool at the end.
- [ ] **Step 3:** `npm run build`, then dry-run the compiled CLI against the throwaway database and a fixture folder: `node dist/scripts/migrate-images-to-r2.js --source <fixtures> --report <file>`; open the report and check the counts. Run `storage-migration.test.ts` (PASS), typecheck, lint.

### Task 7: Client, CSP, offline cache

**Files:**
- Modify: `client/src/components/ui/product-image.tsx`, `client/src/features/offline/pictures.ts`, `client/sw/service-worker.js`, `deploy/nginx/naimat-traders.conf`, `client/docker/app-body.conf` (both CSP lines in each file), `server/src/middleware/web-app.ts`
- Test: `client/src/components/ui/product-image.test.tsx` (new), `client/sw/service-worker.test.ts` (new, evaluates the file against a stub `self`/`caches`), `server/tests/unit/web-app.test.ts` (extend)

**Interfaces:** `contentSecurityPolicy(html: string, mediaOrigin?: string): string` — appends the origin to `img-src` only when given; `webApp` passes the origin of `env.R2?.publicUrl`. `ProductImage` and `ImageWithFallback` render `crossOrigin="anonymous"` exactly when `src` matches `/^https?:\/\//i`. The service worker handles a cross-origin GET only when `request.mode === 'cors' && request.destination === 'image'` (stale-while-revalidate, `cache.match(request, { ignoreVary: true })`), and never intercepts no-cors cross-origin requests. `keepPictures` also matches with `ignoreVary: true`. Nginx/Docker templates add `https://media.example.com` to `img-src` with a comment saying to replace it with `R2_PUBLIC_URL`'s host. `client/vercel.json` is left alone (domain unknown).

- [ ] **Step 1:** Write the three tests: `ProductImage` renders `crossorigin` for an absolute URL and not for `/uploads/…`; the worker calls `respondWith` for a same-origin `/uploads/x.png`, for a cross-origin cors image, and not for a cross-origin no-cors image, an `/api/` call, or a POST; `contentSecurityPolicy(html, 'https://media.test')` contains `img-src 'self' data: blob: https://media.test` and without the argument is byte-for-byte the old policy. FAIL first.
- [ ] **Step 2:** Make the edits.
- [ ] **Step 3:** `npm test` in `client/` and `npx vitest run tests/unit/web-app.test.ts` in `server/` (PASS), then `npm run build` and `npm run lint` in `client/`.

### Task 8: Documentation and examples

**Files:**
- Create: `docs/R2-STORAGE.md`
- Modify: `server/.env.example`, `.env.docker.example`, `docs/ARCHITECTURE.md` (Storage section), `docs/DEPLOYMENT.md`, `docs/VERCEL-BACKEND.md`, `docs/RENDER-VERCEL.md`, `docs/DOCKER.md`, `README.md`; update the spec's "retry" and `vercel.json` lines to match this plan

- [ ] **Step 1:** `docs/R2-STORAGE.md` covers: what changed and why; variable table (names, meaning, example without secrets); creating the bucket, custom domain, bucket-scoped API token and the CORS rule (`GET`,`HEAD` from `APP_ORIGIN`); `npm run storage:check`; migration runbook (dry run → review report → `--apply` → `--verify-all --verify-public` → set `STORAGE_DRIVER=r2` → keep the old folder, delete by hand later); rollback (set `STORAGE_DRIVER=local`; old files still there); Vercel switch; offline-caching note; `db:clean` does not clear R2; troubleshooting table (503, CSP, CORS, missing Sharp binary). Other files get short, accurate edits replacing the "object storage later" sentences.
- [ ] **Step 2:** Re-read each edited doc for statements that are now false.

### Task 9: Whole-system verification

- [ ] **Step 1:** `server`: `npm run lint`, `npm run typecheck`, `npm run build`; then the full vitest suite on the throwaway cluster in four shards as the memory note describes (expect only the four known machine-specific failures; anything else is a regression).
- [ ] **Step 2:** `client`: `npm test`, `npm run lint`, `npm run build`.
- [ ] **Step 3:** Run the dry-run CLI end-to-end on fixture data (Task 6 Step 3 command) and an `--apply` run **only against the throwaway database and the stand-in**; keep both reports.
- [ ] **Step 4:** Write the testing and verification report (`docs/superpowers/specs/2026-12-15-r2-verification-report.md`): what was run, results, what could not be proven without real credentials (objects in the real bucket, real custom domain, real CORS) and the exact `npm run storage:check` command that proves it.
- [ ] **Step 5:** Stop the throwaway PostgreSQL by its own `pg_ctl stop`; list modified files; do not commit.
