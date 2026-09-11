#!/bin/sh
# Picks the HTTP or HTTPS site config, depending on whether a certificate is
# actually on disk, and substitutes the domain into it.
#
# This exists so the first `docker compose up` works on a host that has never
# had a certificate. nginx refuses to start when `ssl_certificate` points at a
# file that is not there, which would otherwise mean the container crash-loops
# until somebody issues one — and the ACME challenge that issues it is served by
# this very container. Starting in HTTP-only mode breaks that circle.
#
# Numbered 16 so it runs after the stock image's own entrypoint scripts (10, 15)
# and before nginx starts. Certificates are only looked at when the container
# starts, so a newly issued one needs `docker compose restart web` to take
# effect. A *renewed* one does not: the paths do not change, and `nginx -s
# reload` picks up the new file.
set -eu

if [ -z "${APP_DOMAIN:-}" ]; then
  echo "16-render-config.sh: APP_DOMAIN is not set — it is the domain this site answers on." >&2
  echo "16-render-config.sh: set it in .env beside docker-compose.yml and recreate this container." >&2
  exit 1
fi

certificate="/etc/letsencrypt/live/${APP_DOMAIN}/fullchain.pem"
private_key="/etc/letsencrypt/live/${APP_DOMAIN}/privkey.pem"

if [ -s "$certificate" ] && [ -s "$private_key" ]; then
  source_config=/etc/nginx/templates-src/app.https.conf
  echo "16-render-config.sh: certificate found for ${APP_DOMAIN} — serving HTTPS."
else
  source_config=/etc/nginx/templates-src/app.http.conf
  echo "16-render-config.sh: no certificate for ${APP_DOMAIN} yet — serving HTTP only."
  echo "16-render-config.sh: nobody can sign in until one exists, because the session cookie is Secure."
  echo "16-render-config.sh: see docs/DOCKER.md for the one command that issues it."
fi

sed "s|__APP_DOMAIN__|${APP_DOMAIN}|g" "$source_config" > /etc/nginx/conf.d/default.conf
