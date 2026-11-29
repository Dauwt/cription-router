import type { AccountQuota, Credential } from "./api";
import { getProvider } from "./providers";
import type { Tone } from "../components/ui";

/**
 * The name shown for an account. Never the email or the auth file name (which usually
 * contains the email): people stream and share their screens.
 * Falls back to "<Provider> <n>" numbered in connection order within the provider.
 * (The backend's `label` is not used: it falls back to the email.)
 */
export function accountName(account: Credential, all: Credential[]): string {
  const nickname = account.nickname?.trim();
  if (nickname) return nickname;
  const sameProvider = all
    .filter((other) => other.provider === account.provider)
    .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id));
  const index = sameProvider.findIndex((other) => other.id === account.id);
  return `${getProvider(account.provider).name} ${index + 1}`;
}

export type Readiness = {
  label: string;
  tone: Tone;
  detail?: string;
  kind?: "reconnect" | "quota" | "rate_limit" | "forbidden" | "provider" | "cooling";
};

/** Classify provider failures separately from OAuth failures. status=error covers both. */
export function readiness(account: Credential, quota?: AccountQuota, now = Date.now()): Readiness {
  if (account.disabled) return { label: "Off", tone: "idle" };
  const activeError = account.status === "error" || account.unavailable;
  const error = account.last_error ?? account.refresh_error;
  const message = error?.message || account.status_message;
  const signal = `${error?.code ?? ""} ${message ?? ""}`.toLowerCase();
  if (needsSignIn(account) || quota?.error?.kind === "reconnect" ||
      (activeError && (error?.http_status === 401 || /invalid_grant|refresh_token_(?:expired|revoked|reused)|token expired|invalid authentication/.test(signal)))) {
    return { label: "Needs reconnecting", tone: "danger", kind: "reconnect", detail: account.refresh_error?.message || message || quota?.error?.message };
  }
  // Old snapshots and windows whose reset has passed cannot identify the current limit.
  const observed = quota?.observed_at ? Date.parse(quota.observed_at) : NaN;
  const fresh = Number.isFinite(observed) && now - observed < 5 * 60_000;
  const exhausted = !quota?.error && fresh ? quota?.windows.filter((w) =>
    w.used_percent !== null && w.used_percent >= 100 && (!w.resets_at || Date.parse(w.resets_at) > now)) ?? [] : [];
  if (exhausted.length > 0) {
    const windows = exhausted.map((w) => w.kind === "5h" ? "rolling 5-hour" : w.label.toLowerCase()).join(" and ");
    const resets = exhausted.filter((w) => w.resets_at).map((w) => `${w.label}: ${new Date(w.resets_at!).toLocaleString()}`);
    return { label: `Out of ${windows} quota`, tone: "warn", kind: "quota", detail: resets.length ? `Quota resets ${resets.join("; ")}.` : "Wait for the provider to reset this quota." };
  }
  if (activeError && (account.quota_blocked || /quota[_ ](?:exceeded|exhausted)|usage[_ ]limit|insufficient_quota|out of quota|credit balance/.test(signal))) {
    return { label: "Out of quota", tone: "warn", kind: "quota", detail: quota?.error
      ? `Couldn't check which quota window is exhausted: ${quota.error.message}`
      : "The provider rejected this account's quota. No exhausted window has been confirmed by the quota check yet." };
  }
  if (activeError && (error?.http_status === 429 || /rate[_ ]limit|too many requests/.test(signal))) {
    return { label: "Rate limited", tone: "warn", kind: "rate_limit", detail: "The provider is limiting requests. No exhausted quota window has been confirmed." };
  }
  if ((activeError && error?.http_status === 403) || quota?.error?.kind === "forbidden") {
    return { label: "Access denied", tone: "danger", kind: "forbidden", detail: quota?.error?.message || message || "The provider denied this request. Check account permissions or provider restrictions." };
  }
  if (account.status === "pending" || account.status === "refreshing") return { label: "Refreshing", tone: "idle" };
  if (account.status === "error") return { label: "Provider request failed", tone: "warn", kind: "provider", detail: message || "The provider returned an error. A new sign-in has not been requested." };
  if (account.unavailable) return { label: "Cooling down", tone: "warn", kind: "cooling", detail: message };
  return { label: "Ready", tone: "ok" };
}

/** Group accounts by provider, providers in a stable, readable order. */
export function groupByProvider(accounts: Credential[]): Array<[string, Credential[]]> {
  const groups = new Map<string, Credential[]>();
  for (const account of accounts) {
    const list = groups.get(account.provider) ?? [];
    list.push(account);
    groups.set(account.provider, list);
  }
  return [...groups.entries()].sort(([a], [b]) => getProvider(a).name.localeCompare(getProvider(b).name));
}

/** Default nickname for a newly connected account: "<Provider> <n>", unique among current names. */
export function nextAutoName(provider: string, all: Credential[]): string {
  const base = getProvider(provider).name;
  const taken = new Set(all.map((account) => accountName(account, all).toLowerCase()));
  let n = all.filter((account) => account.provider === provider).length + 1;
  while (taken.has(`${base} ${n}`.toLowerCase())) n++;
  return `${base} ${n}`;
}

const planNames: Record<string, string> = {
  free: "Free",
  plus: "Plus",
  pro: "Pro",
  team: "Team",
  business: "Business",
  enterprise: "Enterprise",
  edu: "Edu",
};

/** Subscription plan, when the provider exposes it (today: Codex via its id_token). */
export function planLabel(account: Credential): string | null {
  const raw = account.id_token?.plan_type?.trim().toLowerCase();
  if (!raw) return null;
  return planNames[raw] ?? raw.charAt(0).toUpperCase() + raw.slice(1);
}

/** Successes and failures over the backend's recent window (about the last 3 hours). */
export function recentCounts(account: Credential): { ok: number; failed: number } {
  let ok = 0;
  let failed = 0;
  for (const bucket of account.recent_requests ?? []) {
    ok += bucket.success;
    failed += bucket.failed;
  }
  return { ok, failed };
}

/** Whether the provider says this account must sign in again. */
export function needsSignIn(account: Credential): boolean {
  return Boolean(account.requires_sign_in) || account.next_action === "sign_in";
}

/**
 * After a login finishes, find the account it created. The backend only reports `auth_id`
 * for some providers, so otherwise compare against the ids that existed before the login.
 */
export function findConnectedAccount(before: Set<string>, after: Credential[], authID?: string): Credential | null {
  if (authID) {
    const match = after.find((account) => account.id === authID || account.name === authID);
    if (match) return match;
  }
  const fresh = after.filter((account) => !before.has(account.id));
  if (fresh.length === 0) return null;
  return fresh.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))[0] ?? null;
}
