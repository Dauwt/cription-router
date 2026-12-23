# Cription Router UI: design decisions and build plan

Agreed with the project owner through three rounds of review (2026-11-28/29).
Mockups of record: round 2 (Overview, Accounts, Routing) and round 3 (resets,
Quota calendar, drawer, connect flow, Activity).

## Design system

| Topic | Decision |
|---|---|
| Theme | Dark only for now, built on colour tokens so a light theme can follow |
| Palette | **Olive slate**. `bg #161814`, `surface-1 #1e211c`, `surface-2 #272b24`, `surface-3 #30352c`, `text #ecebe4`, `muted #a3a69a`, `dim #6f7368` |
| Accent | **Terracotta `#dc6446`** (from the logo) for primary actions, switches and selected states |
| Status | ok = sage `#a3b18a`, warning = `#d6a24a`, error = terracotta. Account accents: Blue, Sage, Lavender, Teal, Amber and Rose from the shared appearance preset catalog |
| Shape | No borders. Surfaces are separated by background tint only. Soft radius (8–12 px). Dashed outlines only for drop targets |
| Type | Serif (**Source Serif 4**) for headings, account names and large numbers; italic serif allowed in headlines. **Inter** for everything else. Both self-hosted (OFL) so the UI works offline |
| Logo | Olive colourway (`public/logo.svg`): navy → `#30352c`, white → cream `#ecebe4`, terracotta unchanged. Built without a full-square base so there's no light rim on the rounded edge. Same file is the favicon |
| Motion | Subtle and purposeful only: drawer slide (~180 ms), bars easing to new values, numbers counting on change, short page fade, draft bar rising in. Nothing loops or pulses. Respect `prefers-reduced-motion` |
| Screens | Desktop first. Phone layout comes later |
| Language | English only for now |

## Information architecture

Left sidebar (logo, nav, attention badge on Accounts; footer with router version, port, uptime):

1. **Overview** (landing): serif health headline; Accounts (top few + "View all") with quota bar and 24 h traffic share; Needs attention with direct actions; Upcoming resets (compact calendar, 5-hour / weekly toggle); Traffic by account chart.
   *Upcoming resets*: every lane is tiled edge to edge with consecutive windows (current, then each following window) all the way to the end of the range. No empty track after the next window.
2. **Accounts**: grouped by provider. Rows: provider icon, nickname, status, plan, two quota bars (5 h and weekly), on/off switch. Click opens the **details drawer**.
3. **Routing**: preset cards on top (Primary + backup = `fill-first`, Spread evenly = `round-robin`, Custom split = `weighted-round-robin`), then one pooled table with priority tiers as subheadings, drag + stepper for priority, weight slider (shown only for Custom split), share per model family, a plain-language summary line, session-stickiness toggle, and sentence-style quota rules. Edits collect in a draft bar (Discard / Apply).
4. **Quota**: Refresh all; reset calendar (5-hour mode = 3 days, weekly mode = 2 weeks, prev/today/next), one lane per account, one bar per window, tiled edge to edge; then a card per account with both bars, relative and exact reset times, and extra limits folded away.
5. **Activity**: requests or tokens, 24 h / 7 d / 30 d / 90 d, stacked by account, plus a per-account summary table. History survives restarts.
6. **Settings**: one page with sections. Router access (client API keys), Management (change password, allow remote), Network (proxy URL), Requests (retries), Logging, and a discreet link to the legacy panel.

## Interaction rules

- **Privacy**: account emails are blurred by default with a light, subtle blur (3 px). Clicking reveals; closing the drawer re-blurs. Nicknames and provider icons identify accounts everywhere else.
- **Nicknames**: auto-assigned on connect ("Claude 3"), editable immediately in the connect modal and later in the drawer.
- **Connect**: centred modal. Featured: Claude Code, Codex, xAI, Antigravity; "Show more" for the rest. Sign-in opens in a new tab and the modal closes once the account appears. Callback-URL paste fallback for remote setups.
- **Drawer**: rename, blurred email, plan, status, routing summary, 24 h success/failure, last error, expandable full model list with a provider-wide Refresh models button, Reconnect, Refresh quota, Remove (confirmed).
- **Off vs remove**: the switch stops traffic; removal is a separate confirmed action.
- **Routing scope**: one pool across providers. A request goes to the highest-priority account that can serve its model.
- **Quota rules**: global or per-account targets ("any account", "any account of provider", one account). Each rule states whether it *ignores priority* or applies *within its tier*. The UI shows whether a rule is active right now and why.
- **Missing data** is shown as missing ("Provider hasn't reported quota"), never estimated.
- **Saving**: routing edits go through Apply. Simple toggles and renames save instantly.

