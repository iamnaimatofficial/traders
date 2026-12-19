# syntax=docker/dockerfile:1

# The Naimat Traders web app, and the front door for the whole system.
#
# This image is both the static host for the SPA and the reverse proxy in front
# of the API. That is not two jobs bolted together — it is the one arrangement
# that keeps the session cookie working. The cookie is SameSite=Lax and
# HTTP-only, which requires the app and the API to share an origin, so `/api`
# and `/uploads` are proxied from here rather than being a second origin the
# browser would refuse to send credentials to.

# --- Build the bundle ----------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Baked into the bundle at build time, because that is when Vite inlines it.
# Changing it later means rebuilding this image, not restarting the container.
# The default is correct for the topology above: same origin, path `/api`.
ARG VITE_API_BASE_URL=/api
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL

# The shop's name, short name and tagline, compiled in the same way. Blank means
# the built-in default ("Naimat Traders"); docker-compose.yml passes them from
# APP_NAME, APP_SHORT_NAME and APP_TAGLINE in .env.docker.
ARG VITE_APP_NAME=
ARG VITE_APP_SHORT_NAME=
ARG VITE_APP_TAGLINE=
ENV VITE_APP_NAME=$VITE_APP_NAME \
    VITE_APP_SHORT_NAME=$VITE_APP_SHORT_NAME \
    VITE_APP_TAGLINE=$VITE_APP_TAGLINE
RUN npm run build

# --- Serve ---------------------------------------------------------------------
FROM nginx:1.27-alpine AS runtime

# The stock welcome page, removed so a misconfiguration shows an error rather
# than nginx's "It works" page, which looks like a working deployment.
RUN rm -f /etc/nginx/conf.d/default.conf

COPY --from=build /app/dist /usr/share/nginx/html

# The two site variants stay unrendered; the entrypoint script below picks one
# at start-up and substitutes the domain into it. `app-body.conf` is shared by
# both and needs no substitution, so it goes straight to its final path.
COPY docker/app.http.conf  /etc/nginx/templates-src/app.http.conf
COPY docker/app.https.conf /etc/nginx/templates-src/app.https.conf
COPY docker/app-body.conf  /etc/nginx/app-body.conf
COPY docker/16-render-config.sh /docker-entrypoint.d/16-render-config.sh
COPY docker/17-reload-timer.sh  /docker-entrypoint.d/17-reload-timer.sh
RUN chmod +x /docker-entrypoint.d/16-render-config.sh /docker-entrypoint.d/17-reload-timer.sh

EXPOSE 80 443

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://127.0.0.1/healthz || exit 1
