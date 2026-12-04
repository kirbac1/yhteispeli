# syntax=docker/dockerfile:1
# The Next.js web app as a standalone server. Build from the repo root:
#   docker build -f apps/web/Dockerfile -t yhteispeli-web .
# Needs output: 'standalone' in next.config.ts. Nothing about the environment is baked in:
# API_URL (where /api/* is forwarded) is read when a request comes in, so the same image
# runs locally, in CI and in Azure.

FROM node:26-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @yhteispeli/web --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/contracts ./packages/contracts
COPY apps/web ./apps/web
# The landing page shows these diagrams and /system the benchmark; the build copies them into public/docs/.
COPY docs/architecture.svg docs/workflow.svg docs/integrations.svg docs/observability.svg docs/benchmark.json ./docs/
RUN npm run build --workspace @yhteispeli/web \
 && test -f apps/web/.next/standalone/apps/web/server.js \
 || { echo "No standalone server: set output: 'standalone' in apps/web/next.config.ts" >&2; exit 1; }
# The standalone server serves public/ if it is there; create it so the COPY below always works.
RUN mkdir -p apps/web/public

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
# The traced server and the node_modules it needs, laid out from the monorepo root.
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
