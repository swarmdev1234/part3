# ==============================================================================
# SwarmDev Monitoring Service - Multi-Stage Production Dockerfile
# ==============================================================================

FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src/ ./src/

RUN npm run build && npm prune --production

# ------------------------------------------------------------------------------
# Runtime Stage
# ------------------------------------------------------------------------------
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3003
ENV HOST=0.0.0.0

RUN addgroup -g 10001 swarmdev && \
    adduser -u 10001 -G swarmdev -D swarmdev

COPY --chown=swarmdev:swarmdev --from=builder /app/package.json ./
COPY --chown=swarmdev:swarmdev --from=builder /app/node_modules ./node_modules
COPY --chown=swarmdev:swarmdev --from=builder /app/dist ./dist

USER swarmdev

EXPOSE 3003

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:3003/health || exit 1

CMD ["node", "dist/server.js"]
