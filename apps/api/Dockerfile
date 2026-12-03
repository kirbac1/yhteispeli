# syntax=docker/dockerfile:1
# The API, its migrations and the demo seed, in one image. Build from the repo root:
#   docker build -f apps/api/Dockerfile -t yhteispeli-api .
# There is no build step: tsx compiles TypeScript (ours and packages/contracts) as it loads.
#   default command   the HTTP server on $PORT
#   src/migrate.ts    applies migrations/*.sql (the Container Apps migration job)
#   src/seed.ts       replaces all data with made-up demo data (the demo seed job)

FROM node:26-alpine AS deps
WORKDIR /app
# Every workspace's package.json, so npm ci sees the same workspaces as the lockfile;
# --workspace then installs only what the API needs, and --omit=dev leaves out tests and types.
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --workspace @yhteispeli/api --no-audit --no-fund

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000
# The installed tree (root node_modules plus any per-workspace node_modules), then the code.
COPY --from=deps /app ./
COPY tsconfig.base.json ./
COPY packages/contracts ./packages/contracts
COPY apps/api ./apps/api
WORKDIR /app/apps/api
# Read-only code, run as the image's unprivileged "node" user (uid 1000).
USER node
EXPOSE 4000
# node --import tsx instead of the tsx CLI: one process, so SIGTERM from the platform
# reaches the server's own shutdown handler directly.
CMD ["node", "--import", "tsx", "src/server.ts"]
