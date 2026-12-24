# Stage 1: Build dependencies and workspaces
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* tsconfig.base.json ./
COPY apps/server/package.json ./apps/server/package.json
COPY apps/web/package.json ./apps/web/package.json

RUN npm ci --include=dev || npm install --include=dev

COPY apps/ ./apps/
COPY db/ ./db/
COPY scripts/ ./scripts/

ARG VITE_API_URL=""
ARG VITE_CARTO_API_KEY=""
ENV VITE_API_URL=$VITE_API_URL
ENV VITE_CARTO_API_KEY=$VITE_CARTO_API_KEY

RUN npm run build

# Stage 2: Minimal production runtime
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

COPY package.json package-lock.json* ./
COPY apps/server/package.json ./apps/server/package.json
COPY apps/web/package.json ./apps/web/package.json

RUN (npm ci --omit=dev --workspace=@tomato/server || npm install --omit=dev --workspace=@tomato/server) && npm cache clean --force

COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist
COPY --from=builder /app/db ./db

RUN chown -R node:node /app
USER node

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/server/dist/main.js"]
