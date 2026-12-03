# Quota-aware distribution

Routing has three independent controls: the normal distribution, optional quota
adjustments, and conversation stickiness. Priority and request eligibility determine
which accounts can participate before the distribution is calculated.

## Normal distribution

- **Spread evenly** rotates through eligible accounts equally.
- **Custom split** uses the account weights.
- **Primary + backup** uses the first eligible account.
- **Follow remaining quota** uses the existing round-robin strategy with dynamic
  weights based on the remaining percentage in the selected quota window.

The quota window can be `5h`, `weekly`, or `both`. Both uses the lowest remaining
percentage across all reported windows of those kinds, including provider-specific
weekly limits. It requires both kinds to be present. This is conservative because
providers do not consistently identify which weekly sublimits apply to each model.

The algorithm measures percentages, not subscription capacity or tokens. An account
with 80% remaining gets twice the assignment share of one with 40% remaining. It
does not infer that a larger subscription has more absolute capacity. Shares are
per provider, and actual request eligibility can further narrow the pool.

## Evaluation order

1. Apply existing disabled, model support, authentication and cooldown checks.
2. Reuse an existing sticky binding when its account can serve the request.
3. For a new assignment, use the highest available priority tier. An active reset
   adjustment with `ignore-priority` can add a lower-tier account to that pool.
4. Calculate the normal distribution inside the resulting pool.
5. Multiply each account's share by its strongest active reset adjustment. Boosts
   do not stack. For primary and backup, existing reset rules select a boosted
   account first instead.
6. Preserve the existing Codex websocket preference within a single-provider serving
   pool for downstream websocket requests. Other request types and genuinely mixed
   provider pools retain their normal shares. If no websocket account is available,
   HTTP remains a fallback.
7. Select using the existing smooth weighted round-robin implementation. Preserve
   the rotation phase when changing weight scale, including fallback to equal turns.

A known 0% remaining gets zero share while another pool member has quota left.
If all report zero, normal availability checks remain authoritative and the
percentage distribution falls back to equal turns.

## Unknown quota and resets

Every account in the serving pool must have complete, finite quota observations
between 0% and 100%. Observations must be no more than 15 minutes old, must not be
in the future, and must have a reset time after now. Otherwise the entire pool
uses equal base weights. Reset boosts still apply after this fallback. A passed
reset is not assumed to replenish quota until a new observation arrives.

The scheduler merges response headers and polled observations using the existing
newest-source-per-window-kind contract. The background quota poller also runs
when quota distribution is enabled without reset rules. A fresh header for one
window does not suppress polling for another required window.

## Configuration and API

```yaml
routing:
  strategy: round-robin
  quota-weight-window: weekly # "" disables; 5h, weekly, both enable
  session-affinity: true
```

Strategy aliases, including `rr` and `roundrobin`, and case/whitespace variants
share the same normalization across the API, selector setup, and quota distribution.
The field is dormant under other strategies. Existing configurations default to
an empty window and retain their behavior. The management API uses
`quota_weight_window` in `GET/PUT /v8/management/routing`. An empty string explicitly
clears it; invalid window names reject the draft before persistence.

`POST /v8/management/routing/explain` accepts `quota_weight_window` alongside the
draft's `quota_rules`. Its `quota_weights` map supplies the same integer inputs
used by selection, in hundredths of remaining percentage. Missing keys mean
untrustworthy or unavailable data; zero is distinct from missing. The UI combines
these with unsaved priorities and reset boosts. The displayed shares are estimates
for enabled accounts, not guarantees for every model or account availability state.

Sticky mode distributes new chat assignments. Follow-up requests stay on the bound
account, so assignment shares do not guarantee equal token or quota consumption.

## Extending routing

Keep normal distribution inputs in a dedicated evaluator, and compose temporary
adjustments after them. Reuse the eligibility, priority, affinity and smooth picker
paths. Future reserve or admission rules need their own explicit unknown-data and
all-accounts-excluded behavior before adding controls to the UI.

Regression coverage lives in `quota_distribution_test.go`, `quota_rules_test.go`,
`routing_v8_test.go`, and `web/src/lib/routing.test.ts`.
