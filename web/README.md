# Cription Router UI

The management UI for Cription Router. It's a React + TypeScript single-page app built with Vite.
The production build is embedded into the Go binary (`internal/webui`) and served by the router
itself at **`/ui/`** on the same port, so the UI is available whenever the router is running.

The inherited CLIProxyAPI panel is still served at `/management.html`.

## Stack

- React 19, TypeScript, Vite
- React Router for client routes (served under the `/ui` basename)
- TanStack Query for API data, polling and mutations
- Tailwind CSS v4 with the design tokens in `src/index.css`
- Radix Dialog for the drawer and modal (focus handling, Escape, accessibility)
- Source Serif 4 and Inter, self-hosted through Fontsource
- Vitest and Testing Library

The visual design and the build plan are in [DESIGN.md](DESIGN.md).

## Develop

Run the router (see [docs/DEVELOPMENT.md](../docs/DEVELOPMENT.md); default port 8317), then start the dev server:

```sh
pnpm install
pnpm dev                                    # http://localhost:5173/ui/
CRIPTION_ROUTER_URL=http://127.0.0.1:9000 pnpm dev   # router on another port
```

The dev server proxies `/v1`, `/v8`, and `/v0` to the router.

## Build

```sh
pnpm test                        # unit tests (Vitest)
pnpm build                       # type-checks, then writes ../internal/webui/assets/dist
cd .. && go build ./cmd/server   # embeds the build
```

If you build the server without building the UI first, `/ui/` shows a placeholder explaining how
to build it. The router itself works the same either way.

Release builds do this for you. The `Dockerfile` builds the UI in a Node stage and copies it into
the Go stage. The release workflow builds it once (`build-ui` job) and every platform build
downloads it and refuses to continue without `index.html`. Pull requests run the UI tests and
build in their own job. The pnpm version is pinned in `package.json` (`packageManager`); Node 26.

## First run and sign-in

- With no management password configured, `/ui/` shows a setup screen, but only to clients on
  localhost. `POST /v8/management/setup` stores a bcrypt hash under `management.secret-key` in
  `config.yaml` and enables the management API straight away.
- After setup, the UI asks for the password and sends it as `Authorization: Bearer …` to
  `/v8/management/*`. The key is kept in `sessionStorage`.

## Layout

```
src/
  index.css           design tokens (colours, fonts, radii, motion) and base styles
  lib/api.ts          fetch wrapper, endpoint paths and response types
  lib/queries.ts      shared TanStack Query hooks
  lib/session.tsx     setup → sign-in → app gate
  lib/format.ts       durations, reset times, counts
  lib/accounts.ts     account naming (never shows emails), readiness, grouping
  lib/providers.ts    provider names, featured list, icons
  components/ui/      primitives: buttons, switch, segmented, stepper, slider, meters, drawer, modal, toasts
  components/         layout, logo, provider icon
  pages/              one file per section
```

Design rules worth knowing before adding UI: no borders (surfaces are separated by background
tint), serif for headings, account names and big numbers, and an account's email is never shown
except blurred in its details drawer.

## Account warnings

Request errors do not automatically mean an account needs another sign-in. The UI
uses explicit sign-in signals and the latest request's status and error code to
distinguish quota exhaustion, request rate limits, access denial, and other provider
failures. Confirmed quota warnings name the exhausted rolling 5-hour, weekly, or
other reported window and show its reset time. Missing, failed, stale, or expired
quota observations leave the window unconfirmed.

While an account is in error or unavailable, the quota endpoint rechecks usage once
its cached observation is over 30 seconds old, rather than waiting five minutes.
This uses provider usage APIs and does not make inference requests.
