import { formatDuration, parseDate } from "./format";
import { getProvider } from "./providers";
import type { Boosts, DraftAccount, QuotaRule, RuleWindow, Strategy } from "./routing";

// Quota rules: wording, options and "is it active right now" for the Routing page.
// The scheduler evaluates rules on the server; the explain endpoint reports the result.

// ---- Explain endpoint ---------------------------------------------------------

export type RuleReason =
  | "active"
  | "no_data"
  | "stale"
  | "reset_passed"
  | "not_enough_left"
  | "resets_later"
  | "account_unavailable"
  | "also_not_enough_left"
  | "also_no_data"
  | "also_stale";

export type RuleEvaluation = {
  rule_id: string;
  auth_id: string;
  active: boolean;
  reason: RuleReason;
  window?: "5h" | "weekly";
  left_percent?: number;
  /** What's left in the rule's extra-condition window. */
  also_left_percent?: number;
  resets_at?: string;
  observed_at?: string;
};

export type RulesExplanation = {
  quota_weights?: Record<string, number>;
  at: string;
  rules: Array<{ rule_id: string; active: boolean; accounts: RuleEvaluation[] }>;
  boosts: Array<{ auth_id: string; multiplier: number; ignore_priority: boolean; rule_ids: string[] }>;
};

export function boostsFrom(explanation: RulesExplanation | undefined): Boosts {
  return new Map((explanation?.boosts ?? []).map((b) => [b.auth_id, { multiplier: b.multiplier, ignorePriority: b.ignore_priority }]));
}

// ---- Options ------------------------------------------------------------------

export const multiplierOptions = [2, 3, 4, 5, 6, 8, 10];
export const leftOptions = Array.from({ length: 20 }, (_, i) => (i + 1) * 5);
export const withinOptions = [15, 30, 45, 60, 90, 120, 180, 240, 360, 720, 1440, 2880];

export function formatWithin(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes % 1440 === 0) return minutes === 1440 ? "1 day" : `${minutes / 1440} days`;
  if (minutes % 60 === 0) return `${minutes / 60} h`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const windowLabels: Record<RuleWindow, string> = { "5h": "its 5-hour window", weekly: "its weekly window", any: "any window" };

/** The other window, used as the default for a rule's extra condition. */
export function otherWindow(window: RuleWindow): "5h" | "weekly" {
  return window === "weekly" ? "5h" : "weekly";
}

/** Add or update the extra condition, keeping it on a different window than the main one. */
export function withAlso(rule: QuotaRule, also: { window?: "5h" | "weekly"; min?: number } | null): QuotaRule {
  if (also === null) {
    const { also_window: _w, also_min_left_percent: _m, ...rest } = rule;
    return rest;
  }
  return { ...rule, also_window: also.window ?? rule.also_window ?? otherWindow(rule.window), also_min_left_percent: also.min ?? rule.also_min_left_percent ?? 40 };
}

/** Change the main window; an extra condition on the same window moves to the other one. */
export function withWindow(rule: QuotaRule, window: RuleWindow): QuotaRule {
  const next = { ...rule, window };
  if (next.also_window && next.also_window === window) next.also_window = otherWindow(window);
  return next;
}

export const alsoWindowLabels = { "5h": "its 5-hour window", weekly: "its weekly window" } as const;

export function scopeLabel(ignorePriority: boolean): string {
  return ignorePriority ? "even above its priority" : "within its priority";
}

/** New rules start from the agreed example, aimed at the first connected provider. */
export function newRule(accounts: DraftAccount[], existing: QuotaRule[], random: () => number = Math.random): QuotaRule {
  const provider = accounts[0]?.provider;
  let id = "";
  do id = `r${Math.floor(random() * 36 ** 6).toString(36)}`;
  while (existing.some((r) => r.id === id));
  return {
    id,
    target: provider ? "provider" : "any",
    ...(provider ? { provider } : {}),
    window: "5h",
    min_left_percent: 30,
    resets_within_minutes: 30,
    multiplier: 3,
    ignore_priority: false,
  };
}

// ---- Wording ------------------------------------------------------------------

export type TargetOption = { key: string; label: string; provider?: string; rule: Pick<QuotaRule, "target" | "provider" | "account"> };

/** Target choices: any account, any account of each connected provider, then each account. */
export function targetOptions(accounts: DraftAccount[]): TargetOption[] {
  const providers = [...new Set(accounts.map((a) => a.provider))];
  return [
    { key: "any", label: "any account", rule: { target: "any" } },
    ...providers.map((p) => ({ key: `provider:${p}`, label: `any ${getProvider(p).name} account`, provider: p, rule: { target: "provider" as const, provider: p } })),
    ...accounts.map((a) => ({ key: `account:${a.id}`, label: a.label, provider: a.provider, rule: { target: "account" as const, account: a.id } })),
  ];
}

export function targetKey(rule: QuotaRule): string {
  if (rule.target === "provider") return `provider:${rule.provider}`;
  if (rule.target === "account") return `account:${rule.account}`;
  return "any";
}

export function targetLabel(rule: QuotaRule, accounts: DraftAccount[]): string {
  if (rule.target === "any") return "any account";
  if (rule.target === "provider") return `any ${getProvider(rule.provider ?? "").name} account`;
  return accounts.find((a) => a.id === rule.account)?.label ?? "a removed account";
}

