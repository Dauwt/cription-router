import { describe, expect, it } from "vitest";
import type { DraftAccount, QuotaRule } from "./routing";
import { boostsFrom, formatWithin, newRule, ruleSentence, ruleStatus, targetLabel, targetOptions, withAlso, withWindow, type RulesExplanation } from "./rules";

const account = (id: string, label: string, provider = "claude", over: Partial<DraftAccount> = {}): DraftAccount => ({
  id,
  file: `${id}.json`,
  provider,
  label,
  rank: 1,
  weight: 1,
  enabled: true,
  priority: 0,
  ...over,
});
const accounts = [account("a", "Personal"), account("b", "Work"), account("c", "Codex 2", "codex")];
const rule: QuotaRule = { id: "r1", target: "provider", provider: "claude", window: "5h", min_left_percent: 30, resets_within_minutes: 30, multiplier: 3, ignore_priority: true };
const now = Date.parse("2026-11-29T12:00:00Z");
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();

const explain = (accounts: RulesExplanation["rules"][number]["accounts"]): RulesExplanation => ({
  at: at(0),
  rules: [{ rule_id: "r1", active: accounts.some((a) => a.active), accounts }],
  boosts: [],
});

describe("rule wording", () => {
  it("reads as the agreed sentence", () => {
    expect(ruleSentence(rule, "round-robin", accounts)).toBe(
      "When any Claude Code account has at least 30% left in its 5-hour window and that window resets within 30 min, give it 3× its share, even above its priority.",
    );
    expect(ruleSentence({ ...rule, ignore_priority: false, window: "any" }, "fill-first", accounts)).toContain("left in any window and that window resets within 30 min, use it first, within its priority.");
  });

  it("formats reset windows", () => {
    expect([15, 60, 90, 1440, 2880].map(formatWithin)).toEqual(["15 min", "1 h", "1 h 30 min", "1 day", "2 days"]);
  });

  it("labels targets without exposing account details", () => {
    expect(targetOptions(accounts).map((o) => o.label)).toEqual(["any account", "any Claude Code account", "any Codex account", "Personal", "Work", "Codex 2"]);
    expect(targetLabel({ ...rule, target: "account", account: "gone" }, accounts)).toBe("a removed account");
  });

  it("creates a new rule from the example with a fresh id", () => {
    let n = 0;
    const r = newRule(accounts, [{ ...rule, id: "r0" }], () => (n++ === 0 ? 0 : 0.5));
    expect(r).toMatchObject({ target: "provider", provider: "claude", min_left_percent: 30, resets_within_minutes: 30, multiplier: 3, ignore_priority: false });
    expect(r.id).not.toBe("r0");
  });
});

describe("ruleStatus", () => {
  it("says when a rule is active and why", () => {
    const status = ruleStatus(rule, explain([{ rule_id: "r1", auth_id: "b", active: true, reason: "active", window: "5h", left_percent: 62, resets_at: at(18) }]), accounts, now);
    expect(status).toEqual({ tone: "active", text: "Active now · Work resets in 18 m with 62% left" });
  });

  it("names the account closest to qualifying when not active", () => {
    const status = ruleStatus(
      rule,
      explain([
        { rule_id: "r1", auth_id: "a", active: false, reason: "resets_later", window: "5h", left_percent: 80, resets_at: at(130) },
        { rule_id: "r1", auth_id: "b", active: false, reason: "no_data" },
      ]),
      accounts,
      now,
    );
    expect(status).toEqual({ tone: "idle", text: "Not active now · Personal resets in 2 h 10 m" });
  });

  it("shows missing quota as missing", () => {
    const status = ruleStatus(rule, explain([{ rule_id: "r1", auth_id: "a", active: false, reason: "no_data" }]), accounts.slice(0, 1), now);
    expect(status).toEqual({ tone: "missing", text: "Not active · Claude Code hasn't reported quota for Personal" });
    expect(ruleStatus(rule, explain([{ rule_id: "r1", auth_id: "a", active: false, reason: "stale", window: "5h" }]), accounts.slice(0, 1), now).text).toBe(
      "Not active · Personal's quota is out of date",
    );
  });

  it("handles removed and switched-off targets, and unchecked drafts", () => {
    expect(ruleStatus({ ...rule, target: "account", account: "gone" }, undefined, accounts, now).text).toBe("Not active · the account was removed");
    const off = accounts.map((a) => ({ ...a, enabled: false }));
    expect(ruleStatus(rule, undefined, off, now).text).toBe("Not active · no matching account is switched on");
    expect(ruleStatus(rule, undefined, accounts, now).text).toBe("Checking quota…");
  });

  it("turns explain boosts into a map", () => {
    const boosts = boostsFrom({ at: at(0), rules: [], boosts: [{ auth_id: "b", multiplier: 3, ignore_priority: true, rule_ids: ["r1"] }] });
    expect(boosts.get("b")).toEqual({ multiplier: 3, ignorePriority: true });
  });
});

describe("extra quota condition", () => {
  const guarded: QuotaRule = { ...rule, also_window: "weekly", also_min_left_percent: 40 };

  it("reads as part of the sentence", () => {
    expect(ruleSentence(guarded, "round-robin", accounts)).toBe(
      "When any Claude Code account has at least 30% left in its 5-hour window and that window resets within 30 min, and its weekly window has at least 40% left, give it 3× its share, even above its priority.",
    );
  });

  it("is added on the other window, moved when the main window changes, and removable", () => {
    expect(withAlso(rule, {})).toMatchObject({ also_window: "weekly", also_min_left_percent: 40 });
    expect(withWindow(guarded, "weekly")).toMatchObject({ window: "weekly", also_window: "5h" });
    expect(withAlso(guarded, null)).not.toHaveProperty("also_window");
  });

  it("explains a blocked rule and shows the extra window when active", () => {
    const blocked = ruleStatus(
      guarded,
      explain([{ rule_id: "r1", auth_id: "b", active: false, reason: "also_not_enough_left", window: "5h", left_percent: 62, also_left_percent: 22, resets_at: at(18) }]),
      accounts,
      now,
    );
    expect(blocked).toEqual({ tone: "idle", text: "Not active now · Work's weekly window has 22% left (needs 40%)" });
    const active = ruleStatus(
      guarded,
      explain([{ rule_id: "r1", auth_id: "b", active: true, reason: "active", window: "5h", left_percent: 62, also_left_percent: 68, resets_at: at(18) }]),
      accounts,
      now,
    );
    expect(active.text).toBe("Active now · Work resets in 18 m with 62% left; weekly has 68%");
    expect(ruleStatus(guarded, explain([{ rule_id: "r1", auth_id: "b", active: false, reason: "also_no_data" }]), accounts, now)).toEqual({
      tone: "missing",
      text: "Not active · no weekly quota reported for Work",
    });
  });
});
