# syntax=docker/dockerfile:1

# The build only produces static files, which are identical on every CPU, so it runs
# natively on the build machine. Only the tiny runtime stage is per-platform, which
# keeps multi-arch CI builds from crawling through arm64 emulation.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# The server has zero dependencies, so the runtime image is just Node + the built app and the one
# Folio module the server checks manifests with. Manifests, values and revisions live in one SQLite
# file on the /data volume (node:sqlite), the nightly snapshots beside it.
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 INTERNAL_PORT=8081 TZ=Europe/Berlin DASHBOARD_DATA=/data
COPY --from=build /app/dist ./dist
COPY server ./server
COPY vendor/ewo/elements/config-core.js ./vendor/ewo/elements/config-core.js
COPY package.json ./
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
# The page's port (behind Access) and the apps' port (the `ewolution` network only, never published).
EXPOSE 8080 8081
# Every ~14 minutes at Dashboard's own slot, so no two containers line up (plans/nas-load.md).
# Shell form so $PORT expands: the NAS stack runs on a different port than the default.
HEALTHCHECK --interval=838s --timeout=10s --start-period=60s --retries=3 CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" || exit 1
CMD ["node", "server/server.mjs"]
