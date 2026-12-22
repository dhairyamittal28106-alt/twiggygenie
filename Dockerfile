FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY index.html ./
COPY public public
COPY src src
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DB_PATH=/var/lib/twiggy/twiggy.sqlite
RUN mkdir -p /var/lib/twiggy && chown node:node /var/lib/twiggy
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json server.js ./
COPY src src
COPY data/*.json ./data/
USER node
EXPOSE 3000
CMD ["node", "server.js"]
