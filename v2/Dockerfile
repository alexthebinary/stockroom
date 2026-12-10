# Profit.Doctor: one image, the API serving the built PWA.
FROM node:22-bookworm-slim AS base
# Prisma's migration engine links OpenSSL 3, which the slim image leaves out.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS manifests
COPY package.json package-lock.json ./
COPY packages/domain/package.json packages/domain/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/

FROM manifests AS build-deps
RUN --mount=type=cache,id=profitindex-npm,target=/root/.npm \
    npm ci --workspace=@pi/domain --workspace=@pi/api --workspace=@pi/web --include-workspace-root
COPY tsconfig.base.json ./
COPY packages/domain packages/domain

FROM build-deps AS api
COPY apps/api apps/api
COPY scripts/tsconfig.api-runtime.json scripts/
RUN npm run build:runtime -w @pi/api

FROM build-deps AS web
# The Feedback page's Test guides tab imports help pages at build time.
COPY docs/help docs/help
COPY apps/web apps/web
ARG APP_VERSION=dev
RUN VITE_APP_VERSION=$APP_VERSION npm run build -w @pi/web

FROM manifests AS runtime-deps
# The migration CLI is needed at startup. Promote its locked version only inside
# this stage so npm can omit the other development and browser dependencies.
RUN --mount=type=cache,id=profitindex-npm,target=/root/.npm \
    prisma=$(node -p 'require("./apps/api/package.json").devDependencies.prisma') \
    && npm pkg delete devDependencies.prisma -w @pi/api \
    && npm pkg set "dependencies.prisma=$prisma" -w @pi/api \
    && npm ci --omit=dev --workspace=@pi/api --workspace=@pi/domain

FROM base AS runtime
ENV NODE_ENV=production PORT=4100
COPY --from=runtime-deps /app /app
COPY --from=api /app/apps/api/prisma /app/apps/api/prisma
COPY --from=api /app/apps/api/prisma.config.ts /app/apps/api/prisma.config.ts
COPY --from=api /app/apps/api/dist /app/apps/api/dist
COPY docs/help docs/help
COPY --from=web /app/apps/web/dist /app/apps/web/dist
# /api/health and the PWA report the commit being deployed.
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
EXPOSE 4100
# exec: node becomes PID 1, so the stop signal of a Cloudflare rollout reaches it and the old container exits at once.
CMD ["sh", "-c", "npm run migrate -w @pi/api && exec node apps/api/dist/server.js"]