## Build plan

Each step ends with Go tests for new endpoints, Vitest tests for frontend logic, `pnpm build` + type-check, a manual pass against a real router, and one commit on the `webui` branch.

Reconnect signs in again into the same account (keeps nickname, priority and weight).

0. **Done**: embedded UI at `/ui/`, first-run password setup, sign-in, basic Accounts list.
1. **Design system and shell**: tokens, self-hosted fonts, logo and favicon, provider icon set, primitives (button, switch, segmented control, bar, drawer, modal, toast, slider, stepper, skeleton), motion tokens, sidebar with badge and footer, restyled setup/sign-in, Vitest. Backend: small `server/info` endpoint (version, port, uptime) if none exists.
2. **Accounts, complete**: first-run "connect your first account" screen, nickname field with auto-naming, plan display, blurred email, connect modal (start OAuth, poll status, callback paste, cancel), drawer (models, reconnect via OAuth with a target account, remove), per-account 24 h counts.
3. **Routing**: presets ↔ `routing.strategy`, priority and weight via credential fields, `routing.session-affinity` toggle, per-model-family share calculation, summary line, draft + Apply. Backend: one endpoint that applies strategy and all per-account priority/weight changes together, so a draft is never half-applied.
4. **Quota**: backend endpoint that fetches and normalises each provider's quota into windows (`label`, `used_percent`, `resets_at`, `window_seconds`, `observed_at`), replacing the old panel's browser-side parsing. Includes caching and rate limits. Then the Quota page (calendar + cards) and the two bars on Accounts.
5. **Activity**: backend usage history in the built-in bbolt store (hourly buckets per account: requests, tokens in/out, errors; 90-day retention) plus a query endpoint. Then the Activity page.
6. **Overview**: assembled from steps 2–5. Needs-attention rules: needs reconnect, cooling down, low quota (< 10 %).
7. **Settings**: sections above. Backend: change-password endpoint.
8. **Quota rules**: config schema, selector integration in `sdk/cliproxy/auth` (share multiplier, priority precedence), an "explain" endpoint (which rules are active and why), sentence builder UI.
9. **Release plumbing**: build the UI in `Dockerfile` and the release workflow so shipped binaries include it.

Later: phone layout, light theme, an **Advanced** tab for inherited features (upstream API keys, plugins, model aliases, config editor), which until then remain in the legacy panel.

## Implementation notes

- **Step 2.** Nicknames are stored as `nickname` in each auth file's metadata (via
  `PATCH /v8/management/credentials/fields`) and returned by the credential list. The backend
  `label` is never displayed: it falls back to the email. Plan names exist only for Codex today
  (`id_token.plan_type`). Claude's plan comes with the quota endpoint in step 4. The drawer shows
  "Last 3 hours" counts (the backend's in-memory window) until step 5 adds persisted history.
- **Provider marks** come from LobeHub Icons (MIT), copied into `src/assets/providers/` and drawn
  single-colour on a tinted tile. **Sign-in callback page**: the page providers redirect to after
  login (`/anthropic|codex|antigravity|devin/callback`) is rendered by
  `internal/api/oauth_callback_page.go` in the same olive style, with honest states (signed in and
  closing itself, cancelled, provider error, incomplete link).
- **Step 3.** `GET/PUT /v8/management/routing` reads and applies a whole routing draft (strategy,
  session stickiness, per-account priority and weight), validating everything before writing.
  The UI works in ranks (1 = preferred) and converts to backend priorities (higher = preferred)
  on Apply, rewriting priorities only when tiers actually change. Shares and the "In practice"
  sentences are computed per provider (`src/lib/routing.ts`), matching the scheduler: best tier
  first; fill-first by account id inside a tier; weighted by weight; round-robin evenly.
- **Step 4.** `GET /v8/management/quota` and `POST /v8/management/quota/refresh` read each
  account's usage from its provider on the server (the old panel did this in the browser), using the
  account's own token, refreshed first if expired. Supported: Claude (`/api/oauth/usage` +
  `/api/oauth/profile` for the plan), Codex (`wham/usage`), Antigravity
  (`retrieveUserQuotaSummary` + `loadCodeAssist`), xAI (`billing`). Others report
  `unsupported`. Results are cached for 5 minutes; a manual refresh re-reads at most every 30 s
  per account. Windows are normalised (`used_percent`, `resets_at`, `window_seconds`, `kind`).
  The reset calendar tiles windows backwards and forwards from the reset time across the range
  (5-hour mode: 3 days; weekly: 2 weeks from Sunday).
