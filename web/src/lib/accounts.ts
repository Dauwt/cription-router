import type { Credential } from "./api";
import { getProvider } from "./providers";
import type { Tone } from "../components/ui";

/**
 * The name shown for an account. Never the email or the auth file name (which usually
 * contains the email): people stream and share their screens.
 * Falls back to "<Provider> <n>" numbered in connection order within the provider.
 */
export function accountName(account: Credential, all: Credential[]): string {
  const nickname = account.label?.trim();
  if (nickname && !nickname.includes("@")) return nickname;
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
  if (account.status === "error") return { label: "Needs reconnecting", tone: "danger", detail: account.status_message };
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
