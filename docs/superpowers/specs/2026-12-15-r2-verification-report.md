# R2 image storage — verification report

Date: 2026-12-15. Branch: `dev`, nothing committed or pushed. Everything below was run
on this machine against a **throwaway** PostgreSQL cluster (port 5499) and an
in-process S3-compatible stand-in for R2. The user's own PostgreSQL (port 5432) and
any real data were never touched, and no real R2 credentials were used.

## What this proves, and what it cannot

| Proved here | Not provable here |
| --- | --- |
| The application's behaviour with the real AWS SDK over HTTP against a stand-in: uploads, replace, remove, rollback, retries, timeouts, a stopped server, truncated/corrupted downloads, 5xx. | That **your** bucket accepts the credentials, serves the custom domain, returns the CORS header, or caches. Run `npm run storage:check` once with the real values. |
| The migration CLI end to end on seeded data (dry run, apply, re-run, verify-all). | The migration on the real images/database. It has not been run against anything real; it needs your go-ahead and the machine that holds the files. |
| The page's security policy, the picture component and the service worker in a simulated browser (jsdom / sandbox). | A real browser's offline behaviour with a real CORS bucket. Check once: load the order screen, go offline, reload. |
| `sharp` loads and the lockfile carries the Linux x64 (glibc and musl) and Windows binaries. | Sharp running inside the Vercel function (not exercised; see the note in VERCEL-BACKEND.md). |

## Results

| Check | Result |
| --- | --- |
| Server typecheck (`tsc --noEmit`) | clean |
| Server lint (`eslint .`) | clean |
| Server build (`npm run build`), compiled commands in `dist/scripts/` | succeeds |
| Server tests (full suite, after the cache layers; four shards) | 105 files: 104 passed, 1 skipped, 1 failed. 2323 tests passed, 2 skipped, **1 failed**: `storage.service.test.ts > deleteFile > refuses to delete outside its bucket`, which stats the repository-root `.env` and this machine has none (present before this work, unrelated to it). Run with `TZ=UTC` |
| Client typecheck (`tsc -b --force`) | clean |
| Client lint (`eslint .`) | 0 errors; 7 warnings, all in files this work did not touch |
| Client tests | 97 files, 1221 tests passed |
| Client production build (`npm run build`) | succeeds; `dist/sw.js` contains the new media-picture branch |
| `prisma migrate deploy` on an empty database, then `migrate diff` against the schema | all 44 migrations apply; "No difference detected" |

### Server tests added by this work

| File | Tests | Covers |
| --- | --- | --- |
| `tests/unit/storage-env.test.ts` | 29 | Configuration: missing/blank/partial R2 values, defaults, https in production; the monthly limit's three settings (defaults, off, custom, blank, refused when invalid) |
| `tests/unit/image-pipeline.test.ts` | 23 | Format by bytes; EXIF rotation and metadata removal; CMYK; animated WebP (first frame); small pictures not enlarged; transparency; empty, truncated, text, SVG and GIF refused; over-pixel-limit refused; deterministic hash; burst of uploads two at a time |
| `tests/unit/r2-store.test.ts` | 17 | Real SDK vs the stand-in: retries, give-up after 3, connection refused → 503, not-found → null, no credentials in logs; under a budget: class of each request, nothing reaches R2 once refused |
| `tests/unit/storage-r2.test.ts` | 34 | The `r2` driver: dedupe, keys, rollback only for what this call created, tampered keys never reach delete; the local copy (survives a restart, used when R2 is unreachable, nothing kept for a failed read, off at 0) |
| `tests/unit/object-cache.test.ts` | 19 | The disk copy: round trip, same name as in R2, no half-written files, refuses names that are not object names (`..`, absolute, backslash, too deep), lets go of the one used longest ago, never the one just given, an unusable folder is an empty cache |
| `tests/unit/edge-cache.test.ts` | 11 | The verdict on Cloudflare's `cf-cache-status`: HIT (any request) passes; no header, DYNAMIC, BYPASS and never-a-hit each warn with what to change |
| `tests/unit/storage.service.test.ts` | +2 | Local driver: byte-signature check, extension from the real format |
| `tests/unit/web-app.test.ts` | +4 | Page policy with and without a media domain |
| `tests/unit/migration-args.test.ts` | 13 | Command line: dry run by default, bad options refused, `--help` |
| `tests/integration/r2-images.test.ts` | 27 | Product and logo upload/replace/remove over HTTP with a real database, invalid files, 413, R2 down (503, row unchanged, app usable; delete during an outage leaves an orphan, not an error), DB failure rollback, two requests at once (409, never a row naming a deleted object), legacy `/uploads` rows kept, invoice PDF with an R2 logo and with R2 down |
| `tests/integration/storage-migration.test.ts` | 31 | Dry run changes nothing; apply; local files untouched; second run does nothing; row edited mid-run; killed half-way then re-run; corrupted download; shared files; missing/odd paths; `--verify-all`; stops when the monthly allowance runs out and a later run finishes it |
| `tests/integration/r2-usage.test.ts` | 20 | The monthly counter against a real database: counts by class and month, exactly the limit allowed, either class stops everything, 20 of 60 simultaneous requests get through, month turns at midnight UTC, fails safe when the count cannot be written, what the screens are told |
| `tests/integration/r2-limit.test.ts` | 12 | With the allowance used up: R2 pictures withheld from the product list, one product, business settings, invoice and booking lines; uploads and logo uploads refused with the reason; removal still works; documents print with no request to R2 |
| `tests/integration/r2-limit-off.test.ts` | 3 | With `R2_USAGE_LIMIT_ENABLED=false`: no limiter, nothing counted, pictures stored and shown even past the limit |
| `tests/unit/usage-report.test.ts` | 6 | The `storage:usage` table: months newest first, shares of the limit, reached month marked, limit off, last twelve months |

