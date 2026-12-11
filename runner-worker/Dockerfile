FROM node:22-alpine

RUN apk add --no-cache docker-cli

WORKDIR /worker
COPY server.mjs ./server.mjs

ENV NODE_ENV=production \
    RUNNER_WORKER_PORT=8090

EXPOSE 8090

CMD ["node", "server.mjs"]
