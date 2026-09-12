# Client

React + TypeScript single-page application, built with Vite.

## Where is `client/.env`?

There isn't one, and that is deliberate.

**All configuration lives in a single `.env` at the repository root**, shared by
both workspaces. Vite is pointed at it with `envDir: repositoryRoot` in
[`vite.config.ts`](vite.config.ts), so `import.meta.env` resolves from there
exactly as it would from a local file.

One file was chosen over two because the client and the API have to agree on
values that only work when they match — the API's `APP_ORIGIN` must be the
origin the dev server actually serves on, or the browser's session cookie is
rejected. Keeping those in separate files is how they drift apart.

```
traders/
├── .env               ← every setting, both workspaces (git-ignored)
├── .env.example       ← documented template; copy this to start
├── client/            ← no .env here, by design
└── server/            ← no .env here, by design
```

## What reaches the browser

Only variables prefixed `VITE_`. Everything else in `.env` — the database URL,
the JWT secret — is read by the Node process and never enters the bundle.

| Variable | Used by | Reaches browser |
| --- | --- | --- |
| `VITE_API_BASE_URL` | API client | **yes** |
| `WEB_PORT` | Vite dev server | no |
| `PORT` | Express, and the dev proxy target | no |
| `APP_ORIGIN` | Express CORS | no |
| `DATABASE_URL`, `JWT_SECRET`, … | Express only | no |

Never put a secret behind `VITE_`. Anything with that prefix is compiled into
JavaScript that every visitor can read.

## Ports

Both ports come from `.env`, so a clash with another project on the same machine
is fixed in one place:

```bash
WEB_PORT=5180      # Vite dev server
PORT=4010          # Express API
APP_ORIGIN="http://localhost:5180"   # must match WEB_PORT
```

`strictPort` is on. If the port is taken, Vite fails loudly rather than sliding
to the next one — because a silent move would leave `APP_ORIGIN` pointing at an
origin the app is no longer served from, and every authenticated request would
fail with a confusing CORS error instead of an obvious startup error.

## How requests reach the API

The dev server proxies `/api` and `/uploads` to Express, so the browser only
ever talks to one origin. That is the same shape Nginx provides in production,
which is what lets the session live in a `SameSite=Lax` HTTP-only cookie with no
cross-origin credential handling anywhere.

```
Browser → localhost:5180 ─┬─ /            → Vite (React app)
                          ├─ /api/*       → proxy → localhost:4010 (Express)
                          └─ /uploads/*   → proxy → localhost:4010 (Express)
```

## Commands

Run from the repository root:

```bash
npm run dev              # API and web app together
npm run dev:client       # web app only
npm --prefix client run build   # production build into client/dist
npm --prefix client run test    # component tests
```
