import type { Credential } from "./api";
import { accountName } from "./accounts";
import { getProvider } from "./providers";

// Routing model for the UI.
//
// The scheduler prefers HIGHER priority numbers and splits traffic inside the best tier that
// can serve a request. The UI shows ranks instead: rank 1 is the preferred tier. Ranks are
// converted back to priorities (highest rank number → priority 1) only when applying.

export type Strategy = "fill-first" | "round-robin" | "weighted-round-robin";
export type Preset = "primary-backup" | "spread" | "custom";

export const presetStrategy: Record<Preset, Strategy> = {
  "primary-backup": "fill-first",
  spread: "round-robin",
  custom: "weighted-round-robin",
};

export const presetTitles: Record<Preset, string> = {
  "primary-backup": "Primary + backup",
  spread: "Spread evenly",
  custom: "Custom split",
};

export function presetFor(strategy: Strategy): Preset {
  if (strategy === "fill-first") return "primary-backup";
  if (strategy === "weighted-round-robin") return "custom";
  return "spread";
}

export type DraftAccount = {
  id: string;
  /** Auth file name, used to address the account in the API. */
  file: string;
  provider: string;
  label: string;
  rank: number;
  weight: number;
  enabled: boolean;
  /** Backend priority when loaded; used to avoid rewriting accounts that didn't move. */
  priority: number;
};

export type RoutingDraft = {
  strategy: Strategy;
  sessionAffinity: boolean;
  accounts: DraftAccount[];
};

export type RoutingSettings = { strategy: string; session_affinity: boolean };

export function normalizeStrategy(value: string): Strategy {
  return value === "fill-first" || value === "weighted-round-robin" ? value : "round-robin";
}

/** Build the editable draft from what the router reports. */
export function draftFromServer(settings: RoutingSettings, credentials: Credential[]): RoutingDraft {
  const priorities = [...new Set(credentials.map((c) => c.priority ?? 0))].sort((a, b) => b - a);
  return {
    strategy: normalizeStrategy(settings.strategy),
    sessionAffinity: settings.session_affinity,
    accounts: credentials.map((c) => ({
      id: c.id,
      file: c.name,
      provider: c.provider,
      label: accountName(c, credentials),
      rank: priorities.indexOf(c.priority ?? 0) + 1,
      weight: c.weight ?? 1,
      enabled: !c.disabled,
      priority: c.priority ?? 0,
    })),
  };
}

/** The account's rank as shown in the UI (1 = preferred), from backend priorities. */
export function rankOf(account: Credential, all: Credential[]): number {
  const priorities = [...new Set(all.map((c) => c.priority ?? 0))].sort((a, b) => b - a);
  return priorities.indexOf(account.priority ?? 0) + 1;
}

/** Renumber ranks to 1..n with no gaps, keeping their order. */
export function compactRanks(accounts: DraftAccount[]): DraftAccount[] {
  const ranks = [...new Set(accounts.map((a) => a.rank))].sort((a, b) => a - b);
  return accounts.map((a) => ({ ...a, rank: ranks.indexOf(a.rank) + 1 }));
}

