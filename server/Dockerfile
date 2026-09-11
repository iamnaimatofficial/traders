# syntax=docker/dockerfile:1

# The Naimat Traders API.
#
# Three things this file is arranged around:
#
#   1. The image that serves traffic carries production dependencies only. No
#      TypeScript, no ESLint, no Vitest, no Prisma CLI — none of it is needed to
#      answer a request, and everything shipped is something that has to be kept
#      patched.
#
#   2. Migrations are NOT run by this image. They run from the `migrator` target
#      as a one-shot container that must exit successfully before the API is
#      allowed to start (see docker-compose.yml). Putting them in an entrypoint
#      would mean every restart races every other restart, and a system that
#      moves money should not be applying schema changes from an unknown number
#      of processes at once.
#
#   3. `npm ci` installs devDependencies unless it is told not to, and npm reads
#      NODE_ENV=production as exactly that instruction. NODE_ENV is therefore set
#      only in the stages that must not have build tooling, never globally.

# --- Base ---------------------------------------------------------------------
# Debian slim rather than Alpine: Prisma's schema engine is a glibc binary, and
# on musl it needs a separate build that has historically been a source of
# "works on my machine" migration failures. The size difference is not worth it.
FROM node:22-bookworm-slim AS base
WORKDIR /app
# openssl is required by Prisma's schema engine; ca-certificates by anything
# that makes an outbound TLS connection.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# --- Dependencies for building -------------------------------------------------
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# --- Dependencies for running --------------------------------------------------
# `--ignore-scripts` because the only install script that matters here is
# @prisma/client's, which regenerates the client — and it cannot, since the
# Prisma CLI is a devDependency and is deliberately absent. The generated client
# is copied in from the build stage instead, so it is the one produced from this
# exact schema by this exact lockfile.
FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts \
 && npm cache clean --force

# --- Build ---------------------------------------------------------------------
FROM deps AS build
COPY . .
# `prisma generate` reads the datasource from prisma.config.ts, which wants a
# URL even though generating a client never opens a connection. A throwaway
# value satisfies it; nothing is contacted and nothing is baked into the output.
RUN DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build?schema=public" \
    npx prisma generate
RUN npx tsc -p tsconfig.build.json

# --- Migrator ------------------------------------------------------------------
# Keeps the full toolchain because it needs the Prisma CLI, the schema and the
# migrations directory. It runs once and exits; it never serves traffic, and it
# is not the image the API runs from.
FROM build AS migrator
ENV NODE_ENV=production
CMD ["npx", "prisma", "migrate", "deploy"]

# --- Runtime -------------------------------------------------------------------
FROM base AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    UPLOAD_DIR=/app/uploads

COPY --from=prod-deps /app/node_modules ./node_modules
# The generated Prisma client. Copied rather than regenerated so the runtime
# image needs no CLI and cannot drift from what the build produced.
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/dist ./dist
COPY package.json ./package.json

# Uploads are a mount point, not image content: logos and product images have to
# outlive the container. Created and owned here so the unprivileged user can
# write to it even on first boot, before any volume is populated.
RUN mkdir -p /app/uploads && chown -R node:node /app

USER node
EXPOSE 4000

# The API's own readiness answer, which checks the database rather than merely
# confirming the process is listening. Node 22 has a global fetch, so this costs
# no extra package in the image.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# No npm wrapper: node is PID 1 so it receives SIGTERM directly, which is what
# triggers the graceful shutdown in src/server.ts. Under `npm start` the signal
# would stop at npm and in-flight requests would be cut off.
CMD ["node", "dist/server.js"]