### Client tests added

| File | Covers |
| --- | --- |
| `src/components/ui/product-image.test.tsx` | CORS for media-domain pictures, none for `/uploads`, one plain retry before the icon |
| `src/features/offline/service-worker.test.ts` | The worker run in a sandbox: takes over media pictures asked for with CORS, keeps them, serves them offline without asking again, never keeps a refusal, leaves everything else alone |
| `src/features/offline/pictures.test.ts` | Offline picture cache: `ignoreVary`, one failure does not stop the rest |

## Rehearsal of the commands on seeded data

Seeded a throwaway database (3 products with real JPEG files, one whose file is missing,
one with no picture, a logo, one orphan file) and ran the compiled commands against the
stand-in bucket:

1. `storage:migrate` with **no R2 settings**: dry run lists 4 would-migrate, 1 skipped; exit 0.
2. Dry run with R2 settings and `--verify-public`: same report; the rows before and after were **identical**.
3. `--apply --verify-public --journal`: 4 moved, 1 skipped; every row got `https://…/products/<id>/<hash>.webp`
   and its key; 5 journal lines.
4. Second `--apply`: 0 moved, 4 "done before"; no upload was made.
5. `--verify-all --verify-public`: "Checked 4 picture(s)… Everything is where the database says it is."
6. The local files were all still present afterwards.
7. `storage:check`: PASS on upload, size, read back, public address, cache header, cleanup;
   WARN on CORS (the stand-in sends none, which is exactly what the check is for). With nothing
   configured: a clear message and exit 2.

## Final review

A fresh reviewer (read-only, most capable model) read the whole change against the plan's Review Focus. Nothing Critical. Fixed, each with a test that failed first where code was involved:

- **Two uploads at once could leave a row naming a deleted object (R2 only).** The picture/logo update is now a compare-and-set on what was read (409 `CONFLICT` for the loser; the same picture sent twice together succeeds), and a rollback never deletes an object some row names. Reproduced first by a real concurrent test; stable over three consecutive runs.
- **An ambient `CLOUDFLARE_ACCOUNT_ID` stopped the API from starting** on a deployment that had not opted in. It no longer counts as the start of an R2 setup.
- **Runbook:** the settings go in `server/.env` (not the root `.env`); Docker commands carry `--env-file .env.docker` and there is a container form of `storage:check`; Windows-app update steps added; wording on timeouts, `--verify-all`, `--verify-public` and which variables trigger validation corrected; `R2_ENDPOINT` is passed through by compose.

Deferred minors (not fixed; none can lose data):

