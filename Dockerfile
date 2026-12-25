# Two images from one file: `api` (Node) and `web` (Caddy with the built site).
FROM node:22-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/

FROM manifests AS client-build
RUN npm ci
COPY shared shared
COPY client client
RUN npm run build --workspace client

FROM manifests AS api
# tsx, which runs the TypeScript sources, is a development dependency.
RUN npm ci --workspace server --workspace shared && npm cache clean --force
COPY shared shared
COPY server server
COPY db db
ENV NODE_ENV=production
USER node
EXPOSE 4000
CMD ["node", "--import", "tsx", "server/src/server.ts"]

FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=client-build /app/client/dist /srv
