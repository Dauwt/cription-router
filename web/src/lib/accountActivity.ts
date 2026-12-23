import type { AccountActivity } from "./api";

/** Positive counts are live requests; zero means the account is in its recent-use grace period. */
export function accountActivityCounts(activity: AccountActivity, elapsedMs: number): Record<string, number> {
  const counts = { ...activity.by_credential };
  // Use elapsed time since observation so server/browser clock differences don't extend the grace period.
  const observed = Date.parse(activity.observed_at ?? "");
  if (!Number.isFinite(observed)) return counts;
  for (const [id, until] of Object.entries(activity.recent_by_credential ?? {})) {
    if (Date.parse(until) - observed > Math.max(0, elapsedMs) && counts[id] === undefined) counts[id] = 0;
  }
  return counts;
}
