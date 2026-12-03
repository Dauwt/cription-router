import { describe, expect, it } from "vitest";
import type { Credential } from "./api";
import {
  applyPreset,
  computeShares,
  countChanges,
  describeRouting,
  diffRouting,
  draftFromServer,
  moveInOrder,
  setRank,
  setWeight,
  type Boosts,
  type QuotaRule,
  type RoutingDraft,
} from "./routing";

const cred = (over: Partial<Credential>): Credential => ({
  id: "x",
  name: "x.json",
  provider: "claude",
  disabled: false,
  unavailable: false,
  ...over,
});

const credentials = [
  cred({ id: "a", name: "a.json", nickname: "Personal", priority: 10, weight: 2 }),
  cred({ id: "b", name: "b.json", nickname: "Work", priority: 10 }),
  cred({ id: "c", name: "c.json", provider: "codex", nickname: "Main Codex", priority: 10 }),
  cred({ id: "d", name: "d.json", provider: "codex", nickname: "Team seat", priority: 0 }),
];

const base = (): RoutingDraft => draftFromServer({ strategy: "weighted-round-robin", session_affinity: false }, credentials);

describe("draftFromServer", () => {
  it("turns priorities into ranks, highest priority first", () => {
    const draft = base();
    expect(draft.accounts.map((a) => [a.id, a.rank])).toEqual([
      ["a", 1],
      ["b", 1],
      ["c", 1],
      ["d", 2],
    ]);
    expect(draft.accounts.find((a) => a.id === "b")?.weight).toBe(1); // default weight
  });
});

describe("computeShares", () => {
  it("splits by weight inside the top tier, per provider", () => {
    const shares = computeShares(base());
    expect(shares.get("a")?.share).toBeCloseTo(2 / 3);
    expect(shares.get("b")?.share).toBeCloseTo(1 / 3);
    expect(shares.get("c")).toEqual({ share: 1, role: "active" });
    expect(shares.get("d")).toEqual({ share: 0, role: "fallback" });
  });
  it("fill-first uses the first account by id; the rest wait", () => {
    const shares = computeShares({ ...base(), strategy: "fill-first" });
    expect(shares.get("a")).toEqual({ share: 1, role: "active" });
    expect(shares.get("b")).toEqual({ share: 0, role: "standby" });
  });
  it("round-robin splits evenly and ignores weights", () => {
    const shares = computeShares({ ...base(), strategy: "round-robin" });
    expect(shares.get("a")?.share).toBeCloseTo(0.5);
  });
  it("switched-off accounts get nothing and don't block their tier", () => {
    const draft = base();
    draft.accounts = draft.accounts.map((a) => (a.id === "c" ? { ...a, enabled: false } : a));
    const shares = computeShares(draft);
    expect(shares.get("c")?.role).toBe("off");
    expect(shares.get("d")).toEqual({ share: 1, role: "active" });
  });
});

describe("describeRouting", () => {
  it("explains splits and fallbacks in plain language", () => {
    expect(describeRouting(base())).toEqual([
      "Claude Code requests split 67 / 33 between Personal and Work.",
      "Codex requests use Main Codex until it can't serve, then Team seat.",
    ]);
  });
  it("covers even spreads and accounts that are all off", () => {
    const draft = { ...base(), strategy: "round-robin" as const };
    draft.accounts = draft.accounts.map((a) => (a.provider === "codex" ? { ...a, enabled: false } : a));
    expect(describeRouting(draft)).toEqual([
      "Claude Code requests are spread evenly across Personal and Work.",
      "No Codex account is switched on, so Codex requests can't be served.",
    ]);
  });
});

describe("presets and ordering", () => {
  it("primary + backup gives every account its own tier in the current order", () => {
    const draft = applyPreset(base(), "primary-backup");
    expect(draft.strategy).toBe("fill-first");
    expect(draft.accounts.map((a) => a.rank).sort()).toEqual([1, 2, 3, 4]);
  });
  it("spread evenly puts everyone in one tier", () => {
    const draft = applyPreset(base(), "spread");
    expect(new Set(draft.accounts.map((a) => a.rank))).toEqual(new Set([1]));
  });
  it("moveInOrder inserts before the target", () => {
    const draft = moveInOrder(applyPreset(base(), "primary-backup"), "d", "a");
    expect(draft.accounts.find((a) => a.id === "d")?.rank).toBe(1);
    expect(draft.accounts.find((a) => a.id === "a")?.rank).toBe(2);
  });
  it("setRank compacts gaps", () => {
    const draft = setRank(base(), "d", 7);
    expect(draft.accounts.find((a) => a.id === "d")?.rank).toBe(2);
  });
});

