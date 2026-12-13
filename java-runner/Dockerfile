FROM eclipse-temurin:21-jdk-alpine

# Install Node.js (built-in http runner server) and create non-root user
RUN apk add --no-cache nodejs \
  && addgroup -S runner \
  && adduser -S -u 10001 -G runner runner

WORKDIR /app
COPY package.json server.js ./

ENV NODE_ENV=production \
    PORT=8080

EXPOSE 8080

USER runner

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