- A corrupt object of the right size at a key is trusted by `HEAD`, so a re-run keeps failing on it rather than rewriting it (the row stays on the local file).
- A stalled (not refusing) R2 can make a request slow (up to three 15 s attempts per call; an upload is HEAD + PUT, and a replace then deletes the old object after the commit), possibly past nginx's 60 s or Vercel's 30 s function limit.
- `sharp` and the AWS SDK load when the server starts for every driver, so an update needs `npm ci` / `npm run setup` (the update steps say so); lazy loading would remove the dependency for `local` deployments.
- A `R2_PUBLIC_URL` with a path prefix shows pictures but they are not kept offline (documented as origin-only, not validated).

## Monthly request limit (added after the first review)

Asked for afterwards: count the requests per month and, when Cloudflare's free tier is
reached, stop using R2 and show the default image; with an environment key to turn it on
and off. Figures from <https://developers.cloudflare.com/r2/pricing/> (page modified
2026-12-08): free tier per month, Standard storage, **1 million Class A** and **10 million
Class B** requests, egress free; `PutObject` and listings are Class A, `GetObject` and
`HeadObject` are Class B, `DeleteObject` is free.

- **Settings:** `R2_USAGE_LIMIT_ENABLED` (default `true`), `R2_MONTHLY_CLASS_A_LIMIT`
  (1000000), `R2_MONTHLY_CLASS_B_LIMIT` (10000000). Invalid values stop the server at start.
- **Counting:** one atomic SQL statement per request, before it is made, in a new
  `StorageUsage` table (migration `20261215120000_storage_usage`, one row a month).
- **At the limit:** no request reaches R2; uploads answer `503 STORAGE_LIMIT_REACHED`;
  R2 pictures are left out of the answers (`imagePath` / `logoPath` null) so the screens show
  their default image; documents print with no R2 request; `storage:migrate` stops and
  says how many pictures it did not reach.
- **Rehearsal** (compiled commands, throwaway database, stand-in bucket, allowance of 2
  writes): the migration moved one picture, was refused part-way through the second, said
  "STOPPED EARLY … 3 picture(s) were not attempted and are untouched" and exited 1;
  `storage:usage` showed `2 / 2 100.0% … REACHED`. After raising the limit, the same command
  moved 2 more, found 1 already in R2, skipped the missing file, and `--verify-all` reported
  everything in place; local files were all still there.
- **Applied the migration:** to the rehearsal database (all 45 migrations applied cleanly) and by every
  integration run (the test helper runs `migrate deploy`).

What it cannot do, stated in the runbook as well: it counts only the requests **this server**
makes. Pictures that browsers fetch from the public address go straight to Cloudflare and are
invisible here, so Cloudflare's own figure is always the higher one (set the limits a little
under the real ones). The pricing page does not say whether cached reads on a custom domain
count, nor where its month starts; neither was assumed. It was not compared with a real
Cloudflare dashboard.

## Keeping requests to R2 low (added after the monthly limit)

Asked for: do not go to the cloud every time; keep objects locally; call R2 less so the limit is not
reached early, for a shop taking very many orders over the same products.

**Where requests really come from (read from the code before changing it):** orders, searches, invoices
and slips never read a product picture from R2; the address is in the database and the device loads
it, once, then from its own copy (browser cache, `immutable` for a year, and the service worker's
offline store). The server itself reads R2 only for the business logo on printed documents. So
the volume that matters is browsers fetching pictures from the media domain (first load per device,
plus every device downloading the whole catalogue once to work offline).

- **Server disk copy** (`object-cache.ts`, read order memory, disk, R2): the logo is read from R2 once
  rather than once per restart or process, and documents keep the real logo when R2 is unreachable or
  the month's allowance is used up. Names are content, so a copy is never stale. Bounded (64 MB, least
  recently used goes first), any disk problem makes it an empty cache rather than an error, names that
  are not object names are refused so nothing can be written outside the folder.
  Settings `R2_LOCAL_CACHE_DIR`, `R2_LOCAL_CACHE_MAX_MB` (0 = off).
- **Cloudflare's cache in front of the media domain** is the large lever for browser reads, and it needs
  no code: a custom domain on the bucket (not `r2.dev`, which Cloudflare says is rate limited and
  not cached). `storage:check` now asks for a probe picture twice and reports `Cloudflare cache`
  (`cf-cache-status`), saying what to change if it was not answered from the cache. The probe is a real
  `.png` because Cloudflare caches by file extension and a `.txt` probe would have reported a false warning.
