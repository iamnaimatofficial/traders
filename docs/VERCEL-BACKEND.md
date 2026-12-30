# Running the API on Vercel

The API can run as a Vercel serverless function instead of on Render, so the
whole system lives on one platform. Two projects, one repository: the web app
from `client/`, the API from `server/`, and the web app rewrites `/api` through
to the API project so the browser still sees a single origin.

That last part is not optional, and the reasoning is the same as it is on
Render — see [RENDER-VERCEL.md](RENDER-VERCEL.md#why-the-rewrite-and-not-two-hostnames).
The session cookie is `SameSite=Lax` and will not cross to another hostname.

## What changes on a serverless platform

Vercel gives a function one request at a time, on an instance it creates and
discards as it likes. Three things in this API depended on the opposite, and all
three are handled — but the first two need a setting, so read them.

### The filesystem is discarded

Anything written during a request is gone by the next one, on a different
instance. An upload would appear to succeed and then be missing, which is worse
than refusing it.

So set `STORAGE_DRIVER=readonly`. With it:

- `POST /api/business/logo` and product-image uploads answer
  `501 STORAGE_READ_ONLY` with an explanation, rather than lying.
- The settings screen hides the upload control entirely and says where the logo
  comes from instead — a button that can only fail is not worth showing.
- Invoices and recovery challans print the logo bundled with the API at
  `server/assets/logo.png`. Replace that file to change the letterhead; it is
  committed, so a deploy carries it. Keep it small — pdfkit re-encodes the raw
  pixels into every document, so a 1093 px export adds 792 KB to each invoice
  where the 400 px one in the repository adds 126 KB.

`server/vercel.json` names the file in `includeFiles`, because the path is built
at runtime and Vercel's bundler only packs files it can see being imported.
Remove that line and documents print without a letterhead.

The same line names the font files that set Urdu and the thermal slip, for the same
reason. Without them the thermal slip never opens, whatever its language, and neither
does any document with Urdu on it. Keep the line under 256 characters: Vercel refuses a
longer one.

### Rate limit counters cannot live in memory

Vercel runs as many instances as it needs. An in-memory limit of ten failed
sign-ins is ten *per instance*, so an attacker spreading attempts across them
gets as many tries as there are instances, and the control that exists to stop
password guessing stops nothing.

The counters are in Postgres (`RateLimit`, see
`src/middleware/rate-limit-store.ts`), which every instance already reads. There
is no setting: this is how it works everywhere now, Docker and Render included.
It costs one indexed upsert per limited request, and fails open if the database
is unreachable — a database that cannot be reached cannot serve the request
anyway, so refusing traffic there would turn a blip into a lockout.

### There is no start-up hook

`server.ts` — port binding, SIGTERM draining — is not used here at all.
`api/index.js` exports the Express app, and the runtime calls it. The only
start-up work left is `assertProductionSafety()`, which runs at module load,
once per cold start.

Nothing else runs in the background: no timers, queues, cron jobs or warm caches
to lose. The one `setTimeout` in the codebase is the shutdown watchdog in
`server.ts`, and it is `unref`'d and never reached here.

## 1. Database

Use the **pooled** connection string — Neon's `-pooler` host, or your provider's
equivalent. This matters more here than anywhere else: every concurrent function
instance opens its own connection, and a direct endpoint runs out of them under
load where a pooler does not.

Migrations still go to the direct endpoint, and are converted automatically for
Neon. See step 4 — they do **not** run on deploy.

## 2. API project

```
Vercel -> Add New -> Project -> select this repository
  Root Directory: server
```

`server/vercel.json` supplies the rest: build command, the function's
`maxDuration` and `memory`, the bundled logo, and the catch-all rewrite that
sends every path to the single handler.

Environment variables — set them for **every** environment you will deploy,
Preview included. The build runs `prisma generate` through the same wrapper the
CLI uses, and that wrapper stops without `DATABASE_URL`, so a Preview build with
nothing set fails before it compiles.

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | The **pooled** connection string. |
| `JWT_SECRET` | 32+ random characters. `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `APP_ORIGIN` | The **web app's** Vercel URL, not this project's. |
| `COOKIE_SECURE` | `true` |
| `STORAGE_DRIVER` | `readonly` |
| `TRUST_PROXY_HOPS` | `2` — the web app's rewrite, then this project's router. Confirm it once; see below. |
| `LOG_LEVEL` | `info` |

`PORT` is meaningless here. `UPLOAD_DIR` is ignored under `readonly`.

Note the deployment URL when the first build finishes.

## 3. Web app project

Point the rewrite at the API project instead of at Render. In
`client/vercel.json`:

```jsonc
{ "source": "/api/:path*", "destination": "https://YOUR-API.vercel.app/api/:path*" }
```

Drop the `/uploads` rewrite, or leave it — under `readonly` nothing is ever
served from there, so it only ever 404s.

### Pictures in R2

`readonly` is the right setting if you do not need uploads here. If you do,
`STORAGE_DRIVER=r2` lets this deployment accept logos and product pictures,
because they go to Cloudflare R2 over HTTPS instead of to the discarded
filesystem. Set it and the five `R2_*` values in this project's environment, add
the media domain to the `img-src` and `connect-src` of the Content-Security-Policy
in `client/vercel.json` (Vercel cannot read an environment variable there), and
follow [R2-STORAGE.md](R2-STORAGE.md). Pictures that are already in R2 are shown
whichever driver is set. `server/vercel.json` no longer excludes `sharp`, which the
picture pipeline needs; this combination has been tested only against a local
stand-in for R2, not on Vercel itself, so check an upload on a preview deployment
first. The monthly request limit ([R2-STORAGE.md](R2-STORAGE.md#the-monthly-request-limit))
keeps its count in the database, which every function instance shares, so it works
here too; it needs the `StorageUsage` table, created by the same `prisma migrate deploy`.

Vercel cannot read an environment variable in a rewrite destination, so this URL
has to be committed. Everything else about the web app project is unchanged from
[RENDER-VERCEL.md](RENDER-VERCEL.md#3-web-app-on-vercel): root directory
`client`, and **no** environment variables.

Then set `APP_ORIGIN` on the API project to this project's URL, which you only
learn after its first deploy.

## 4. Migrations — not in the build

**Do not add `prisma migrate deploy` to the build command.** Vercel builds every
branch and every pull request, and each of those builds would run migrations
against whatever `DATABASE_URL` it was handed. A Preview deploy migrating the
shop's live database is a bad afternoon.

Run them deliberately, from a machine or a CI job that has the connection string:

```bash
DATABASE_URL="postgresql://..." npm run db:deploy
```

First deploy only, to install roles, the administrator and the reference data:

```bash
DATABASE_URL="postgresql://..." npm run db:seed:prod
```

Order matters: migrate, seed, *then* the first deploy — otherwise the first
request arrives at a database with no tables.

## 5. Verify

```bash
# 1. The function is up and can reach its database.
curl https://YOUR-API.vercel.app/api/health
# {"data":{"status":"ok","database":"connected",...}}

# 2. The web app's rewrite reaches it.
curl https://YOUR-APP.vercel.app/api/health
# Same body. A 404 here means the destination in client/vercel.json is wrong.

# 3. The session cookie survives the round trip. This is the one that matters.
curl -i -X POST https://YOUR-APP.vercel.app/api/auth/login \
  -H 'Content-Type: application/json' -d '{"email":"...","password":"..."}'
# Set-Cookie: naimat_session=...; Path=/; HttpOnly; Secure; SameSite=Lax

# 4. Uploads refuse honestly rather than pretending.
curl -i -X POST https://YOUR-APP.vercel.app/api/business/logo
# 501 {"error":{"code":"STORAGE_READ_ONLY",...}}
```

Then sign in through the browser, reload, and download an invoice. A session
that survives the reload proves the origin model; a letterhead on the PDF proves
the bundled logo shipped.

### Confirm `TRUST_PROXY_HOPS` once

The rate limiters key on the address Express derives from `X-Forwarded-For`, and
this number says how far back to trust it. Too low and every user shares one
address, so ten failed sign-ins lock out the whole shop for fifteen minutes; too
high and a client can claim any address it likes, which makes the limiter
decorative. Sign in once and check the request log shows a browser's public IP,
not a data-centre's.

## What to expect

- **Cold starts.** An instance that has not been used for a while takes a second
  or two to answer, and that includes opening a database connection. A shop
  billing all day will rarely meet one; the first sale of the morning might.
- **A 30-second ceiling** per request (`maxDuration`). Every endpoint here is
  far inside it, PDF rendering included.
- **No durable uploads, ever.** If the shop wants to upload its own logo later,
  that needs object storage — S3, R2, Vercel Blob — behind
  `storage.service.ts`, which is where such a change belongs and is why it is
  abstracted.
- **Connection count, not CPU, is the limit that bites.** Each warm instance
  holds a Prisma connection. That is what the pooled endpoint in step 1 is for;
  if you see the database refusing connections, that setting is the first thing
  to check.

## When the function crashes

`500: INTERNAL_SERVER_ERROR / FUNCTION_INVOCATION_FAILED` means the function
threw before it could answer. The page shows an error ID and nothing else; the
reason is in the runtime log:

```bash
vercel logs https://YOUR-API.vercel.app
```

or **Deployment → Runtime Logs** in the dashboard. Look for a line beginning
`[naimat-api] The API cannot start` — the entry point catches configuration
failures and prints exactly which check failed. A deployment in that state
answers every request with `503 CONFIGURATION_ERROR` rather than crashing, so
the URL itself tells you the problem is configuration and not code.

In order of likelihood:

| The log says | What to do |
| --- | --- |
| `sh: tsc: command not found`, exit 127 | A build failure, not a crash. `NODE_ENV=production` makes `npm ci` skip devDependencies, and the compiler is one. Both `vercel.json` files install with `--include=dev`; if you overrode the install command in the dashboard, put the flag back. |
| `No Output Directory named "public" found` | Also a build failure. Vercel requires a static output directory even for a project that is nothing but functions; `server/public/` exists, empty, to satisfy it. Never point `outputDirectory` at `dist` — the output directory is served publicly, and `dist` is the compiled server. |
| `COOKIE_SECURE must be true in production` | Set `COOKIE_SECURE=true`. A session cookie over plain HTTP is a session anyone on the network can take, so the API refuses to start. |
| `JWT_SECRET still contains placeholder text` | The value from `.env.example` is published in this repository. Generate one: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `APP_ORIGIN must be an https:// URL` | It is the **web app's** address, not this service's. |
| `Invalid environment configuration: DATABASE_URL …` | Not set for the environment being deployed. Vercel scopes variables per environment — a Preview deploy does not inherit Production's. |
| `Cannot find module '../dist/app.js'` | The build did not produce `dist/`. Check the build log: `npm run build` runs `prisma generate` then `tsc`. |
| `Cannot find module '.prisma/client/…'` | The Prisma client was not generated during the build. It must be `npm run build`, not a bare `tsc`. |

Two things that look like a crash and are not:

- **Every request 401 after a successful sign-in.** The cookie is not coming
  back; the rewrite in `client/vercel.json` is missing or points elsewhere. See
  step 3.
- **`relation "…" does not exist`.** The database has no schema. Migrations do
  not run on deploy — see step 4.

### The entry point is `api/index.js`, not `src/`

`server/src` is TypeScript and never executes on the platform. `npm run build`
compiles it to `server/dist`, and `api/index.js` imports that. Pointing Vercel
at anything under `src/` will not work: the runtime cannot read `.ts`, and the
path-based routing here is a single catch-all rewrite into that one file.
