import type { Credential } from "./api";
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

export type Readiness = { label: string; tone: Tone; detail?: string };

export function readiness(account: Credential): Readiness {
  if (account.disabled) return { label: "Off", tone: "idle" };
  // Persistent auth failures are reported as unavailable *and* status=error: they need a reconnect, not a wait.
  if (account.status === "error" || needsSignIn(account)) {
    return { label: "Needs reconnecting", tone: "danger", detail: account.refresh_error?.message || account.status_message };
  }
  if (account.status === "pending" || account.status === "refreshing") return { label: "Refreshing", tone: "idle" };
  if (account.unavailable) return { label: "Cooling down", tone: "warn", detail: account.status_message };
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
