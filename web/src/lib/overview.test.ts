import { describe, expect, it } from "vitest";
import type { AccountQuota, Credential } from "./api";
import { attentionItems, headline, topAccounts, trafficShares } from "./overview";

const cred = (id: string, over: Partial<Credential> = {}): Credential => ({
  id,
  name: `${id}.json`,
  provider: "claude",
  nickname: id,
  disabled: false,
  unavailable: false,
  ...over,
});
const quota = (id: string, used5h: number, usedWeek = 10): AccountQuota => ({
  auth_id: id,
  name: id,
  provider: "claude",
  supported: true,
  observed_at: new Date().toISOString(),
  windows: [
    { id: "five-hour", label: "5-hour", kind: "5h", used_percent: used5h, resets_at: new Date(Date.now() + 3600_000).toISOString(), window_seconds: 18000 },
    { id: "weekly", label: "Weekly", kind: "weekly", used_percent: usedWeek, resets_at: new Date(Date.now() + 86400_000).toISOString(), window_seconds: 604800 },
  ],
});

describe("attentionItems", () => {
  it("orders by urgency and explains each problem", () => {
    const accounts = [
      cred("Cooling", { unavailable: true }),
      cred("Low"),
      cred("Expired", { next_action: "sign_in" }),
      cred("Fine"),
      cred("Off", { disabled: true, status: "error" }),
    ];
    const quotas = new Map([
      ["Low", quota("Low", 96)],
      ["Fine", quota("Fine", 20)],
    ]);
    const items = attentionItems(accounts, quotas);
    expect(items.map((i) => [i.name, i.kind])).toEqual([
      ["Expired", "reconnect"],
      ["Low", "low_quota"],
      ["Cooling", "cooling"],
    ]);
    expect(items[1]!.title).toBe("Almost out of 5-hour quota");
    expect(items[1]!.detail).toBe("4% left");
    expect(items[1]!.resetsAt).toBeInstanceOf(Date);
    expect(items[1]!.blocking).toBe(false);
  });
  it("treats an exhausted window as blocking", () => {
    const [item] = attentionItems([cred("Empty")], new Map([["Empty", quota("Empty", 100)]]));
    expect(item!.title).toBe("Out of rolling 5-hour quota");
    expect(item!.blocking).toBe(true);
  });
  it("surfaces quota reconnect and verify errors", () => {
    const q = (kind: "reconnect" | "verify"): AccountQuota => ({ ...quota("x", 0), windows: [], error: { kind, message: "m", url: "https://accounts.google.com/x" } });
    expect(attentionItems([cred("x")], new Map([["x", q("reconnect")]]))[0]!.kind).toBe("reconnect");
    expect(attentionItems([cred("x")], new Map([["x", q("verify")]]))[0]!.url).toBe("https://accounts.google.com/x");
  });
});

describe("headline", () => {
  it("covers healthy, warnings, nothing serving, and all off", () => {
    const a = cred("a");
    const b = cred("b");
    expect(headline([a, b], [])).toMatchObject({ emphasis: "running", tone: "ok" });
    const low = attentionItems([a], new Map([["a", quota("a", 95)]]));
    expect(headline([a, b], low)).toMatchObject({ lead: "1 account needs", emphasis: "attention", tone: "warn" });
    const empty = attentionItems([a], new Map([["a", quota("a", 100)]]));
    expect(headline([a], empty)).toMatchObject({ emphasis: "serve traffic", tone: "danger" });
    expect(headline([cred("x", { disabled: true })], [])).toMatchObject({ emphasis: "switched off" });
  });
});

describe("topAccounts / trafficShares", () => {
  it("puts busy, switched-on accounts first", () => {
    const shares = trafficShares({
      range: "24h",
      start: 0,
      bucket_seconds: 3600,
      buckets: [],
      persisted: true,
      accounts: [
        { auth_id: "a", buckets: [], total: { r: 1, f: 0, i: 0, o: 0, c: 0, w: 0, t: 0, u: 0, p: 0 } },
        { auth_id: "b", buckets: [], total: { r: 3, f: 0, i: 0, o: 0, c: 0, w: 0, t: 0, u: 0, p: 0 } },
      ],
    });
    expect(shares.get("b")).toBeCloseTo(0.75);
    const top = topAccounts([cred("a"), cred("off", { disabled: true }), cred("b"), cred("c")], shares, 3);
    expect(top.map((t) => t.id)).toEqual(["b", "a", "c"]);
  });
});


describe("quota failures", () => {
  const account = cred("Work", { status: "error", unavailable: true, last_error: { http_status: 429, message: "usage_limit_reached" } });
  it.each([[100, 20, "rolling 5-hour"], [20, 100, "weekly"], [100, 100, "rolling 5-hour and weekly"]])(
    "uses actual exhausted windows (%s, %s)", (rolling, weekly, label) => {
      const [item] = attentionItems([account], new Map([[account.id, quota(account.id, Number(rolling), Number(weekly))]]));
      expect(item).toMatchObject({ name: "Work", kind: "low_quota", title: `Out of ${label} quota`, blocking: true });
      expect(item!.detail).toContain("Quota resets");
    },
  );
  it("does not guess from missing, stale, failed or expired quota data", () => {
    const q = quota(account.id, 100);
    for (const data of [undefined, { ...q, observed_at: null }, { ...q, observed_at: new Date(Date.now() - 600_000).toISOString() },
      { ...q, error: { kind: "failed" as const, message: "Network error" } },
      { ...q, windows: q.windows.map((w) => ({ ...w, resets_at: new Date(Date.now() - 1000).toISOString() })) }]) {
      const [item] = attentionItems([account], data ? new Map([[account.id, data]]) : new Map());
      expect(item!.title).toBe("Out of quota");
      expect(item!.kind).not.toBe("reconnect");
    }
  });
  it("keeps explicit sign-in failures actionable even with exhausted quota", () => {
    const [item] = attentionItems([{ ...account, requires_sign_in: true }], new Map([[account.id, quota(account.id, 100)]]));
    expect(item!.kind).toBe("reconnect");
  });
});
