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
COPY apps/runner apps/runner
RUN pnpm --filter @localforge/shared build && pnpm --filter @localforge/runner build
RUN pnpm --filter @localforge/runner --prod deploy /out

FROM node:26.15.1-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends git tar && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /out ./
EXPOSE 4100
CMD ["node", "dist/index.js"]
