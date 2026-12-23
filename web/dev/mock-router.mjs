// Mock router API for trying the UI without real accounts or real reset credits.
//
//   node dev/mock-router.mjs                       # listens on 127.0.0.1:18317
//   CRIPTION_ROUTER_URL=http://127.0.0.1:18317 pnpm dev --port 5199 --bypass-lock
//
// Open http://127.0.0.1:5199/ui/quota and sign in with any password.
// Nothing here talks to a provider. "Use reset" spends a fake credit held in memory;
// restart this script to get them back. Accounts cover each state:
//   Codex work      two grants (one expires in under a day), Weekly nearly used up
//   Claude Max      a single grant
//   Codex personal  provider reports no reset data   -> no row shown
//   Claude spare    credit lookup failed             -> "unavailable / Retry" row
//   Claude idle     switched off, has a reset        -> dialog warns, Use is disabled
//
// Sign in with the password "fail" to make every redemption return an uncertain 502,
// which shows the error text and the "Retry reset" path.

import http from "node:http";

const PORT = Number(process.env.MOCK_PORT ?? 18317);
const H = 3_600_000;
const D = 24 * H;
const at = (ms) => new Date(Date.now() + ms).toISOString();
const win = (id, label, kind, used, reset, secs) => ({ id, label, kind, used_percent: used, resets_at: at(reset), window_seconds: secs });
const five = (used, reset) => win("five-hour", "5-hour", "5h", used, reset, 18000);
const week = (used, reset) => win("weekly", "Weekly", "weekly", used, reset, 604800);

const account = (id, provider, nickname, extra = {}) => ({
  id, name: `${id}.json`, provider, nickname, disabled: false, unavailable: false,
  status: "active", supports_quota: true, priority: 1, ...extra,
});

const files = [
  account("cx1", "codex", "Codex work", { id_token: { plan_type: "plus" } }),
  account("cl1", "claude", "Claude Max"),
  account("cx2", "codex", "Codex personal", { id_token: { plan_type: "pro" }, priority: 0 }),
  account("cl2", "claude", "Claude spare", { priority: 0 }),
  account("cl3", "claude", "Claude idle", { disabled: true, priority: 0 }),
];

// Expiry times are relative to when the script starts.
const quotas = {
  cx1: {
    plan: "Plus", windows: [five(78, 1.4 * H), week(91, 2.5 * D)],
    credits: [{ id: "g1", remaining: 1, expires_at: at(19 * H + 20 * 60_000) }, { id: "g2", remaining: 2, expires_at: at(4 * D + 3 * H) }],
  },
  cl1: { plan: "Max 5x", windows: [five(34, 3.2 * H), week(62, 4.1 * D)], credits: [{ id: "g3", remaining: 1, expires_at: at(6 * D) }] },
  cx2: { plan: "Pro", windows: [five(12, 4.4 * H), week(20, 5.6 * D)], credits: null },
  cl2: { plan: "Pro", windows: [five(55, 2 * H), week(40, 3 * D)], credits: null, lookupError: "Provider timed out" },
  cl3: { plan: "Pro", windows: [five(5, 4 * H), week(10, 6 * D)], credits: [{ id: "g4", remaining: 2, expires_at: null }] },
};

const quotaFor = (id) => {
  const q = quotas[id];
  const base = {
    auth_id: id, name: `${id}.json`, provider: files.find((f) => f.id === id).provider,
    supported: true, plan: q.plan, windows: q.windows, observed_at: at(-2 * 60_000),
  };
  if (q.lookupError) return { ...base, reset_credits: { available_count: 0, credits: [], error: { kind: "failed", message: q.lookupError } } };
  if (!q.credits) return base;
  return { ...base, reset_credits: { available_count: q.credits.reduce((n, c) => n + c.remaining, 0), credits: q.credits } };
};

const json = (res, body, status = 200) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const readBody = (req) => new Promise((resolve) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => { try { resolve(JSON.parse(raw || "{}")); } catch { resolve({}); } });
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const failing = (req.headers.authorization ?? "") === "Bearer fail";

  if (p.endsWith("/setup")) return json(res, { setup_required: false, management_enabled: true });
  if (p.endsWith("/server/info")) return json(res, { version: "0.1.0", commit: "mock", build_date: "", port: PORT, started_at: at(-3 * H), uptime_seconds: 3 * 3600 });
  if (p.endsWith("/latest-version")) return json(res, { "latest-version": "0.1.0" });
  if (p === "/v8/management/credentials") return json(res, { observed_at: at(0), files });
  if (p.endsWith("/credentials/models/refresh")) return json(res, { provider: "claude", accounts: 1, refreshed: 1 });
  if (p.endsWith("/credentials/models")) return json(res, { models: [] });
  if (p === "/v8/management/quota") return json(res, { accounts: files.map((f) => quotaFor(f.id)) });
  if (p === "/v8/management/quota/refresh") return json(res, { accounts: files.map((f) => quotaFor(f.id)) });
  if (p.includes("/usage/history")) return json(res, { range: "24h", bucket: "hour", buckets: [], accounts: [], persisted: true });
  if (p.endsWith("/routing")) return json(res, { strategy: "fill-first", session_affinity: true, accounts: [], quota_rules: [] });

  if (p.endsWith("/quota/reset-credits")) {
    return json(res, quotaFor(url.searchParams.get("auth_id")));
  }
  if (p.endsWith("/quota/reset-credits/consume") && req.method === "POST") {
    const { auth_id: id, credit_id: creditId } = await readBody(req);
    await new Promise((r) => setTimeout(r, 900)); // long enough to see the "Using reset…" state
    if (failing) return json(res, { error: "Unconfirmed. Retry this request." }, 502);
    const q = quotas[id];
    const credit = q?.credits?.find((c) => c.id === creditId);
    if (!credit) return json(res, { outcome: "no_credit", account: quotaFor(id) });
    credit.remaining -= 1;
    q.credits = q.credits.filter((c) => c.remaining > 0);
    q.windows = [five(0, 5 * H), week(0, 7 * D)];
    return json(res, { outcome: "reset", account: quotaFor(id) });
  }
  return json(res, {});
}).listen(PORT, "127.0.0.1", () => console.log(`mock router on http://127.0.0.1:${PORT}`));
