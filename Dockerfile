FROM node:22-slim

WORKDIR /app

# Install native/runtime tools needed by npm dependencies and healthchecks
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    git \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install --legacy-peer-deps --no-audit --no-fund

COPY . .

ENV NODE_ENV=production
ENV PORT=3000
ENV AMH_AUTO_BUMP=0

# Build the production web bundle and fresh Windows Setup EXE served by server.ts
RUN npm run build && ./node_modules/.bin/tsx scripts/build-windows-exe.ts

# Ensure persistent WhatsApp & Sync Relay state directories exist
RUN mkdir -p /app/.amh-wa-sessions /app/.amh-sync-relay

EXPOSE 3000

CMD ["./node_modules/.bin/tsx", "server.ts"]
