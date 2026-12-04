FROM node:22-bookworm-slim AS base
WORKDIR /app

FROM base AS deps
ENV NODE_ENV=development
COPY package.json package-lock.json* ./
COPY scripts ./scripts
RUN if [ -f package-lock.json ]; then npm ci --include=dev; else npm install --include=dev; fi

FROM deps AS builder
COPY tsconfig.json ./
COPY shared ./shared
COPY ui ./ui
COPY multiplexe ./multiplexe
COPY boitier ./boitier

RUN npm run build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./
COPY --from=builder /app/tsconfig.json ./
COPY --from=builder /app/shared ./shared
COPY --from=builder /app/ui ./ui
COPY --from=builder /app/multiplexe ./multiplexe
COPY --from=builder /app/boitier ./boitier

EXPOSE 3000 3001
