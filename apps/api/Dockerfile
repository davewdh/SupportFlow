# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS dependencies
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json

FROM dependencies AS build
RUN --mount=type=cache,target=/root/.npm npm ci
COPY tsconfig.base.json ./
COPY apps/api ./apps/api
COPY apps/web ./apps/web
RUN npm run db:generate && npm run build

FROM dependencies AS release-dependencies
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --workspace @supportflow/api --include-workspace-root=false

FROM base AS release
ENV NODE_ENV=production PORT=10000 WEB_DIST_DIR=/app/apps/web/dist
COPY --from=release-dependencies /app/node_modules ./node_modules
COPY --from=release-dependencies /app/apps/api/ ./apps/api/
COPY package.json ./
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY apps/api/prisma.config.ts ./apps/api/prisma.config.ts
COPY apps/api/prisma ./apps/api/prisma
COPY --from=build /app/apps/web/dist ./apps/web/dist
USER node
EXPOSE 10000
CMD ["node", "apps/api/dist/main.js"]
