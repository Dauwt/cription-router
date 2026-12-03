# Developing Cription Router

## Requirements

- Go 1.26
- Node 26 and pnpm 12 (the version is pinned in `web/package.json`)

## Build from source

```sh
git clone https://github.com/Dauwt/cription-router.git
cd cription-router
(cd web && pnpm install && pnpm build)   # writes internal/webui/assets/dist, embedded by Go
go build -o cription-router ./cmd/server
./cription-router                        # first run creates the per-user data folder
```

If you skip the web build, `/ui/` shows a placeholder explaining how to build it. The router itself works the same either way.

Without `-config`, the router uses `config.yaml` in the working directory when there is one. Otherwise it uses the per-user data folder (see the README) and creates a working config there on first run. Set `CRIPTION_ROUTER_HOME` to use another data folder, which is handy for keeping a development instance apart from your real one.

## Web UI

```sh
cd web
pnpm dev        # http://localhost:5173/ui/, proxies the API to a router on :8317
CRIPTION_ROUTER_URL=http://127.0.0.1:8319 pnpm dev   # router on another port
pnpm test && pnpm typecheck
```

See [web/README.md](../web/README.md) for the stack and [web/DESIGN.md](../web/DESIGN.md) for the design system and the decisions behind each page.

## Tests

```sh
go test ./...
cd web && pnpm test
```

## Project layout

```text
cmd/server/                 Entry point: the router, `service`, `open` and `version` commands
internal/appdata/           Per-user data folder and first-run config
internal/service/           Background service: systemd (Linux), launchd (macOS), log-on entry (Windows)
internal/api/               HTTP server, proxy and management API (/v8/management/...)
internal/webui/             Embeds the built web UI and serves it at /ui/
sdk/cliproxy/auth/          Account selection: priority, strategies, session stickiness, quota rules
web/                        The web UI (React, TypeScript, Vite)
install.sh, install.ps1     One-line installers
```

## Releases

Pushing a tag `vX.Y.Z` runs `.github/workflows/release.yaml`. It builds the web UI once, then archives for macOS, Windows, Linux and FreeBSD. Asset names carry no version (`cription-router-<os>-<arch>`), so the installers can always use `releases/latest/download/...`. The workflow also writes `checksums.txt` and publishes `ghcr.io/dauwt/cription-router`.

The installers accept `CRIPTION_ROUTER_DOWNLOAD_BASE` to install from another location, which is useful for testing a build before release.

## Quota-aware routing

See [Quota-aware distribution](quota-distribution.md) for the selection contract,
quota fallback behavior, configuration, and extension points.