- **Step 5.** `internal/usagehistory` is a usage plugin that adds every finished request into
  hourly per-account buckets (requests, failed, tokens in/out, cached) and writes them to the
  router's key-value store (bbolt) every 30 s and before each read; buckets expire after 92 days.
  Without a KV store it falls back to memory and the Activity page says so.
  `GET /v8/management/usage/history?range=24h|7d|30d|90d&utc_offset_minutes=` returns hourly,
  6-hourly or daily buckets (daily aligned to local midnight). Account series colors use each account's saved appearance, with stable defaults and one
  series per connected account. Deleted accounts' history uses a neutral combined series.
  See Account appearance below for the shared catalog and persistence contract.
- **Step 6.** The Overview is built only from existing endpoints. `src/lib/overview.ts` decides
  what needs attention (reconnect > verify > low quota > cooling; switched-off accounts are
  ignored; an exhausted window counts as blocking) and the headline ("Everything's *running*.",
  "N accounts need *attention*.", "No account can *serve traffic*…"). Upcoming resets reuses the
  calendar lanes from now forward (next 24 h in 4-hour columns, or next 7 days), tiled edge to
  edge. Accounts link to `/accounts?account=<id>`, which opens that account's drawer.
- **Step 7.** `GET/PATCH /v8/management/settings` reads and saves client API keys, remote
  access, proxy, retries and logging in one validated write (legacy per-field endpoints are
  untouched). `POST /v8/management/settings/password` changes the stored management password and
  requires the current one. `MANAGEMENT_PASSWORD` forces remote management on and can't be changed
  from the UI; the page explains both. With no client keys the router accepts unauthenticated
  requests, so the page warns until a key exists. Switches save instantly; fields show Save when changed.