/** Accounts a rule applies to. */
export function ruleAccounts(rule: QuotaRule, accounts: DraftAccount[]): DraftAccount[] {
  if (rule.target === "any") return accounts;
  if (rule.target === "provider") return accounts.filter((a) => a.provider === rule.provider);
  return accounts.filter((a) => a.id === rule.account);
}

/** The rule as one sentence (used for accessible labels and confirmations). */
export function ruleSentence(rule: QuotaRule, strategy: Strategy, accounts: DraftAccount[]): string {
  const effect = strategy === "fill-first" ? "use it first" : `give it ${rule.multiplier}× its share`;
  const also = rule.also_window ? `, and ${alsoWindowLabels[rule.also_window]} has at least ${rule.also_min_left_percent}% left` : "";
  return `When ${targetLabel(rule, accounts)} has at least ${rule.min_left_percent}% left in ${windowLabels[rule.window]} and that window resets within ${formatWithin(rule.resets_within_minutes)}${also}, ${effect}, ${scopeLabel(rule.ignore_priority)}.`;
}

// ---- Status -------------------------------------------------------------------

export type RuleStatus = { tone: "active" | "idle" | "missing"; text: string };

const windowNames = { "5h": "5-hour", weekly: "weekly" } as const;

/**
 * "Active now · Work resets in 18 m with 62% left", or why not: the account closest to
 * qualifying, or what's missing. Draft rules that haven't been checked yet say so.
 */
export function ruleStatus(
  rule: QuotaRule,
  explanation: RulesExplanation | undefined,
  accounts: DraftAccount[],
  now: number,
): RuleStatus {
  const targeted = ruleAccounts(rule, accounts);
  if (rule.target === "account" && targeted.length === 0) return { tone: "missing", text: "Not active · the account was removed" };
  const on = targeted.filter((a) => a.enabled);
  if (on.length === 0) return { tone: "idle", text: targeted.length > 0 ? "Not active · no matching account is switched on" : "Not active · no connected account matches" };
  const entry = explanation?.rules.find((r) => r.rule_id === rule.id);
  if (!entry) return { tone: "idle", text: "Checking quota…" };
  const label = (id: string) => accounts.find((a) => a.id === id)?.label ?? "An account";
  const evals = entry.accounts.filter((e) => on.some((a) => a.id === e.auth_id));
  const until = (e: RuleEvaluation) => {
    const at = parseDate(e.resets_at);
    return at ? formatDuration(at.getTime() - now) : "";
  };
  const left = (e: RuleEvaluation) => `${Math.round(e.left_percent ?? 0)}%`;
  const which = (e: RuleEvaluation) => (rule.window === "any" && e.window ? ` ${windowNames[e.window]}` : "");

  const active = evals.filter((e) => e.active);
  if (active.length > 0) {
    const first = active.sort((a, b) => (parseDate(a.resets_at)?.getTime() ?? 0) - (parseDate(b.resets_at)?.getTime() ?? 0))[0]!;
    const more = active.length > 1 ? ` (+${active.length - 1} more)` : "";
    const also = rule.also_window && first.also_left_percent !== undefined ? `; ${windowNames[rule.also_window]} has ${Math.round(first.also_left_percent)}%` : "";
    return { tone: "active", text: `Active now · ${label(first.auth_id)}${which(first)} resets in ${until(first)} with ${left(first)} left${also}${more}` };
  }

  // Not active: explain using the account closest to qualifying.
  const order: RuleReason[] = [
    "also_not_enough_left",
    "resets_later",
    "not_enough_left",
    "account_unavailable",
    "also_stale",
    "also_no_data",
    "stale",
    "reset_passed",
    "no_data",
  ];
  const best = [...evals].sort((a, b) => {
    const byReason = order.indexOf(a.reason) - order.indexOf(b.reason);
    if (byReason !== 0) return byReason;
    return (parseDate(a.resets_at)?.getTime() ?? Infinity) - (parseDate(b.resets_at)?.getTime() ?? Infinity);
  })[0];
  if (!best) return { tone: "missing", text: "Not active · no quota reported yet" };
  const name = label(best.auth_id);
  switch (best.reason) {
    case "resets_later":
      return { tone: "idle", text: `Not active now · ${name}${which(best)} resets in ${until(best)}` };
    case "not_enough_left":
      return { tone: "idle", text: `Not active now · ${name} has ${left(best)} left${which(best) ? ` in its${which(best)} window` : ""}` };
    case "also_not_enough_left":
      return {
        tone: "idle",
        text: `Not active now · ${name}'s ${windowNames[rule.also_window ?? "weekly"]} window has ${Math.round(best.also_left_percent ?? 0)}% left (needs ${rule.also_min_left_percent}%)`,
      };
    case "also_stale":
      return { tone: "missing", text: `Not active · ${name}'s ${windowNames[rule.also_window ?? "weekly"]} quota is out of date` };
    case "also_no_data":
      return { tone: "missing", text: `Not active · no ${windowNames[rule.also_window ?? "weekly"]} quota reported for ${name}` };
    case "account_unavailable":
      return { tone: "idle", text: `Not active now · ${name} would qualify but can't serve right now` };
    case "stale":
      return { tone: "missing", text: `Not active · ${name}'s quota is out of date` };
    case "reset_passed":
      return { tone: "missing", text: `Not active · waiting for ${name}'s quota after its reset` };
    default: {
      const account = accounts.find((a) => a.id === best.auth_id);
      const provider = account ? getProvider(account.provider).name : "The provider";
      return { tone: "missing", text: `Not active · ${provider} hasn't reported quota for ${name}` };
    }
  }
}