/** Accounts in display order: by rank, then (like the scheduler inside a tier) by id. */
export function ordered(accounts: DraftAccount[]): DraftAccount[] {
  return [...accounts].sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function applyPreset(draft: RoutingDraft, preset: Preset): RoutingDraft {
  const strategy = presetStrategy[preset];
  if (preset === "primary-backup") {
    // An explicit order: every account gets its own tier, keeping the current order.
    const accounts = ordered(draft.accounts).map((a, index) => ({ ...a, rank: index + 1 }));
    return { ...draft, strategy, accounts };
  }
  if (preset === "spread") {
    return { ...draft, strategy, accounts: draft.accounts.map((a) => ({ ...a, rank: 1 })) };
  }
  return { ...draft, strategy };
}

/** Move an account to a tier (rank). Ranks past the last tier create a new tier. */
export function setRank(draft: RoutingDraft, id: string, rank: number): RoutingDraft {
  const accounts = draft.accounts.map((a) => (a.id === id ? { ...a, rank: Math.max(1, rank) } : a));
  return { ...draft, accounts: compactRanks(accounts) };
}

/** Primary + backup: put `id` directly before `beforeId` (or last), one account per tier. */
export function moveInOrder(draft: RoutingDraft, id: string, beforeId: string | null): RoutingDraft {
  const list = ordered(draft.accounts);
  const moving = list.find((a) => a.id === id);
  if (!moving) return draft;
  const rest = list.filter((a) => a.id !== id);
  const at = beforeId ? rest.findIndex((a) => a.id === beforeId) : rest.length;
  rest.splice(at < 0 ? rest.length : at, 0, moving);
  return { ...draft, accounts: rest.map((a, index) => ({ ...a, rank: index + 1 })) };
}

export function setWeight(draft: RoutingDraft, id: string, weight: number): RoutingDraft {
  return { ...draft, accounts: draft.accounts.map((a) => (a.id === id ? { ...a, weight } : a)) };
}

// ---- What the settings mean -------------------------------------------------

export type Share = { share: number; role: "active" | "standby" | "fallback" | "off" };

/**
 * Share of each provider's requests per account, from the settings alone (temporary
 * cooldowns aside). Requests only go to accounts that serve the requested model, which in
 * practice means accounts of the same provider, so shares are computed per provider.
 */
export function computeShares(draft: RoutingDraft): Map<string, Share> {
  const result = new Map<string, Share>();
  const byProvider = new Map<string, DraftAccount[]>();
  for (const account of draft.accounts) {
    if (!account.enabled) {
      result.set(account.id, { share: 0, role: "off" });
      continue;
    }
    const list = byProvider.get(account.provider) ?? [];
    list.push(account);
    byProvider.set(account.provider, list);
  }
  for (const accounts of byProvider.values()) {
    const top = Math.min(...accounts.map((a) => a.rank));
    const tier = ordered(accounts.filter((a) => a.rank === top));
    for (const account of accounts) {
      if (account.rank !== top) result.set(account.id, { share: 0, role: "fallback" });
    }
    if (draft.strategy === "fill-first") {
      tier.forEach((account, index) => result.set(account.id, index === 0 ? { share: 1, role: "active" } : { share: 0, role: "standby" }));
    } else if (draft.strategy === "weighted-round-robin") {
      const total = tier.reduce((sum, a) => sum + Math.max(0, a.weight), 0);
      for (const account of tier) {
        const share = total > 0 ? Math.max(0, account.weight) / total : 0;
        result.set(account.id, { share, role: share > 0 ? "active" : "standby" });
      }
    } else {
      for (const account of tier) result.set(account.id, { share: 1 / tier.length, role: "active" });
    }
  }
  return result;
}

function list(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** One plain-language sentence per provider describing where its requests go. */
export function describeRouting(draft: RoutingDraft): string[] {
  const shares = computeShares(draft);
  const providers = [...new Set(ordered(draft.accounts).map((a) => a.provider))];
  const lines: string[] = [];
  for (const provider of providers) {
    const name = getProvider(provider).name;
    const accounts = ordered(draft.accounts.filter((a) => a.provider === provider && a.enabled));
    if (accounts.length === 0) {
      lines.push(`No ${name} account is switched on, so ${name} requests can't be served.`);
      continue;
    }
    const active = accounts.filter((a) => shares.get(a.id)?.role === "active");
    const standby = accounts.filter((a) => shares.get(a.id)?.role === "standby");
    const fallback = accounts.filter((a) => shares.get(a.id)?.role === "fallback");
    const next = [...standby, ...fallback];

    let sentence: string;
    if (active.length === 0) {
      sentence = `${name} requests have no account with a weight above 0`;
    } else if (active.length === 1) {
      sentence = next.length > 0 ? `${name} requests use ${active[0]!.label} until it can't serve` : `${name} requests all go to ${active[0]!.label}`;
    } else {
      const parts = active.map((a) => Math.round((shares.get(a.id)?.share ?? 0) * 100));
      const even = parts.every((p) => p === parts[0]);
      sentence = even
        ? `${name} requests are spread evenly across ${list(active.map((a) => a.label))}`
        : `${name} requests split ${parts.join(" / ")} between ${list(active.map((a) => a.label))}`;
    }
    if (next.length > 0) {
      sentence += active.length === 1 ? `, then ${list(next.map((a) => a.label))}` : `; ${list(next.map((a) => a.label))} ${next.length === 1 ? "is" : "are"} the backup`;
    }
    lines.push(`${sentence}.`);
  }
  return lines;
}

// ---- Applying ---------------------------------------------------------------

export type RoutingUpdate = {
  strategy?: Strategy;
  session_affinity?: boolean;
  accounts?: Array<{ name: string; priority?: number; weight?: number }>;
};

/** Backend priority for a rank: rank 1 gets the highest number. */
export function priorityForRank(rank: number, maxRank: number): number {
  return maxRank - rank + 1;
}

function rankSignature(accounts: DraftAccount[]): string {
  return ordered(compactRanks(accounts))
    .map((a) => `${a.id}:${a.rank}`)
    .join("|");
}

/** The minimal update that turns `original` into `draft`, or null when nothing changed. */
export function diffRouting(original: RoutingDraft, draft: RoutingDraft): RoutingUpdate | null {
  const update: RoutingUpdate = {};
  if (original.strategy !== draft.strategy) update.strategy = draft.strategy;
  if (original.sessionAffinity !== draft.sessionAffinity) update.session_affinity = draft.sessionAffinity;

  const tiersChanged = rankSignature(original.accounts) !== rankSignature(draft.accounts);
  const maxRank = Math.max(1, ...draft.accounts.map((a) => a.rank));
  const before = new Map(original.accounts.map((a) => [a.id, a]));
  const changes: NonNullable<RoutingUpdate["accounts"]> = [];
  for (const account of draft.accounts) {
    const prev = before.get(account.id);
    const change: { name: string; priority?: number; weight?: number } = { name: account.file };
    if (tiersChanged) {
      const priority = priorityForRank(account.rank, maxRank);
      if (priority !== account.priority) change.priority = priority;
    }
    if (prev && prev.weight !== account.weight) change.weight = account.weight;
    if (change.priority !== undefined || change.weight !== undefined) changes.push(change);
  }
  if (changes.length > 0) update.accounts = changes;
  return Object.keys(update).length > 0 ? update : null;
}

/** How many settings differ, for the draft bar ("2 unsaved changes"). */
export function countChanges(original: RoutingDraft, draft: RoutingDraft): number {
  let count = 0;
  if (original.strategy !== draft.strategy) count++;
  if (original.sessionAffinity !== draft.sessionAffinity) count++;
  const originalRanks = new Map(compactRanks(original.accounts).map((a) => [a.id, a]));
  for (const account of compactRanks(draft.accounts)) {
    const prev = originalRanks.get(account.id);
    if (!prev) continue;
    if (prev.rank !== account.rank || prev.weight !== account.weight) count++;
  }
  return count;
}