- **Step 8.** Quota rules live in `routing.quota-rules` and travel with the routing draft
  (`PUT /v8/management/routing` replaces the list, validated with everything else).
  `GET /v8/management/routing/explain` evaluates the saved rules and `POST` evaluates a draft,
  per account, with a reason (`active`, `resets_later`, `not_enough_left`, `stale`,
  `reset_passed`, `no_data`, `account_unavailable`) and the resulting boosts. The scheduler
  (`sdk/cliproxy/auth/quota_rules.go`) only reshapes traffic between accounts that already
  passed availability checks: round-robin counts each account as 1 and weighted uses its
  weight, either multiplied by the rule; fill-first uses the boosted account first; "even
  above its priority" lets it serve alongside the top ready tier. The strongest active rule
  counts. With no rule targeting a provider, selection keeps the scheduler fast path; with
  session stickiness, bound conversations stay put and rules decide new bindings. Quota comes
  from response headers (Claude, Codex) and the step 4 quota cache, newest per window kind;
  data older than 15 minutes counts as unknown. While rules exist the router reads quota
  every 5 minutes for targeted accounts whose headers are stale. Session stickiness now
  defaults to on (an explicit `false` is written to the config). The Routing page shows
  rules as sentences with inline pickers, a status line per rule, boosted shares (↑) in the
  table and "In practice", and a Right now / Without rules toggle.
  A rule can add one extra condition on the other window ("and its weekly window has at
  least 40% left"). It only gates the rule; missing or outdated data for that window keeps
  the rule off, and the status line names the window that blocked it.
- **Step 9.** Shipped builds embed the UI. The `Dockerfile` has a `node:26` stage that runs
  `pnpm test` and `pnpm build`, then copies `internal/webui/assets/dist` into the Go stage
  (`.dockerignore` keeps local `node_modules` and builds out). `release.yaml` builds the UI once
  in `build-ui` and every platform job downloads the artifact and checks for `index.html` before
  `go build`, so a release can't silently ship the placeholder. `pr-test-build.yml` gains a `web`
  job (install, test, build). pnpm is pinned through `packageManager` in `web/package.json`.
- **Distribution (after step 9).** The product name is `cription-router` everywhere users see it;
  the Go module path stays upstream's. Without `-config`, the router uses a per-user data folder
  (`internal/appdata`) and writes a first-run config there: localhost only, one client key, file
  logging, first free port from 8317. `cription-router service ...` (`internal/service`) installs
  a per-user systemd unit, launchd agent, or Windows log-on entry that runs the windowless
  `cription-routerw.exe` under a small restart supervisor. `install.sh` / `install.ps1`
  download `releases/latest/download/cription-router-<os>-<arch>`, check `checksums.txt`, and
  run `service install`; re-running updates. Settings opens with "Use with your tools"
  (snippets checked against Claude Code 2.1 and Codex CLI 0.172 talking to a router), the
  Overview suggests it until the first request, and the sidebar shows when a newer release
  exists. Docker keeps everything in `/data` and needs `MANAGEMENT_PASSWORD`, because
  first-run setup only accepts localhost.

## Account appearance

Each account drawer has Details and Appearance sections. Appearance edits are a
local preview until Save appearance succeeds; Cancel, switching sections, or
closing the drawer discards the preview. Reset to default is also a draft until
saved. A failed request keeps the preview available to retry. After writing, the UI
reads the credential list and verifies the saved appearance before showing success.
A stale or incompatible backend cannot silently revert an optimistic UI update.

`PATCH /v8/management/credentials/fields` accepts `appearance` as a complete
object of preset IDs (`icon`, `accent`, `background`, `foreground`), or `null`
to remove the override. The credential list returns validated overrides. They
live in auth-file metadata and follow the existing persistence, reconnect and
refresh-merge paths. Nested appearance patches, arbitrary colors, unknown IDs,
and logos for a different provider are rejected before committing metadata.

The shared catalog is `internal/accountappearance/presets.json`, embedded in Go
and imported by the frontend. `web/src/lib/appearance.ts` resolves defaults,
provider restrictions, and trusted bundled vectors. Provider defaults preserve
the original glyph and tile. Default account accents use a stable hash of the
account ID, so traffic, time range, priority, and removing another account never
reassign colors. Users may choose the same accent for multiple accounts; names
and icons continue to identify them. Every offered icon foreground/background
combination is tested for at least 3:1 contrast, including provider defaults.

AccountIcon is shared across Accounts, Overview, Routing,
Quota and Activity. ProviderIcon remains for provider-level choices such as
Connect account. Account accents color chart segments, legends, and reset-calendar lanes.
Account names have no accent squares. Status dots, low-quota warnings, and remaining-quota
meters retain their status colors. Every connected account now gets its own
chart series, including the seventh and later accounts. Deleted accounts'
history is grouped as Removed accounts with a neutral color. This replaces the
older provider colors and the chart's positional six-account color assignment.

## Live account activity

Accounts and Overview show a shared, static terracotta "In use" badge next to
the account name. The details drawer shows the same badge. Readiness, quota,
and the enabled switch remain separate. An account switched off can still be
finishing an existing request.

The badge stays visible throughout a request, including streaming and waiting
for the next chunk, and for 60 seconds after completion or cancellation. This
bridges pauses between agent tool calls. The tooltip distinguishes requests in
progress from recent use, and concurrent counts only include live requests.
A new request renews only that account's grace period. This is recent activity,
not proof that a client session is still connected.

A single shared query polls the authenticated in-flight endpoint once per second
while the page is visible. Failed or five-second-old observations hide the badge.
The server records completion deadlines so even requests that finish between
polls appear on the next poll. Polling does not renew activity. The browser uses
elapsed time since the server observation to avoid clock skew.

The API's `by_credential` counts and `recent_by_credential` deadlines use IDs from
the credential list. Standalone activity follows the existing request scope
through selection, retries, and stream completion or cancellation. Retry waits
have no live account attribution. Home activity uses its existing execution
registry. Grace deadlines share a bounded transient recorder and are pruned on
writes and reads. Nothing is written to credential files.

All activity belongs to the router handling the request. A dev instance copied
from another router has its accounts and history, but observes its own traffic.

## Refreshing models

Available models in the account drawer has a Refresh models button. It calls
`POST /v8/management/credentials/models/refresh` with the account's provider.
The router reloads the model catalog, then the model list of every enabled
account of that provider. Accounts that fail keep their last list, and the
drawer says how many were updated. The router still refreshes models by itself
every three hours.
