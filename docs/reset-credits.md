# Subscription reset credits

Cription reads saved usage resets for Codex and Claude accounts. These are
separate from automatic quota-window resets, purchased usage balances, and
Cription's local cooldown reset control.

## Provider contracts

The implementation was checked against the local T3 Code checkout:

- `apps/server/src/usage/cliproxyApi.ts` reads Codex
  `GET /backend-api/wham/rate-limit-reset-credits` and redeems through
  `POST /backend-api/wham/rate-limit-reset-credits/consume`.
- `apps/server/src/provider/claudeResetCredits.ts` reads the `cedar_ember`
  block from `GET /api/oauth/usage?cedar_ember=1`. Grants can contain several
  resets. Redemption uses `POST /api/organizations/{organization}/reset_rate_limits`
  with `program`, `grant_id`, and `request_id`. Organization identity comes
  from the saved OAuth metadata, with `/api/oauth/profile` as a legacy fallback.

These are provider-specific subscription endpoints, not stable public APIs.
Keep changes confined to `internal/api/handlers/management/reset_credits.go`.
Use provider fixtures to verify any contract changes before shipping them.

Provider help articles describe the product behavior:

- [How resets work in Codex](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex)
- [What is a limit reset?](https://support.claude.com/en/articles/17007452-what-is-a-limit-reset)

## Management API

All routes use the existing management authentication middleware. Tokens stay
on the server and requests use the account's configured transport/proxy.

`GET /v8/management/quota` includes optional `reset_credits` per account:

```json
{
  "available_count": 2,
  "credits": [
    { "id": "provider-grant-id", "remaining": 2, "expires_at": "2026-12-05T12:00:00Z" }
  ]
}
```

Only usable, unexpired credits are included. They are ordered by expiration,
with unknown expiration last. `remaining` preserves multi-reset Claude grants.
An absent block means the provider did not supply reset information. An `error`
inside the block means the credit lookup failed; quota windows can still be
shown independently. Neither case is presented as a confirmed zero balance.

`GET /v8/management/quota/reset-credits?auth_id=...` reads fresh account quota
and credits, updates the shared quota cache, and returns an `AccountQuota`.
Opening the credit list and pressing Refresh credits use this endpoint.

`POST /v8/management/quota/reset-credits/consume` requires:

```json
{
  "auth_id": "connected-account-id",
  "credit_id": "provider-grant-id",
  "request_id": "550e8400-e29b-41d4-a716-446655440000",
  "confirmed": true
}
```

Only connected OAuth accounts from supported providers can redeem. Disabled
accounts can inspect credits but cannot spend them. The provider remains the
authority on current eligibility, expiry, and whether a reset is necessary.
The normalized outcomes are `reset`, `already_redeemed`, `nothing_to_reset`,
and `no_credit`. Successful requests return the outcome, refreshed account
quota, and any routing-cooldown warning. Only `reset` and `already_redeemed`
clear Cription's existing scheduler cooldown through `Manager.ResetQuota`.
No local quota percentages are guessed after redemption.

## Retry and concurrency behavior

Codex uses T3 Code's UUIDv5 namespace and account/credit identity to produce a
stable redemption key across tools. Claude grants can be reused, so each
confirmed use needs its own UUID. The UI retains unanswered claim IDs in
session storage across dialog closure and reloads. A definitive cooldown or
provider rejection permits a new claim; an ambiguous response retains the ID.

There are no automatic mutation retries. The user can retry an uncertain claim
from the confirmation screen. The UI disables repeat clicks during a request
and prevents closing the dialog while redemption is in flight.

Redemption and fresh reads reserve the quota cache's per-account flight. An
older quota read must finish before redemption, so it cannot overwrite the
post-reset snapshot. Failed or uncertain mutations invalidate the cached
snapshot. Once sent, redemption completes under a bounded server context even
if the browser disconnects. Unknown provider outcomes never count as success.
Provider response bodies and credentials are not returned in redemption errors.

## UI and validation

Quota cards and account details share the same reset button and dialog. The
button displays the available reset count beside the reset icon. The list
shows all returned credits/grants, the number of resets in each, exact expiry,
remaining time, and the browser timezone. Selecting a reset opens a separate
confirmation step explaining the affected limits and irreversible action.

Coverage includes provider parsing, filtering and order, confirmation validation,
provider request shape, idempotency, cache ordering, cooldown clearing, unknown
responses, disabled accounts, UI confirmation, retained claim IDs, and expiry.
Browser review uses the real Cription frontend with sample accounts and a local
fixture API. No live provider reset credit is consumed by automated validation.
