import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { accountActivityCounts } from "./accountActivity";
import { needsSignIn } from "./accounts";
import { normalizeUsageCounts } from "./activity";
import { api, endpoints, type AccountActivity, type AccountQuota, type Credential, type CredentialList, type ModelsRefresh, type QuotaList, type ServerInfo, type UsageHistory } from "./api";

export const queryKeys = {
  accountActivity: ["account-activity"] as const,
  credentials: ["credentials"] as const,
  credentialModels: ["credential-models"] as const,
  serverInfo: ["server-info"] as const,
  quota: ["quota"] as const,
};

/** All connected accounts. Shared by the sidebar badge and the pages, so it's fetched once. */
export function useCredentials() {
  return useQuery({
    queryKey: queryKeys.credentials,
    queryFn: () => api<CredentialList>(endpoints.credentials),
    refetchInterval: 15_000,
  });
}

export function useServerInfo() {
  return useQuery({
    queryKey: queryKeys.serverInfo,
    queryFn: () => api<ServerInfo>(endpoints.serverInfo),
    staleTime: 60_000,
  });
}

/** Accounts that are switched on but can't currently serve traffic. */
export function needsAttention(account: Credential): boolean {
  return !account.disabled && (account.status === "error" || account.unavailable || needsSignIn(account));
}

/**
 * Quota for every account. The router fetches from providers itself and caches for 5 minutes,
 * so polling every minute is cheap.
 */
export function useQuota() {
  return useQuery({
    queryKey: queryKeys.quota,
    queryFn: () => api<QuotaList>(endpoints.quota),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export function quotaByAccount(list: QuotaList | undefined): Map<string, AccountQuota> {
  return new Map((list?.accounts ?? []).map((q) => [q.auth_id, q]));
}

/** Ask the router to re-read quota now (all accounts, or the named ones). */
export function useRefreshQuota() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (names?: string[]) => api<QuotaList>(endpoints.quotaRefresh, { method: "POST", body: names ? { names } : {} }),
    onSuccess: (data) => queryClient.setQueryData(queryKeys.quota, data),
  });
}

/** Ask the router to reload the model lists of every enabled account of a provider. */
export function useRefreshModels(provider: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api<ModelsRefresh>(endpoints.modelsRefresh, { method: "POST", body: { provider } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.credentialModels }),
  });
}

/** Current time, re-rendering every `intervalMs` so countdowns stay live. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export type UsageRange = UsageHistory["range"];

/** Per-account request and token history. Day buckets follow the browser's local midnight. */
export function useUsageHistory(range: UsageRange) {
  return useQuery({
    queryKey: ["usage-history", range],
    queryFn: async () =>
      normalizeUsageHistory(await api<UsageHistory>(`${endpoints.usageHistory}?range=${range}&utc_offset_minutes=${-new Date().getTimezoneOffset()}`)),
    refetchInterval: range === "24h" ? 60_000 : 5 * 60_000,
    placeholderData: (previous) => previous,
  });
}

/** Older routers send null instead of empty lists when there's no history yet. */
export function normalizeUsageHistory(history: UsageHistory): UsageHistory {
  return {
    ...history,
    buckets: history.buckets ?? [],
    accounts: (history.accounts ?? []).map((a) => ({ ...a, total: normalizeUsageCounts(a.total), buckets: (a.buckets ?? []).map(normalizeUsageCounts) })),
  };
}

/** One shared poll per visible page; never keep showing stale activity as live. */
export function useAccountActivity() {
  const query = useQuery({
    queryKey: queryKeys.accountActivity,
    queryFn: () => api<AccountActivity>(endpoints.accountActivity),
    refetchInterval: 1_000,
    staleTime: 500,
    retry: false,
  });
  const now = useNow(1_000);
  return !query.isError && query.data && now - query.dataUpdatedAt < 5_000
    ? accountActivityCounts(query.data, now - query.dataUpdatedAt)
    : undefined;
}
