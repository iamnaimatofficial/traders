# Deployment

A runbook for putting Naimat Traders on a server and keeping it there. It
assumes one Linux host (Ubuntu 22.04 or 24.04) running PostgreSQL, the API under
PM2, and Nginx in front serving the web app and proxying `/api`. Everything in
`deploy/` is written for that shape.

> Prefer containers? [`DOCKER.md`](./DOCKER.md) does the same job with
> `docker compose`, including an automatically renewed TLS certificate, and is
> the shorter route on a fresh VPS. The two are alternatives — running both
> against one host means two things competing for ports 80 and 443.

```
Browser ──HTTPS──▶ Nginx ──┬── static files ──▶ client/dist
                           └── /api, /uploads ──▶ Express (PM2, port 4010) ──▶ PostgreSQL
```

## 1. Prepare the host

```bash
# Packages
sudo apt update && sudo apt install -y nginx postgresql postgresql-contrib git ufw

# Node 22 (NodeSource) and PM2
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm install -g pm2

# Firewall: SSH and web only. PostgreSQL stays on localhost.
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
```

Create a service user that owns the code and runs the API. Do not run it as
root, and do not run it as the `postgres` user.

```bash
sudo adduser --system --group --home /var/www/naimat-traders naimat
```

## 2. Database

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE naimat WITH LOGIN PASSWORD 'choose-a-long-random-password';
CREATE DATABASE naimat_traders OWNER naimat;
SQL
```

The application creates every table through Prisma migrations; nothing else
is needed in the database. There is no `TEST_DATABASE_URL` in production.

## 3. Code and configuration

```bash
sudo -u naimat git clone https://github.com/naimatmunna/traders.git /var/www/naimat-traders
cd /var/www/naimat-traders
sudo -u naimat cp .env.example .env
sudo -u naimat chmod 600 .env
sudo -u naimat nano .env
```

Production values that differ from the template:

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | `4010` (must match `deploy/nginx/naimat-traders.conf`) |
| `DATABASE_URL` | `postgresql://naimat:<password>@localhost:5432/naimat_traders?schema=public` |
| `TEST_DATABASE_URL` | remove the line |
| `JWT_SECRET` | 48+ random bytes: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `APP_ORIGIN` | the public HTTPS origin, e.g. `https://shop.example.com` |
| `COOKIE_SECURE` | `true` |
| `UPLOAD_DIR` | `./uploads` (inside `server/`; back it up, see §7) |
| `STORAGE_DRIVER` | `local` (the default). To keep pictures in Cloudflare R2 instead, see [R2-STORAGE.md](R2-STORAGE.md) |
| `LOG_LEVEL` | `info` |

The API refuses to start in production if `COOKIE_SECURE` is not `true`, if
`APP_ORIGIN` is not HTTPS, or if `JWT_SECRET` still contains placeholder text.
That is deliberate: a misconfigured start is a visible failure in PM2, not a
site quietly sending session cookies over HTTP.

## 4. First deploy

```bash
cd /var/www/naimat-traders
sudo -u naimat bash -c '
  (cd server && npm ci && npm run build && npm run db:deploy) &&
  (cd client && npm ci && npm run build) &&
  mkdir -p logs &&
  pm2 start deploy/ecosystem.config.cjs && pm2 save
'
# Start PM2 at boot, as the service user
sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u naimat --hp /var/www/naimat-traders
```

Check the API before touching Nginx:

```bash
SMOKE_ORIGIN=http://127.0.0.1:4010 SMOKE_API_ONLY=1 node server/scripts/smoke.mjs
```

## 5. Nginx and TLS

```bash
sudo cp deploy/nginx/naimat-traders.conf /etc/nginx/sites-available/naimat-traders
sudo nano /etc/nginx/sites-available/naimat-traders   # server_name and root
sudo ln -s /etc/nginx/sites-available/naimat-traders /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

# Certificates, renewed automatically by certbot's timer
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d shop.example.com
```

After HTTPS is confirmed working, uncomment the `Strict-Transport-Security`
line in the site config and reload Nginx.

Open the site. It offers first-run setup: create the administrator and the
business record there.

If you would rather install the starting data from the command line — the
system roles, the business record, customer types, units and expense categories,
and optionally the administrator — run:

```bash
sudo -u naimat npm run db:seed:prod --prefix /var/www/naimat-traders/server
```

