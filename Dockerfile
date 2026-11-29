# Cription Router web UI. The Go build embeds its output (internal/webui).
FROM node:26-bookworm-slim AS webui

RUN npm install -g pnpm@12.23.0

WORKDIR /app/web

COPY web/package.json web/pnpm-lock.yaml ./

RUN pnpm install --frozen-lockfile

COPY web/ ./

# The frontend and Go API share the account appearance preset catalog.
COPY internal/accountappearance/presets.json /app/internal/accountappearance/presets.json

RUN pnpm test && pnpm build && test -f /app/internal/webui/assets/dist/index.html

FROM golang:1.26-bookworm AS builder

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends build-essential git && rm -rf /var/lib/apt/lists/*

COPY go.mod go.sum ./

RUN go mod download

COPY . .

COPY --from=webui /app/internal/webui/assets/dist ./internal/webui/assets/dist

ARG VERSION=dev
ARG COMMIT=none
ARG BUILD_DATE=unknown

RUN CGO_ENABLED=1 GOOS=linux go build -buildvcs=false -ldflags="-s -w -X 'main.Version=${VERSION}' -X 'main.Commit=${COMMIT}' -X 'main.BuildDate=${BUILD_DATE}'" -o ./cription-router ./cmd/server/

FROM debian:bookworm

RUN apt-get update && apt-get install -y --no-install-recommends tzdata ca-certificates && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/cription-router /usr/local/bin/cription-router

# Config, connected accounts, usage history and logs all live in /data (mount it as a volume).
# On first start the router writes /data/config.yaml, listening on every interface so the
# published port works. Set MANAGEMENT_PASSWORD: first-time setup in the browser only works
# from localhost, which a published container port isn't.
ENV CRIPTION_ROUTER_HOME=/data \
    CRIPTION_ROUTER_LISTEN_ALL=1

VOLUME /data

WORKDIR /data

EXPOSE 8317

CMD ["cription-router"]
