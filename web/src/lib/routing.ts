import type { AccountAppearance } from "./appearance";
import type { Credential } from "./api";
import { accountName } from "./accounts";
import { getProvider } from "./providers";

// Routing model for the UI.
//
// The scheduler prefers HIGHER priority numbers and splits traffic inside the best tier that
// can serve a request. The UI shows ranks instead: rank 1 is the preferred tier. Ranks are
// converted back to priorities (highest rank number → priority 1) only when applying.

export type Strategy = "fill-first" | "round-robin" | "weighted-round-robin";
export type Preset = "primary-backup" | "spread" | "custom" | "quota";

export const presetStrategy: Record<Preset, Strategy> = {
  "primary-backup": "fill-first",
  spread: "round-robin",
  custom: "weighted-round-robin",
  quota: "round-robin",
};

export const presetTitles: Record<Preset, string> = {
  "primary-backup": "Primary + backup",
  spread: "Spread evenly",
  custom: "Custom split",
  quota: "Follow remaining quota",
};

export type QuotaWeightWindow = "" | "5h" | "weekly" | "both";

export function presetFor(strategy: Strategy, window?: QuotaWeightWindow): Preset {
  if (strategy === "round-robin" && window) return "quota";
  if (strategy === "fill-first") return "primary-backup";
  if (strategy === "weighted-round-robin") return "custom";
  return "spread";
}

