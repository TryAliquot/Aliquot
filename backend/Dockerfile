# Aliquot backend. Build from the backend/ folder: docker build --build-arg APP_COMMIT_SHA=$(git rev-parse HEAD) .
# Base image pinned by digest (oven/bun:1.4.5-slim).
FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643
WORKDIR /app
ARG APP_COMMIT_SHA=unknown
ENV NODE_ENV=production APP_COMMIT_SHA=${APP_COMMIT_SHA} PORT=3001
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src
USER bun
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD ["bun", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT??3001)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["bun", "src/index.ts"]