describe("diffRouting / countChanges", () => {
  it("is empty when nothing changed", () => {
    expect(diffRouting(base(), base())).toBeNull();
    expect(countChanges(base(), base())).toBe(0);
  });
  it("only sends weights when tiers didn't move", () => {
    const update = diffRouting(base(), setWeight(base(), "b", 3));
    expect(update).toEqual({ accounts: [{ name: "b.json", weight: 3 }] });
  });
  it("rewrites priorities as rank numbers when tiers change, skipping accounts already right", () => {
    const original = base();
    const draft = setRank(original, "d", 1); // Team seat joins the top tier
    const update = diffRouting(original, draft)!;
    // One tier now → every account's priority becomes 1.
    expect(update.accounts).toEqual([
      { name: "a.json", priority: 1 },
      { name: "b.json", priority: 1 },
      { name: "c.json", priority: 1 },
      { name: "d.json", priority: 1 },
    ]);
    expect(countChanges(original, draft)).toBe(1);
  });
  it("tracks strategy and session stickiness", () => {
    const draft = { ...applyPreset(base(), "spread"), sessionAffinity: true };
    const update = diffRouting(base(), draft)!;
    expect(update.strategy).toBe("round-robin");
    expect(update.session_affinity).toBe(true);
  });
});

const rule = (over: Partial<QuotaRule> = {}): QuotaRule => ({
  id: "r1",
  target: "provider",
  provider: "claude",
  window: "5h",
  min_left_percent: 30,
  resets_within_minutes: 30,
  multiplier: 3,
  ignore_priority: false,
  ...over,
});

const pct = (draft: RoutingDraft, boosts: Boosts) =>
  Object.fromEntries([...computeShares(draft, boosts)].map(([id, s]) => [id, s.role === "active" ? Math.round(s.share * 100) : s.role]));

describe("quota rule boosts", () => {
  it("multiplies a share under spread evenly", () => {
    const draft = { ...base(), strategy: "round-robin" as const };
    expect(pct(draft, new Map([["b", { multiplier: 3, ignorePriority: false }]]))).toMatchObject({ a: 25, b: 75 });
    expect(computeShares(draft, new Map([["b", { multiplier: 3, ignorePriority: false }]])).get("b")?.boosted).toBe(true);
  });

  it("multiplies the weight under custom split", () => {
    // a weight 2, b weight 1 ×4 → 2 : 4
    expect(pct(base(), new Map([["b", { multiplier: 4, ignorePriority: false }]]))).toMatchObject({ a: 33, b: 67 });
  });

  it("within its tier, a boosted backup stays a backup", () => {
    expect(pct(base(), new Map([["d", { multiplier: 3, ignorePriority: false }]]))).toMatchObject({ c: 100, d: "fallback" });
  });

  it("ignoring priority, a backup joins the top tier", () => {
    expect(pct({ ...base(), strategy: "round-robin" }, new Map([["d", { multiplier: 3, ignorePriority: true }]]))).toMatchObject({ c: 25, d: 75 });
  });

  it("primary + backup uses the boosted account first", () => {
    const draft = applyPreset(base(), "primary-backup");
    const shares = pct(draft, new Map([["d", { multiplier: 3, ignorePriority: true }]]));
    expect(shares).toMatchObject({ c: "standby", d: 100 });
    expect(describeRouting(draft, new Map([["d", { multiplier: 3, ignorePriority: true }]]))[1]).toBe(
      "Codex requests use Team seat until it can't serve, then Main Codex. Team seat is used first right now because of a quota rule.",
    );
  });

  it("ignores boosts for accounts that are switched off", () => {
    const draft = { ...base(), accounts: base().accounts.map((a) => (a.id === "b" ? { ...a, enabled: false } : a)) };
    expect(pct(draft, new Map([["b", { multiplier: 3, ignorePriority: false }]]))).toMatchObject({ a: 100, b: "off" });
  });

  it("names the boosted account in the summary", () => {
    const draft = { ...base(), strategy: "round-robin" as const };
    expect(describeRouting(draft, new Map([["b", { multiplier: 3, ignorePriority: false }]]))[0]).toBe(
      "Claude Code requests split 25 / 75 between Personal and Work. Work gets more right now because of a quota rule.",
    );
  });
});

