# Cription Router UI

The management UI for Cription Router. It's a React + TypeScript single-page app built with Vite.
The production build is embedded into the Go binary (`internal/webui`) and served by the router
itself at **`/ui/`** on the same port, so the UI is available whenever the router is running.

The inherited CLIProxyAPI panel is still served at `/management.html`.

## Stack

- React 19, TypeScript, Vite
- React Router for client routes (served under the `/ui` basename)
- TanStack Query for API data, polling and mutations
- Tailwind CSS v4

## Develop

Run the router (default port 8317), then start the dev server:

```sh
pnpm install
pnpm dev                                    # http://localhost:5173/ui/
CRIPTION_ROUTER_URL=http://127.0.0.1:9000 pnpm dev   # router on another port
```

The dev server proxies `/v8` and `/v0` to the router.

## Build

```sh
pnpm build                       # type-checks, then writes ../internal/webui/assets/dist
cd .. && go build ./cmd/server   # embeds the build
```

If you build the server without building the UI first, `/ui/` shows a placeholder explaining how
to build it. The router itself works the same either way.

## First run and sign-in

- With no management password configured, `/ui/` shows a setup screen, but only to clients on
  localhost. `POST /v8/management/setup` stores a bcrypt hash under `management.secret-key` in
  `config.yaml` and enables the management API straight away.
- After setup, the UI asks for the password and sends it as `Authorization: Bearer …` to
  `/v8/management/*`. The key is kept in `sessionStorage`.

## Layout

```
src/
  lib/api.ts          fetch wrapper, endpoint paths and response types
  lib/session.tsx     setup → sign-in → app gate
  components/         layout and shared UI primitives
  pages/              one file per section (Accounts, Quota, Routing, Settings)
```
