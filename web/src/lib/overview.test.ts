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
  observed_at: null,
  windows: [
    { id: "five-hour", label: "5-hour", kind: "5h", used_percent: used5h, resets_at: "2026-11-29T16:00:00Z", window_seconds: 18000 },
    { id: "weekly", label: "Weekly", kind: "weekly", used_percent: usedWeek, resets_at: "2026-12-02T09:00:00Z", window_seconds: 604800 },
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
    expect(items[1]!.resetsAt?.toISOString()).toBe("2026-11-29T16:00:00.000Z");
    expect(items[1]!.blocking).toBe(false);
  });
  it("treats an exhausted window as blocking", () => {
    const [item] = attentionItems([cred("Empty")], new Map([["Empty", quota("Empty", 100)]]));
    expect(item!.title).toBe("Out of 5-hour quota");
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
        { auth_id: "a", buckets: [], total: { r: 1, f: 0, i: 0, o: 0, c: 0 } },
        { auth_id: "b", buckets: [], total: { r: 3, f: 0, i: 0, o: 0, c: 0 } },
      ],
    });
    expect(shares.get("b")).toBeCloseTo(0.75);
    const top = topAccounts([cred("a"), cred("off", { disabled: true }), cred("b"), cred("c")], shares, 3);
    expect(top.map((t) => t.id)).toEqual(["b", "a", "c"]);
  });
});
