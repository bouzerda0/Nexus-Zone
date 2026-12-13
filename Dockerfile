# Backend-only production image for Fly.io (nexus-zone.fly.dev):
# Express/Hono HTTP + GraphQL WS + built-in Playwright sync worker.
FROM mcr.microsoft.com/playwright:v1.49.0-jammy

WORKDIR /app

# Ensure OpenJDK (javac/java) is present for direct/sandboxed Java execution
RUN apt-get update \
  && apt-get install -y --no-install-recommends openjdk-17-jdk-headless \
  && rm -rf /var/lib/apt/lists/*

# Install Node dependencies (supports repos with or without package-lock.json)
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi \
  && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --no-save playwright@1.49.0

# Copy source and build ONLY the standalone backend bundle (dist/boot.js)
COPY . .
RUN npm run build:backend

ENV NODE_ENV=production \
    PORT=8080 \
    BACKEND_ONLY=true \
    SANDBOX_MODE=auto \
    ENABLE_MAP_MOCK=false \
    ENABLE_BUILTIN_SYNC=true \
    ZONE01_SYNC_MODE=playwright \
    ZONE01_PLAYWRIGHT_HEADLESS=true

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/boot.js"]