export type DraftAccount = {
  appearance?: AccountAppearance;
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

export type RuleTarget = "any" | "provider" | "account";
export type RuleWindow = "5h" | "weekly" | "any";

/** A quota rule, in the API's shape. See rules.ts for wording and status. */
export type QuotaRule = {
  id: string;
  target: RuleTarget;
  provider?: string;
  /** Account id (credential id) when target is "account". */
  account?: string;
  window: RuleWindow;
  min_left_percent: number;
  resets_within_minutes: number;
  multiplier: number;
  ignore_priority: boolean;
  /** Optional extra condition: "and its weekly window has at least 40% left". */
  also_window?: "5h" | "weekly";
  also_min_left_percent?: number;
};

export type RoutingDraft = {
  strategy: Strategy;
  sessionAffinity: boolean;
  quotaWeightWindow?: QuotaWeightWindow;
  accounts: DraftAccount[];
  rules: QuotaRule[];
};

export type RoutingSettings = { strategy: string; session_affinity: boolean; quota_rules?: QuotaRule[]; quota_weight_window?: QuotaWeightWindow };

export function normalizeStrategy(value: string): Strategy {
  return value === "fill-first" || value === "weighted-round-robin" ? value : "round-robin";
}

/** Build the editable draft from what the router reports. */
export function draftFromServer(settings: RoutingSettings, credentials: Credential[]): RoutingDraft {
  const priorities = [...new Set(credentials.map((c) => c.priority ?? 0))].sort((a, b) => b - a);
  return {
    strategy: normalizeStrategy(settings.strategy),
    sessionAffinity: settings.session_affinity,
    quotaWeightWindow: settings.quota_weight_window ?? "",
    rules: settings.quota_rules ?? [],
    accounts: credentials.map((c) => ({
      id: c.id,
      file: c.name,
      provider: c.provider,
      label: accountName(c, credentials),
      appearance: c.appearance,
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
  draft = { ...draft, quotaWeightWindow: preset === "quota" ? draft.quotaWeightWindow || "weekly" : "" };
  if (preset === "primary-backup") {
    // An explicit order: every account gets its own tier, keeping the current order.
    const accounts = ordered(draft.accounts).map((a, index) => ({ ...a, rank: index + 1 }));
    return { ...draft, strategy, accounts };
  }
  if (preset === "spread" || preset === "quota") {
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

export type Share = {
  share: number;
  role: "active" | "standby" | "fallback" | "off";
  /** An active quota rule changes this account's share right now. */
  boosted?: boolean;
};

/** What the active quota rules do to one account right now (from the explain endpoint). */
export type Boost = { multiplier: number; ignorePriority: boolean };
export type Boosts = Map<string, Boost>;

/**
 * Share of each provider's requests per account, from the settings (temporary cooldowns
 * aside) and, when given, the quota rules active right now. Requests only go to accounts that
 * serve the requested model, which in practice means accounts of the same provider, so shares
 * are computed per provider.
 *
 * Rules match the scheduler (sdk/cliproxy/auth/quota_rules.go): a boosted account in the
 * serving tier, or one whose rule ignores priority, joins the pool. Spread evenly counts
 * every account as 1 and Custom split uses weights; a boost multiplies that. Primary + backup
 * uses the boosted account first.
 */
export function computeShares(draft: RoutingDraft, boosts?: Boosts, quotaWeights?: Record<string, number>): Map<string, Share> {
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
  const quotaEnabled = draft.strategy === "round-robin" && !!draft.quotaWeightWindow;
  for (const accounts of byProvider.values()) {
    if (((boosts && boosts.size > 0) || quotaEnabled) && applyDistribution(draft.strategy, accounts, boosts ?? new Map(), result, quotaEnabled ? quotaWeights ?? {} : undefined)) continue;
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

/** Compose normal distribution inputs and reset boosts inside the serving priority pool. */
function applyDistribution(strategy: Strategy, accounts: DraftAccount[], boosts: Boosts, result: Map<string, Share>, quotaWeights?: Record<string, number>): boolean {
  const top = Math.min(...accounts.map((a) => a.rank));
  const pool = ordered(
    accounts.filter((a) => {
      if (strategy === "weighted-round-robin" && a.weight <= 0) return false;
      return a.rank === top || boosts.get(a.id)?.ignorePriority === true;
    }),
  );
  if (quotaWeights === undefined && !pool.some((a) => boosts.has(a.id))) return false;
  const inPool = new Set(pool.map((a) => a.id));
  for (const account of accounts) {
    if (inPool.has(account.id)) continue;
    // Zero-weight accounts in the serving tier stay "next", like without rules.
    result.set(account.id, { share: 0, role: account.rank === top ? "standby" : "fallback" });
  }
  if (strategy === "fill-first") {
    const first = pool.filter((a) => boosts.has(a.id)).sort((a, b) => a.rank - b.rank)[0]!;
    for (const account of pool) {
      result.set(account.id, account === first ? { share: 1, role: "active", boosted: true } : { share: 0, role: "standby", boosted: boosts.has(account.id) });
    }
    return true;
  }
  const useQuota = quotaWeights !== undefined && pool.every((a) => quotaWeights[a.id] !== undefined) && pool.some((a) => quotaWeights[a.id]! > 0);
  const weightOf = (a: DraftAccount) => (useQuota ? quotaWeights[a.id]! : strategy === "weighted-round-robin" ? a.weight : 1) * (boosts.get(a.id)?.multiplier ?? 1);
  const total = pool.reduce((sum, a) => sum + weightOf(a), 0);
  for (const account of pool) {
    result.set(account.id, { share: weightOf(account) / total, role: weightOf(account) > 0 ? "active" : "standby", boosted: boosts.has(account.id) });
  }
  return true;
}

function list(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * One plain-language sentence per provider describing where its requests go. With boosts,
 * the sentence describes right now and names the accounts a quota rule is boosting.
 */
export function describeRouting(draft: RoutingDraft, boosts?: Boosts, quotaWeights?: Record<string, number>): string[] {
  const shares = computeShares(draft, boosts, quotaWeights);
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
    sentence += ".";
    const boosted = accounts.filter((a) => shares.get(a.id)?.boosted && (draft.strategy !== "fill-first" || shares.get(a.id)?.role === "active"));
    if (boosted.length > 0) {
      const names = list(boosted.map((a) => a.label));
      const effect = draft.strategy === "fill-first" ? "is used first" : boosted.length === 1 ? "gets more" : "get more";
      sentence += ` ${names} ${effect} right now because of a quota rule.`;
    }
    lines.push(sentence);
  }
  return lines;
}

// ---- Applying ---------------------------------------------------------------

export type RoutingUpdate = {
  strategy?: Strategy;
  quota_weight_window?: QuotaWeightWindow;
  session_affinity?: boolean;
  accounts?: Array<{ name: string; priority?: number; weight?: number }>;
  /** Replaces the whole rule list. */
  quota_rules?: QuotaRule[];
};

const ruleKeys: Array<keyof QuotaRule> = [
  "id",
  "target",
  "provider",
  "account",
  "window",
  "min_left_percent",
  "resets_within_minutes",
  "multiplier",
  "ignore_priority",
  "also_window",
  "also_min_left_percent",
];

/** A rule as compared and sent: provider/account only when the target uses them. */
export function normalizeRule(rule: QuotaRule): QuotaRule {
  const out: QuotaRule = { ...rule };
  if (rule.target !== "provider") delete out.provider;
  if (rule.target !== "account") delete out.account;
  if (!rule.also_window) {
    delete out.also_window;
    delete out.also_min_left_percent;
  }
  return out;
}

function sameRule(a: QuotaRule, b: QuotaRule): boolean {
  const x = normalizeRule(a);
  const y = normalizeRule(b);
  return ruleKeys.every((key) => x[key] === y[key]);
}

function rulesChanged(original: QuotaRule[], draft: QuotaRule[]): boolean {
  return original.length !== draft.length || original.some((rule, i) => !sameRule(rule, draft[i]!));
}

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
  if ((original.quotaWeightWindow ?? "") !== (draft.quotaWeightWindow ?? "")) update.quota_weight_window = draft.quotaWeightWindow ?? "";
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
  if (rulesChanged(original.rules, draft.rules)) update.quota_rules = draft.rules.map(normalizeRule);
  return Object.keys(update).length > 0 ? update : null;
}

/** How many settings differ, for the draft bar ("2 unsaved changes"). */
export function countChanges(original: RoutingDraft, draft: RoutingDraft): number {
  let count = 0;
  if ((original.quotaWeightWindow ?? "") !== (draft.quotaWeightWindow ?? "")) count++;
  if (original.strategy !== draft.strategy) count++;
  if (original.sessionAffinity !== draft.sessionAffinity) count++;
  const originalRanks = new Map(compactRanks(original.accounts).map((a) => [a.id, a]));
  for (const account of compactRanks(draft.accounts)) {
    const prev = originalRanks.get(account.id);
    if (!prev) continue;
    if (prev.rank !== account.rank || prev.weight !== account.weight) count++;
  }
  // Each added, removed or edited rule counts once.
  const before = new Map(original.rules.map((r) => [r.id, r]));
  const after = new Set(draft.rules.map((r) => r.id));
  for (const rule of draft.rules) {
    const prev = before.get(rule.id);
    if (!prev || !sameRule(prev, rule)) count++;
  }
  for (const rule of original.rules) if (!after.has(rule.id)) count++;
  if (count === 0 && rulesChanged(original.rules, draft.rules)) count++; // reordered only
  return count;
}

/** Provider-level explanation; request-time model eligibility may narrow this pool. */
export function describeQuotaDistribution(draft: RoutingDraft, boosts: Boosts, weights: Record<string, number> = {}): string[] {
  if (draft.strategy !== "round-robin" || !draft.quotaWeightWindow) return [];
  return [...new Set(draft.accounts.filter((a) => a.enabled).map((a) => a.provider))].map((provider) => {
    const accounts = draft.accounts.filter((a) => a.enabled && a.provider === provider);
    const top = Math.min(...accounts.map((a) => a.rank));
    const pool = accounts.filter((a) => a.rank === top || boosts.get(a.id)?.ignorePriority);
    const ready = pool.every((a) => weights[a.id] !== undefined) && pool.some((a) => weights[a.id]! > 0);
    const name = getProvider(provider).name;
    return ready
      ? `${name}: shares follow remaining ${draft.quotaWeightWindow === "both" ? "5-hour and weekly" : draft.quotaWeightWindow === "5h" ? "5-hour" : "weekly"} quota percentages.`
      : `${name}: equal-turn fallback before reset boosts. The pool has incomplete or outdated quota data, or no reported quota remaining.`;
  });
}
