# syntax=docker/dockerfile:1.7

# The Home Screens hub as a Docker image, for a home server or NAS. Published
# per release by .github/workflows/publish-container.yml.
# The server, editor, /remote and browser displays work, and so does
# restarting Home Screens (the process exits and the container's restart
# setting brings it back). What belongs to the computer does not: in-app
# updates, rebooting, WiFi and hostname, screen power and rotation, Pi
# hardware readings (src/lib/host-capabilities.ts). Update by pulling the
# image. See "Running in Docker" in README.md and homescreens.dev/docs/docker.

# The base image is named by its digest so every build starts from the same
# files on both platforms. Dependabot moves the digest when the image is
# rebuilt with fixes (.github/dependabot.yml). Keep the two lines the same.

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS build

ENV NEXT_TELEMETRY_DISABLED=1
# next.config.mjs emits the standalone runtime only when asked, so that a
# build on a Pi or a laptop never copies the live data/ into .next/standalone.
ENV HS_STANDALONE=1

RUN apt-get update \
    && apt-get install --yes --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /src

COPY package.json package-lock.json ./
COPY scripts/copy-font-awesome.mjs ./scripts/copy-font-awesome.mjs

RUN npm install --global "npm@$(node -p 'require("./package.json").engines.npm' | tr -d '>=^~ ')" \
    && npm ci --no-audit --no-fund

COPY . ./

RUN npm run build

# Assemble the Next.js standalone runtime the same way the release tarball is
# assembled (.github/workflows/build-tarball.yml). The standalone output sweeps
# in trees the server never reads, so drop them and keep only src/translations,
# which the server reads at runtime, plus the one font the saved-notes
# download embeds in its page (src/lib/saved-notes-export.ts). The two bundled CLIs back
# `npm run config:check` and the offline snapshot restore.
RUN rm -rf .next/standalone/public .next/standalone/scripts \
    && cp -r public .next/standalone/public \
    && cp -r .next/static .next/standalone/.next/static \
    && cp -r scripts .next/standalone/scripts \
    && rm -rf .next/standalone/scripts/dev .next/standalone/scripts/generate \
    && cp .node-version .next/standalone/.node-version \
    && rm -rf .next/standalone/website .next/standalone/docs .next/standalone/e2e \
        .next/standalone/RELEASE_NOTES .next/standalone/infrastructure \
        .next/standalone/image-creation .next/standalone/mockups \
    && find .next/standalone/src -mindepth 1 -maxdepth 1 ! -name translations -exec rm -rf {} + \
    && test -f .next/standalone/src/translations/en-US/core.json \
    && mkdir -p .next/standalone/src/app/fonts \
    && cp src/app/fonts/caveat-variable.woff2 .next/standalone/src/app/fonts/ \
    && npx esbuild scripts/check-config.ts --bundle --platform=node --format=cjs \
        --outfile=.next/standalone/scripts/check-config.cjs --log-level=warning \
    && npx esbuild scripts/restore-snapshot.ts --bundle --platform=node --format=cjs \
        --outfile=.next/standalone/scripts/restore-snapshot.cjs --log-level=warning \
    && mkdir -p .next/standalone/data \
    && test -f .next/standalone/server.js

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS runtime

ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    UV_THREADPOOL_SIZE=8 \
    NEXT_TELEMETRY_DISABLED=1 \
    HS_DISABLE_AUTO_UPDATE=1 \
    HS_NO_HUB_SCREEN=1 \
    HS_INSTALL_TYPE=docker

RUN apt-get update \
    && apt-get install --yes --no-install-recommends ca-certificates tini \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=build --chown=node:node /src/.next/standalone ./

RUN mkdir -p data public/backgrounds \
    && chown -R node:node data public/backgrounds

USER node

VOLUME ["/app/data", "/app/public/backgrounds"]

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
