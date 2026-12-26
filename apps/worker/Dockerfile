FROM node:26.15.1-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN npm install -g pnpm@12.30.1
WORKDIR /app

FROM base AS build
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/agent/package.json packages/agent/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY apps/runner/package.json apps/runner/
RUN pnpm install --frozen-lockfile
COPY packages/shared packages/shared
COPY packages/db packages/db
COPY packages/agent packages/agent
COPY apps/worker apps/worker
RUN pnpm --filter @localforge/shared build \
 && pnpm --filter @localforge/db build \
 && pnpm --filter @localforge/agent build \
 && pnpm --filter @localforge/worker build

FROM node:26.15.1-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/packages/shared ./packages/shared
COPY --from=build --chown=node:node /app/packages/db ./packages/db
COPY --from=build --chown=node:node /app/packages/agent ./packages/agent
COPY --from=build --chown=node:node /app/apps/worker ./apps/worker
USER node
EXPOSE 4200
CMD ["node", "apps/worker/dist/index.js"]
