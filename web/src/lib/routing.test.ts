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
