# Deploying with Docker (Hostinger VPS)

This is the containerised path: one `docker compose up` brings up PostgreSQL,
the API, the web app and TLS. The alternative — installing Node, PostgreSQL,
PM2 and Nginx directly on the host — is in [`DEPLOYMENT.md`](./DEPLOYMENT.md).
Use one or the other, not both.

## Which Hostinger plan

**You need a VPS.** Shared and cloud hosting on Hostinger run PHP applications
from a managed web root; they give you no Docker daemon, no long-running Node
process and no way to listen on a port. Nothing in this guide works there.

On the VPS, either pick the **Ubuntu 24.04 with Docker** template when you
create it, or install Docker yourself on a plain Ubuntu image:

```bash
curl -fsSL https://get.docker.com | sh
```

Hostinger's hPanel also has a **Docker Manager** that can start a project from a
`docker-compose.yml`. It works, but the commands below are the same on any host
and are easier to read back when something needs checking, so this guide uses
SSH throughout.

The smallest VPS plan is enough for one shop. The build is the heavy part —
compiling the TypeScript and the browser bundle wants about 2 GB of RAM. If
yours has less, see [Building on a small VPS](#building-on-a-small-vps).

## Before you start

1. A domain, with an **A record pointing at the VPS IP address**, already
   resolving. Let's Encrypt verifies the domain by fetching a file over HTTP; if
   DNS has not propagated, issuing a certificate fails.
2. Ports **80 and 443 open**. On Hostinger this is the VPS firewall in hPanel,
   and `ufw` if you enabled it on the machine.
3. **A domain is not optional.** The app refuses to start in production without
   HTTPS: the session cookie is `Secure`, so a browser discards it over plain
   HTTP and nobody can sign in. There is no bare-IP deployment.

## Deploy

```bash
ssh root@your-vps-ip

git clone https://github.com/naimatmunna/traders.git /opt/naimat-traders
cd /opt/naimat-traders

cp .env.docker.example .env.docker
nano .env.docker          # fill in every value — see the notes in the file

docker compose --env-file .env.docker up -d --build
```

The first build takes a few minutes. When it finishes:

```bash
docker compose --env-file .env.docker ps
```

`db`, `api`, `web` and `certbot-renew` should be up, and `migrate` should show
as exited with code 0 — it applies the migrations and stops, which is what it is
for.

At this point the site answers on **http://** only, and says so in the `web`
logs. Nobody can sign in yet. That is expected: the next step is the
certificate, and the container had to be running to serve the challenge that
gets one.

### Get the certificate

```bash
docker compose --env-file .env.docker --profile certbot run --rm certbot
docker compose --env-file .env.docker restart web
```

The restart is needed once, and only once. nginx checks for a certificate when
it starts, so a brand-new one needs it; a *renewed* one does not, because the
file path does not change and the `web` container reloads itself twice a day to
pick it up.

Now open `https://your-domain`. The app offers first-run setup: create the
administrator and the business record there.

### Optional: seed the starting data instead

If you would rather not type the reference data in by hand:

Set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` in `.env.docker`, then:

```bash
docker compose --env-file .env.docker run --rm migrate npx tsx prisma/seed-prod.ts
```

Put them in the file rather than on the command line with `-e`: a password typed
into a shell stays in that shell's history, and on a server that history usually
outlives the person who typed it.

That creates the system roles, the business record, customer types, units and
expense categories — and an administrator. It writes no customers, products,
sales or stock. It is idempotent, so running it again after an upgrade tops up
anything a newer version added and changes nothing you have edited.

It runs on the `migrate` service because that image is the one with the
TypeScript toolchain; the API image deliberately has neither it nor the Prisma
CLI. Leave `SEED_ADMIN_PASSWORD` out and it seeds everything except the
administrator, which is then created through the setup screen — where the
password is never written to a file or a shell history. See
[`LOCAL-DATABASE.md`](./LOCAL-DATABASE.md) for the three seeds and what each is
for. Never run `db:seed:dev` against a live system; it fabricates customers and
sales, and refuses to run in production anyway.

## Updating

```bash
cd /opt/naimat-traders
git pull
docker compose --env-file .env.docker up -d --build
```

Migrations run automatically: `migrate` executes before `api` is allowed to
start, and the API stays on the old version until they have succeeded. If a
migration fails, the new API never starts — which is the behaviour you want from
a system that moves money.

Old images pile up. Reclaim the space when it matters:

```bash
docker image prune -f
docker builder prune -f
```

## Backups

Everything that cannot be rebuilt from the repository lives in two volumes:
`naimat-traders_db-data` and `naimat-traders_uploads`.

```bash
# Database
docker compose --env-file .env.docker exec -T db \
  pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" | gzip > backup-$(date +%F).sql.gz

# Uploaded logos and product images
docker run --rm -v naimat-traders_uploads:/data -v "$PWD":/out alpine \
  tar czf /out/uploads-$(date +%F).tar.gz -C /data .
```

With pictures in Cloudflare R2 (see [R2-STORAGE.md](R2-STORAGE.md)) the
`uploads` volume holds only the pictures not yet moved; the rest are in the
bucket, and the database backup holds the rows that name them. To move the
pictures on the volume into R2:
`docker compose --env-file .env.docker exec api node dist/scripts/migrate-images-to-r2.js`
(a dry run; add `--apply` when its report looks right).

Copy both off the server. A backup that lives only on the machine it protects is
not a backup. `deploy/backup-database.sh` does the same for the non-Docker
install and is worth reading for the retention logic.

Restoring the database:

```bash
gunzip -c backup-2026-09-11.sql.gz | \
  docker compose --env-file .env.docker exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"
```

## How it is put together

```
              :80 / :443
                  │
            ┌─────▼─────┐
            │    web    │  nginx: the SPA from disk, and a reverse proxy
            └─────┬─────┘
         /api/    │    /uploads/
            ┌─────▼─────┐
            │    api    │  Express, one instance, no published port
            └─────┬─────┘
            ┌─────▼─────┐
            │    db     │  PostgreSQL, no published port
            └───────────┘
```

Three decisions worth knowing about, because they are the ones that look
arbitrary until something breaks:

**One origin.** `web` serves the app *and* proxies `/api` and `/uploads`. The
session cookie is HTTP-only and `SameSite=Lax`, which only works if the app and
the API share an origin. Splitting them onto two hostnames would mean the
browser stops sending the cookie and every request comes back unauthenticated.

**Migrations are their own container.** `migrate` runs once and exits; `api`
declares `service_completed_successfully` on it. Running migrations from the
API's own entrypoint would mean every restart races every other restart.

**One API instance.** The rate limiters keep their counters in process memory,
and invoice numbering relies on a row lock held for the length of one
transaction. Both are correct for a single process. Adding a second would need a
shared store for the first, so the compose file does not scale this service and
you should not either.

Neither the database nor the API publishes a port to the host. The only way in
is through `web`, which is what keeps the rate limiter seeing real client
addresses via `X-Forwarded-For`.

## Troubleshooting

**`web` restarts in a loop.** Almost always `APP_DOMAIN` is unset or does not
match the certificate. `docker compose logs web` says which of the two.

**The site shows 502.** The API is not answering. `docker compose logs api` —
the most common cause is that it refused to start on unsafe configuration, which
it reports in full: `COOKIE_SECURE` must be `true` and `APP_ORIGIN` must be
`https://`. Both are set correctly by the compose file, so if you see this,
something in `.env.docker` overrode them.

**Certificate issuance fails.** The challenge is fetched over plain HTTP on port
80. Check the A record actually resolves to this server (`dig +short your-domain`),
that port 80 is open in both the hPanel firewall and `ufw`, and that `web` is
running. Let's Encrypt rate-limits failed attempts, so fix the cause before
retrying rather than running the command repeatedly.

**`migrate` exits non-zero.** `docker compose logs migrate`. The API will not
start until this succeeds, by design. A failure here is a schema problem, not a
container problem, and the logs name the migration.

**Sign-in appears to work but every page is empty.** The browser is dropping the
session cookie, which means the page was loaded over HTTP. Confirm the address
bar shows `https://`, and that `APP_ORIGIN` matches it exactly — a mismatch
between `https://shop.example.com` and `https://www.shop.example.com` is enough.

### Building on a small VPS

The Vite build and `tsc` are memory-hungry; on a 1 GB plan the build can be
killed by the kernel's OOM killer, which surfaces as a build step that simply
stops. Add swap once:

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

Alternatively build the images on a machine with more memory, push them to a
registry, and have the VPS pull rather than build.
