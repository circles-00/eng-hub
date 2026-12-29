# Multi-stage build for the eng-system hub (SY-4).
# Persistent data lives in /srv/eng-system/data; the encryption key lives outside it in /srv/eng-system/secrets.

FROM tailscale/tailscale:stable AS tailscale-cli

FROM oven/bun:1.3.14-slim AS builder
WORKDIR /app

COPY package.json bun.lock tsconfig.json tsconfig.base.json ./
COPY apps/hub/package.json apps/hub/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/agent-runtime/package.json packages/agent-runtime/package.json
COPY packages/calendar/package.json packages/calendar/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/diff/package.json packages/diff/package.json
COPY packages/forge/package.json packages/forge/package.json
COPY packages/jira/package.json packages/jira/package.json
COPY packages/machines/package.json packages/machines/package.json
COPY packages/review-tools/package.json packages/review-tools/package.json
COPY packages/testing/package.json packages/testing/package.json
COPY packages/ui/package.json packages/ui/package.json

RUN bun install --frozen-lockfile

COPY apps apps
COPY packages packages

RUN bun run build

FROM oven/bun:1.3.14-slim AS runtime
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git openssh-client \
  && rm -rf /var/lib/apt/lists/*

# Tailscale CLI for discovering devices via the mounted host tailscaled.sock (MA-1).
COPY --from=tailscale-cli /usr/local/bin/tailscale /usr/local/bin/tailscale

COPY --from=builder /app/package.json /app/bun.lock ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps ./apps
COPY --from=builder /app/packages ./packages

RUN mkdir -p /srv/eng-system/data /srv/eng-system/secrets \
  && chmod 700 /srv/eng-system/data /srv/eng-system/secrets

ENV NODE_ENV=production
ENV HUB_IN_CONTAINER=yes
ENV HUB_HOST=127.0.0.1
ENV HUB_PORT=4400
ENV HUB_DATA_DIR=/srv/eng-system/data
ENV HUB_KEY_FILE=/srv/eng-system/secrets/hub.key

EXPOSE 4400

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "const h = process.env.HUB_HOST || '127.0.0.1'; const host = h.includes(':') ? '[' + h + ']' : h; const port = process.env.HUB_PORT || '4400'; const proto = process.env.HUB_TLS_CERT ? 'https' : 'http'; fetch(proto + '://' + host + ':' + port + '/api/health', { tls: { rejectUnauthorized: false } }).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "apps/hub/src/main.ts"]
