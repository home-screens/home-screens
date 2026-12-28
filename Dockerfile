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
# rebuilt with fixes (.github/dependabot.yml). Keep the three lines the same.

FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS build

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
# which the server reads at runtime, plus the two font files the saved-notes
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
    && cp src/app/fonts/caveat-variable.woff2 src/app/fonts/caveat-variable-latin-ext.woff2 .next/standalone/src/app/fonts/ \
    && npx esbuild scripts/check-config.ts --bundle --platform=node --format=cjs \
        --outfile=.next/standalone/scripts/check-config.cjs --log-level=warning \
    && npx esbuild scripts/restore-snapshot.ts --bundle --platform=node --format=cjs \
        --outfile=.next/standalone/scripts/restore-snapshot.cjs --log-level=warning \
    && mkdir -p .next/standalone/data \
    && test -f .next/standalone/server.js

# The remote access helper, so that a hub in a container never has to fetch a
# program into its data folder, which many home servers will not run things
# from. It is Cloudflare's cloudflared at the release and checksums pinned in
# src/lib/remote-helper-release.ts (a test holds the two lists together), with
# its licence beside it. Nothing starts it until a family turns remote access on.
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS helper

ARG TARGETARCH
ARG CLOUDFLARED_VERSION=2026.12.2
ARG CLOUDFLARED_SHA256_AMD64=758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2
ARG CLOUDFLARED_SHA256_ARM64=4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947
ARG CLOUDFLARED_LICENSE_SHA256=58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd
# The other helper, frpc, for a hub the service sends to its own relays.
# These are the checksums of the program itself, not of the archive it comes in.
ARG FRP_VERSION=0.72.1
ARG FRPC_SHA256_AMD64=ff9b49e525437cd048a449eeb05cceef0e0242048772ce264d96aa71c7049542
ARG FRPC_SHA256_ARM64=2c191a30884ff935a076814e2948b5684d33cdcf0f5d8f5d826b6468c24adb35
ARG FRP_LICENSE_SHA256=c6596eb7be8581c18be736c846fb9173b69eccf6ef94c5135893ec56bd92ba08

RUN apt-get update \
    && apt-get install --yes --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

RUN case "${TARGETARCH}" in \
        amd64) sum="${CLOUDFLARED_SHA256_AMD64}" ;; \
        arm64) sum="${CLOUDFLARED_SHA256_ARM64}" ;; \
        *) echo "no remote access helper is pinned for ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
    && mkdir -p /helper \
    && curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
        --output /helper/cloudflared \
        "https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-linux-${TARGETARCH}" \
    && curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
        --output /helper/LICENSE \
        "https://raw.githubusercontent.com/cloudflare/cloudflared/${CLOUDFLARED_VERSION}/LICENSE" \
    && echo "${sum}  /helper/cloudflared" | sha256sum --check --strict - \
    && echo "${CLOUDFLARED_LICENSE_SHA256}  /helper/LICENSE" | sha256sum --check --strict - \
    && chmod 0755 /helper/cloudflared \
    && chmod 0644 /helper/LICENSE

RUN case "${TARGETARCH}" in \
        amd64) sum="${FRPC_SHA256_AMD64}" ;; \
        arm64) sum="${FRPC_SHA256_ARM64}" ;; \
        *) echo "no relay helper is pinned for ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
    && mkdir -p /relay-helper \
    && curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
        --output /tmp/frp.tar.gz \
        "https://github.com/fatedier/frp/releases/download/v${FRP_VERSION}/frp_${FRP_VERSION}_linux_${TARGETARCH}.tar.gz" \
    && tar --extract --gzip --file /tmp/frp.tar.gz --directory /relay-helper --strip-components 1 --no-same-owner \
        "frp_${FRP_VERSION}_linux_${TARGETARCH}/frpc" "frp_${FRP_VERSION}_linux_${TARGETARCH}/LICENSE" \
    && rm /tmp/frp.tar.gz \
    && echo "${sum}  /relay-helper/frpc" | sha256sum --check --strict - \
    && echo "${FRP_LICENSE_SHA256}  /relay-helper/LICENSE" | sha256sum --check --strict - \
    && chmod 0755 /relay-helper/frpc \
    && chmod 0644 /relay-helper/LICENSE

FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS runtime

ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    UV_THREADPOOL_SIZE=8 \
    NEXT_TELEMETRY_DISABLED=1 \
    HS_DISABLE_AUTO_UPDATE=1 \
    HS_NO_HUB_SCREEN=1 \
    HS_INSTALL_TYPE=docker \
    HS_REMOTE_HELPER_PATH=/usr/local/bin/cloudflared \
    HS_RELAY_HELPER_PATH=/usr/local/bin/frpc

RUN apt-get update \
    && apt-get install --yes --no-install-recommends ca-certificates tini \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=build --chown=node:node /src/.next/standalone ./
# Owned by root and not writable by the hub, which only ever runs it.
COPY --from=helper /helper/cloudflared /usr/local/bin/cloudflared
COPY --from=helper /helper/LICENSE /usr/share/licenses/cloudflared/LICENSE
COPY --from=helper /relay-helper/frpc /usr/local/bin/frpc
COPY --from=helper /relay-helper/LICENSE /usr/share/licenses/frp/LICENSE

RUN mkdir -p data public/backgrounds \
    && chown -R node:node data public/backgrounds

USER node

VOLUME ["/app/data", "/app/public/backgrounds"]

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