describe("quota rules in the draft", () => {
  it("loads rules and sends the whole list only when it changed", () => {
    const original = draftFromServer({ strategy: "round-robin", session_affinity: true, quota_rules: [rule()] }, credentials);
    expect(original.rules).toHaveLength(1);
    expect(diffRouting(original, { ...original, rules: [rule()] })).toBeNull();
    const edited = { ...original, rules: [rule({ multiplier: 5 })] };
    expect(diffRouting(original, edited)).toEqual({ quota_rules: [rule({ multiplier: 5 })] });
    expect(countChanges(original, edited)).toBe(1);
  });

  it("counts added and removed rules, and drops fields the target doesn't use", () => {
    const original = draftFromServer({ strategy: "round-robin", session_affinity: true, quota_rules: [rule()] }, credentials);
    const draft = { ...original, rules: [rule({ id: "r2", target: "any" })] };
    expect(countChanges(original, draft)).toBe(2);
    const sent = diffRouting(original, draft)?.quota_rules?.[0];
    expect(sent).toMatchObject({ id: "r2", target: "any" });
    expect(sent).not.toHaveProperty("provider");
    expect(diffRouting(original, { ...original, rules: [] })).toEqual({ quota_rules: [] });
  });
});

describe("extra condition in the draft", () => {
  it("sends the extra condition and counts it as a change", () => {
    const original = draftFromServer({ strategy: "round-robin", session_affinity: true, quota_rules: [rule()] }, credentials);
    const draft = { ...original, rules: [rule({ also_window: "weekly", also_min_left_percent: 40 })] };
    expect(countChanges(original, draft)).toBe(1);
    expect(diffRouting(original, draft)?.quota_rules?.[0]).toMatchObject({ also_window: "weekly", also_min_left_percent: 40 });
    expect(diffRouting(original, { ...original, rules: [rule({ also_min_left_percent: 40 })] })).toBeNull();
  });
});

 describe("quota distribution", () => {
  it("keeps quota window changes in the routing draft and clears them for other presets", () => {
    const original = base();
    const draft = applyPreset(original, "quota");
    expect(draft.quotaWeightWindow).toBe("weekly");
    expect(draft.strategy).toBe("round-robin");
    expect(draft.accounts.every((a) => a.rank === 1)).toBe(true);
    expect(diffRouting(original, draft)?.quota_weight_window).toBe("weekly");
    expect(applyPreset(draft, "spread").quotaWeightWindow).toBe("");
    expect(diffRouting(draft, applyPreset(draft, "spread"))?.quota_weight_window).toBe("");
    expect(countChanges(draft, { ...draft, quotaWeightWindow: "both" })).toBe(1);
  });
  it("combines proportional quota shares with reset boosts", () => {
    const draft = { ...base(), strategy: "round-robin" as const, quotaWeightWindow: "5h" as const };
    const weights = { a: 8000, b: 4000, c: 5000 };
    let shares = computeShares(draft, undefined, weights);
    expect(shares.get("a")?.share).toBeCloseTo(2 / 3);
    expect(shares.get("b")?.share).toBeCloseTo(1 / 3);
    const boosts: Boosts = new Map([["b", { multiplier: 3, ignorePriority: false }]]);
    shares = computeShares(draft, boosts, weights);
    expect(shares.get("a")?.share).toBeCloseTo(0.4);
    expect(shares.get("b")?.share).toBeCloseTo(0.6);
    expect(shares.get("d")?.role).toBe("fallback");
  });
  it("falls back for incomplete pools and applies zero shares only when another account has quota", () => {
    const draft = { ...base(), strategy: "round-robin" as const, quotaWeightWindow: "both" as const };
    expect(computeShares(draft, undefined, { a: 8000 }).get("a")?.share).toBe(0.5);
    expect(computeShares(draft, undefined, { a: 0, b: 0 }).get("a")?.share).toBe(0.5);
    const shares = computeShares(draft, undefined, { a: 0, b: 4000 });
    expect(shares.get("a")?.share).toBe(0);
    expect(shares.get("a")?.role).toBe("standby");
    expect(shares.get("b")?.share).toBe(1);
  });
 });
