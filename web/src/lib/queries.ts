import { useQuery } from "@tanstack/react-query";
import { needsSignIn } from "./accounts";
import { api, endpoints, type Credential, type CredentialList, type ServerInfo } from "./api";

export const queryKeys = {
  credentials: ["credentials"] as const,
  serverInfo: ["server-info"] as const,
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