- **Rehearsal** of the compiled `storage:check` against the stand-in bucket and three stand-in public
  addresses: cache working (MISS then HIT) gave `PASS` naming request 2; `DYNAMIC` gave `WARN` with the
  Cache Rule to add; no header gave `WARN` naming `r2.dev` and the custom domain. All three exit 0.
- **Not done, on purpose:** serving pictures through this API from its disk (it would put every picture
  request on the shop's server and give up the CDN); thumbnails; reading Cloudflare's own usage figures.
- **Not verified:** that Cloudflare's cache answers for your domain (the real `storage:check` shows it), and
  whether a cache hit is billed: Cloudflare's pricing page does not say. The docs call that an inference and
  advise watching R2's usage figures in the Cloudflare dashboard.

## Rulings and known limits

1. Nothing is committed, on a branch or otherwise (your rule; shared folder).
2. No `--retry-failed`: a failed row keeps no key, so a plain re-run retries it.
3. The migration's row update is raw SQL so `updatedAt` is not moved.
4. `client/vercel.json` is not edited (domain unknown, no env variables in a rewrite); the Nginx/Docker policies carry a placeholder host to replace.
5. The local driver gained a byte-signature check and names files by their real format.
6. The 40-megapixel input cap is kept; a decode that large with two jobs at once could approach PM2's 400 MB restart limit (mitigated by sequential reads; not profiled).
7. The page policy widens `connect-src` as well as `img-src`, because the service worker's and the offline cache's fetches are governed by it.
8. A media-domain picture refused for CORS is retried once without `crossorigin`, so a bucket missing its CORS rule still shows pictures.
9. The service worker serves media-domain pictures cache-first (names are content hashes).
10. Compare-and-set applies to R2 pictures only; local files stay last-write-wins, as before.
11. Deleting an old object is best-effort after the database commit.
12. Extra commands/options beyond the brief: `--verify-all`, `--help`, `storage:check`.

Known limit: the 4 machine-specific failures this laptop normally shows were 1 in the final run; the three date-range failures in `expenses.test.ts` (a UTC+5 clock) did not occur this time.
13. The limit is **on by default**: the point is to protect the free tier, and a paid-plan owner turns it off with one setting.
14. **Either** class reaching its limit stops all R2 use, as asked ("stop using R2"), rather than stopping only writes or only reads.
15. The count lives in PostgreSQL, not memory, so every process (PM2, Docker, Vercel instances) shares it and a restart does not forget it; the month is the UTC calendar month.
16. Deletes are free to Cloudflare and uncounted, but are not made once the limit is reached either; the object stays as an orphan.
17. Pictures are withheld by returning `null` from the API, never by changing the rows, so they come back by themselves when the month turns.
18. `uploadsEnabled` stays true when the limit is reached: the screens' wording for false says "this deployment does not store uploaded files", which would be untrue. The `503` message explains at the moment of trying.
19. If the counter cannot be written, R2 is not used (fail safe, `STORAGE_UNAVAILABLE`).
20. Retries inside one call and the few requests of `storage:check` are not counted separately.
21. A process looks at the database at most every 30 s, so one that did not make the last request may keep showing R2 pictures for up to that long; "reached" is remembered until the month turns or the process restarts (restart after raising a limit mid-month).
22. The migration stops at the first refusal; an object it had just put before the refusal stays in R2 unverified, and the next run finds it, verifies it and updates the row.
23. Extra command beyond the request: `npm run storage:usage`.

Deferred (not done): reading Cloudflare's own usage figures with a read-only API token would count the browser reads too; it needs a new secret and was not asked for.
24. The server disk copy sits in the machine's temporary folder by default and holds only what the server reads (the logo): pictures are not copied there, because the server never serves them.
25. The integration tests that count R2 requests run with the copy off (`R2_LOCAL_CACHE_MAX_MB=0`), because the copy is shared by every run on a machine and would otherwise make their counts depend on what an earlier run left; the copy has its own tests.
26. `storage:check` waits 1.5 s and asks up to two more times for a hit, since Cloudflare may need a moment to store the first copy; the verdict is a warning, never a failure, because caching is a deployment choice and a pass shows only the location the command runs from.
