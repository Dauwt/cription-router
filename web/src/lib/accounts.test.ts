import { describe, expect, it } from "vitest";
import type { Credential } from "./api";
import { accountName, findConnectedAccount, groupByProvider, needsSignIn, nextAutoName, planLabel, readiness, recentCounts } from "./accounts";

const base = (over: Partial<Credential>): Credential => ({
  id: "id",
  name: "file.json",
  provider: "claude",
  disabled: false,
  unavailable: false,
  ...over,
});

describe("accountName", () => {
  const a = base({ id: "a", name: "claude-me@example.com.json", created_at: "2026-01-01T00:00:00Z" });
  const b = base({ id: "b", name: "claude-work@example.com.json", created_at: "2026-02-01T00:00:00Z", nickname: "Work" });
  const c = base({ id: "c", provider: "codex", name: "codex-x.json", email: "x@example.com" });

  it("prefers the nickname", () => {
    expect(accountName(b, [a, b, c])).toBe("Work");
  });
  it("numbers accounts without a nickname per provider, never using the email or file name", () => {
    expect(accountName(a, [a, b, c])).toBe("Claude Code 1");
    expect(accountName(c, [a, b, c])).toBe("Codex 1");
  });
  it("never uses the backend label, which falls back to the email", () => {
    const d = base({ id: "d", label: "me@example.com" });
    expect(accountName(d, [d])).toBe("Claude Code 1");
  });
});

describe("readiness", () => {
  it("treats a persistent auth failure as needing a reconnect, not a cooldown", () => {
    expect(readiness(base({ status: "error", unavailable: true, requires_sign_in: true })).label).toBe("Needs reconnecting");
    expect(readiness(base({ next_action: "sign_in" })).label).toBe("Needs reconnecting");
  });
  it("covers off, cooling down and ready", () => {
    expect(readiness(base({ disabled: true, status: "error" })).label).toBe("Off");
    expect(readiness(base({ unavailable: true })).label).toBe("Cooling down");
    expect(readiness(base({ status: "active" })).label).toBe("Ready");
  });
});

describe("groupByProvider", () => {
  it("groups and sorts by provider display name", () => {
    const groups = groupByProvider([base({ id: "1", provider: "codex" }), base({ id: "2" }), base({ id: "3", provider: "codex" })]);
    expect(groups.map(([provider, list]) => [provider, list.length])).toEqual([
      ["claude", 1],
      ["codex", 2],
    ]);
  });
});

describe("nextAutoName", () => {
  it("numbers after the existing accounts of that provider", () => {
    const list = [base({ id: "1" }), base({ id: "2", nickname: "Work" })];
    expect(nextAutoName("claude", list)).toBe("Claude Code 3");
    expect(nextAutoName("codex", list)).toBe("Codex 1");
  });
  it("skips names already in use", () => {
    const list = [base({ id: "1", nickname: "Claude Code 2" })];
    expect(nextAutoName("claude", list)).toBe("Claude Code 3");
  });
});

describe("planLabel / recentCounts / needsSignIn", () => {
  it("reads the Codex plan from the id_token", () => {
    expect(planLabel(base({ provider: "codex", id_token: { plan_type: "plus" } }))).toBe("Plus");
    expect(planLabel(base({}))).toBeNull();
  });
  it("sums the recent buckets", () => {
    const account = base({ recent_requests: [{ time: "a", success: 3, failed: 1 }, { time: "b", success: 4, failed: 0 }] });
    expect(recentCounts(account)).toEqual({ ok: 7, failed: 1 });
  });
  it("detects expired sign-ins", () => {
    expect(needsSignIn(base({ next_action: "sign_in" }))).toBe(true);
    expect(needsSignIn(base({}))).toBe(false);
  });
});

describe("findConnectedAccount", () => {
  const old = base({ id: "old" });
  it("prefers the id the backend reported", () => {
    const fresh = base({ id: "codex-new.json", provider: "codex" });
    expect(findConnectedAccount(new Set(["old"]), [old, fresh], "codex-new.json")?.id).toBe("codex-new.json");
  });
  it("otherwise picks the newest account that wasn't there before", () => {
    const a = base({ id: "a", created_at: "2026-11-29T10:00:00Z" });
    const b = base({ id: "b", created_at: "2026-11-29T11:00:00Z" });
    expect(findConnectedAccount(new Set(["old"]), [old, a, b])?.id).toBe("b");
    expect(findConnectedAccount(new Set(["old"]), [old])).toBeNull();
  });
});


describe("provider failure classification", () => {
  const failed = (http_status: number, message: string) => base({ status: "error", unavailable: true, last_error: { http_status, message } });
  it("distinguishes generic errors, rate limits, permissions and invalid credentials", () => {
    expect(readiness(failed(500, "Service unavailable")).kind).toBe("provider");
    expect(readiness(failed(429, "Too many requests")).kind).toBe("rate_limit");
    expect(readiness(failed(403, "Access denied")).kind).toBe("forbidden");
    expect(readiness(failed(401, "Unauthorized")).kind).toBe("reconnect");
  });
  it("recognizes quota errors without guessing a window", () => {
    expect(readiness(failed(429, '{"error":{"type":"usage_limit_reached"}}'))).toMatchObject({ kind: "quota", label: "Out of quota" });
    expect(readiness(base({ status: "error", quota_blocked: true })).kind).toBe("quota");
  });
  it("ignores historical request failures after recovery", () => {
    expect(readiness({ ...failed(401, "Unauthorized"), status: "active", unavailable: false }).label).toBe("Ready");
  });
});
