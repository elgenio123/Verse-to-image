FROM node:22.22.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY scripts/fetch-scripture.mjs ./scripts/fetch-scripture.mjs
COPY assets ./assets
RUN npm run scripture:fetch
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev
FROM node:22.22.0-bookworm-slim
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=160 XDG_CACHE_HOME=/tmp/font-cache
ENV FONTCONFIG_FILE=/app/assets/fonts/fonts.conf
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY --from=build /app/assets ./assets
COPY migrations ./migrations
COPY package.json ./
RUN mkdir /images && chown node:node /images
USER node
EXPOSE 3000
CMD ["node","build/server.js"]
