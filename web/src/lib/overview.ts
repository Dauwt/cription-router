import type { AccountQuota, Credential, UsageHistory } from "./api";
import { accountName, readiness } from "./accounts";
import { parseDate } from "./format";
import { mainWindows, remaining } from "./quota";
import { LOW_QUOTA } from "../components/ui/meters";

// What the Overview says. Pure functions over the data the other pages already load.

export type AttentionKind = "reconnect" | "verify" | "cooling" | "low_quota" | "provider";

export type AttentionItem = {
  account: Credential;
  name: string;
  kind: AttentionKind;
  title: string;
  detail: string;
  /** For "verify": the provider's verification page. */
  url?: string;
  /** For "low_quota": when the tightest window resets. */
  resetsAt?: Date;
  /** Lower sorts first: things the user must act on before things that resolve themselves. */
  severity: number;
  /** The account can't serve requests right now (as opposed to a warning). */
  blocking: boolean;
};

const severity: Record<AttentionKind, number> = { reconnect: 0, verify: 1, low_quota: 2, provider: 3, cooling: 4 };

/**
 * Accounts that need the user, most urgent first. Switched-off accounts are left out:
 * they don't receive traffic, so their problems don't affect routing.
 */
export function attentionItems(accounts: Credential[], quotas: Map<string, AccountQuota>): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const account of accounts) {
    if (account.disabled) continue;
    const name = accountName(account, accounts);
    const quota = quotas.get(account.id);
    const add = (kind: AttentionKind, title: string, detail: string, extra: { url?: string; resetsAt?: Date; blocking?: boolean } = {}) =>
      items.push({ account, name, kind, title, detail, severity: severity[kind], blocking: kind !== "low_quota", ...extra });

    const state = readiness(account, quota);
    if (state.kind === "reconnect") {
      add("reconnect", "Needs to sign in again", "It won't receive traffic until it's reconnected.");
      continue;
    }
    if (quota?.error?.kind === "verify") {
      add("verify", "Provider wants verification", quota.error.message, { url: quota.error.url });
      continue;
    }
    if (state.kind && state.kind !== "cooling") {
      add(state.kind === "quota" ? "low_quota" : "provider", state.label, state.detail ?? "", { blocking: true });
      continue;
    }
    const { fiveHour, weekly } = mainWindows(quota);
    const low = [fiveHour, weekly]
      .filter((w) => w !== undefined)
      .map((w) => ({ w, left: remaining(w) }))
      .filter((x): x is { w: NonNullable<typeof x.w>; left: number } => x.left !== null && x.left > 0 && x.left < LOW_QUOTA)
      .sort((a, b) => a.left - b.left)[0];
    if (low) {
      const label = low.w.label.toLowerCase();
      add("low_quota", low.left <= 0 ? `Out of ${label} quota` : `Almost out of ${label} quota`, `${Math.round(low.left * 100)}% left`, {
        resetsAt: parseDate(low.w.resets_at) ?? undefined,
        blocking: low.left <= 0,
      });
      continue;
    }
    if (account.unavailable) {
      add("cooling", "Cooling down", account.status_message || "Temporarily skipped after errors from the provider.");
    }
  }
  return items.sort((a, b) => a.severity - b.severity || a.name.localeCompare(b.name));
}

export type Headline = { lead: string; emphasis: string; tail: string; tone: "ok" | "warn" | "danger" };

/** The serif sentence at the top of the Overview. */
export function headline(accounts: Credential[], items: AttentionItem[]): Headline {
  const active = accounts.filter((a) => !a.disabled);
  const blocked = new Set(items.filter((i) => i.blocking).map((i) => i.account.id));
  const serving = active.filter((a) => !blocked.has(a.id));
  if (active.length === 0) return { lead: "Every account is", emphasis: "switched off", tail: ".", tone: "danger" };
  if (serving.length === 0) return { lead: "No account can", emphasis: "serve traffic", tail: " right now.", tone: "danger" };
  if (items.length === 0) return { lead: "Everything's", emphasis: "running", tail: ".", tone: "ok" };
  const n = new Set(items.map((i) => i.account.id)).size;
  return { lead: `${n} ${n === 1 ? "account needs" : "accounts need"}`, emphasis: "attention", tail: ".", tone: "warn" };
}

/** Share of requests per account over a history, for the Overview's account list. */
export function trafficShares(history: UsageHistory | undefined): Map<string, number> {
  const shares = new Map<string, number>();
  if (!history) return shares;
  const total = history.accounts.reduce((sum, a) => sum + a.total.r, 0);
  for (const account of history.accounts) shares.set(account.auth_id, total > 0 ? account.total.r / total : 0);
  return shares;
}

/** The few accounts worth showing first: switched on, busiest first, then by name. */
export function topAccounts(accounts: Credential[], shares: Map<string, number>, limit: number): Credential[] {
  return [...accounts]
    .sort(
      (a, b) =>
        Number(a.disabled) - Number(b.disabled) ||
        (shares.get(b.id) ?? 0) - (shares.get(a.id) ?? 0) ||
        accountName(a, accounts).localeCompare(accountName(b, accounts)),
    )
    .slice(0, limit);
}
