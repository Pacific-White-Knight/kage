FROM node:22-bookworm-slim AS web-build
WORKDIR /web
COPY web/package.json ./
RUN npm install
COPY web/ ./
RUN npm run build

# kage-tv (the 10-foot UI at /tv) uses the shared API client from ../shared.
FROM node:22-bookworm-slim AS tv-build
WORKDIR /build
COPY shared/ ./shared/
COPY kage-tv/ ./kage-tv/
WORKDIR /build/kage-tv
RUN npm pkg set "dependencies.@media-ninja/shared=file:../shared" && npm install && npm run build

FROM node:22-bookworm-slim AS server-build
WORKDIR /server
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY server/package.json ./
RUN npm install
COPY server/ ./
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
  && mkdir -p /etc/apt/keyrings \
  && curl -fsSL https://repo.jellyfin.org/jellyfin_team.gpg.key | gpg --dearmor -o /etc/apt/keyrings/jellyfin.gpg \
  && echo "deb [signed-by=/etc/apt/keyrings/jellyfin.gpg arch=$(dpkg --print-architecture)] https://repo.jellyfin.org/debian bookworm main" > /etc/apt/sources.list.d/jellyfin.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends jellyfin-ffmpeg7 \
  && ln -sf /usr/lib/jellyfin-ffmpeg/ffmpeg /usr/local/bin/ffmpeg \
  && ln -sf /usr/lib/jellyfin-ffmpeg/ffprobe /usr/local/bin/ffprobe \
  && apt-get purge -y gnupg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=server-build /server/dist /app/server/dist
COPY --from=server-build /server/node_modules /app/server/node_modules
COPY --from=server-build /server/package.json /app/server/package.json
COPY server/assets /app/server/assets
COPY --from=web-build /web/dist /app/web/dist
COPY --from=tv-build /build/kage-tv/dist /app/kage-tv/dist

ENV NODE_ENV=production
ENV MEDIA_NINJA_DATA=/data
EXPOSE 18470
WORKDIR /app/server
CMD ["node", "dist/main"]
