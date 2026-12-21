# ---- FishTank production image ----
# Multi-stage: install production deps in one stage, copy only what runs into the final one.
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:22-alpine
LABEL org.opencontainers.image.title="FishTank" \
      org.opencontainers.image.description="Draw a fish and watch it swim in a shared live aquarium"
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/app/data
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY public ./public
COPY scripts ./scripts
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
VOLUME /app/data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
# Run node directly (not via npm) so SIGTERM reaches the app for a graceful shutdown.
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