It is idempotent and safe to re-run, including after an upgrade, and it writes
no customers, products, sales or stock. It will not create an administrator with
the development password: either set `SEED_ADMIN_PASSWORD` (and optionally
`SEED_ADMIN_EMAIL`, `SEED_ADMIN_NAME`, `SEED_BUSINESS_NAME`) for that one
command, or leave it unset and use the first-run setup screen, which is the
better option because the password is then never written to a file or a shell
history.

Do **not** run `db:seed:dev` in production — it fabricates customers, sales and
stock, and refuses to run there by design. `db:seed:products` is safe but
optional: it adds a sample catalogue at zero stock, which most shops will not
want on a live system.

Then run the full smoke check against the public origin:

```bash
SMOKE_ORIGIN=https://shop.example.com node server/scripts/smoke.mjs
```

## 6. Updating

```bash
cd /var/www/naimat-traders
sudo -u naimat SMOKE_ORIGIN=https://shop.example.com ./deploy/deploy.sh
```

`deploy.sh` backs the database up, pulls `master`, rebuilds and migrates the
API, reloads it under PM2, rebuilds the web app, and runs the smoke check. It
stops at the first failure, so a broken build never reaches the reload step.

Migrations are forward-only. **Rollback is restoring the backup taken at the
start of the deploy** and checking out the previous commit:

```bash
pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" backups/naimat-<stamp>.dump
git checkout <previous-commit> && ./deploy/deploy.sh   # without the pull, or re-run manually
```

## 7. Backups

`deploy/backup-database.sh` writes a compressed `pg_dump` to `backups/` and
keeps fourteen days. Schedule it nightly as the service user, and copy the
uploads directory with it — logos and product images live on disk, not in the
database (once pictures are moved to R2 they are in the bucket, not on disk, and the
rows that name them are in the database backup; see [R2-STORAGE.md](R2-STORAGE.md)):

```cron
0 2 * * * /var/www/naimat-traders/deploy/backup-database.sh >> /var/log/naimat-backup.log 2>&1
15 2 * * * rsync -a /var/www/naimat-traders/server/uploads/ /srv/backups/naimat-uploads/
```

Copy `backups/` off the host (rclone, scp, an object store) — a backup on the
same disk as the database is not a backup. Test a restore into a scratch
database at least once.

## 8. Monitoring and logs

| What | Where |
| --- | --- |
| Liveness (process up) | `GET /api/health/live` → 200 |
| Readiness (database reachable) | `GET /api/health` → 200, `503` when degraded |
| API logs | `pm2 logs naimat-api`, files under `logs/` |
| Nginx | `/var/log/nginx/access.log`, `error.log` |

Point an uptime monitor at `/api/health`. It is unauthenticated, exempt from
the rate limiter, and reveals nothing beyond status and uptime.

Install log rotation once so `logs/` cannot fill the disk:

```bash
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 20M
pm2 set pm2-logrotate:retain 14
```

## 9. What the hardening covers

- **Sessions**: HTTP-only, `SameSite=Lax`, `Secure` cookies; a revocation
  counter invalidates every session on password or role change.
- **Rate limits**: failed sign-ins per IP (`AUTH_RATE_LIMIT_MAX`, default 10 per
  15 minutes) and a ceiling on all API traffic per IP (`API_RATE_LIMIT_MAX`,
  default 600 per 15 minutes). Health probes are exempt.
- **Headers**: helmet on the API; CSP, frame denial, nosniff and referrer
  policy on the SPA from Nginx. The CSP allows `blob:` frames and images only
  because the invoice print preview shows a PDF from an object URL.
- **Bodies and uploads**: JSON capped at 1 MB, uploads at 3 MB (5 MB at Nginx),
  images validated by type, stored under server-generated names, served
  read-only with directory listings and dotfiles denied.
- **Sockets**: keep-alive longer than Nginx's, header and request timeouts, a
  10-second graceful drain on SIGTERM.
- **Errors**: one handler maps everything to a stable code and user-facing
  message; stack traces and database messages never reach the client.
- **Dependencies**: `npm run audit` fails on any high-severity advisory in
  production dependencies; CI runs it on every push.

## 10. Windows hosts

The API runs unchanged on Windows Server. Use `pm2-windows-service` or NSSM to
run `node server\dist\server.js` as a service, and IIS with URL Rewrite (or
Nginx for Windows) in the role Nginx plays above. `deploy.sh` and the backup
script are Bash; on Windows run the equivalent steps by hand or under Git Bash.
