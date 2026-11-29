import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, endpoints, type Credential } from "../lib/api";
import { accountName, groupByProvider, readiness } from "../lib/accounts";
import { getProvider } from "../lib/providers";
import { queryKeys, useCredentials } from "../lib/queries";
import { ProviderIcon } from "../components/ProviderIcon";
import { EmptyState, ErrorText, PageHeader, SectionLabel, Skeleton, StatusDot, Switch, useToast } from "../components/ui";

export function AccountsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const credentials = useCredentials();
  const accounts = credentials.data?.files ?? [];

  const setEnabled = useMutation({
    mutationFn: ({ account, enabled }: { account: Credential; enabled: boolean }) =>
      api(endpoints.credentialStatus, {
        method: "PATCH",
        body: { name: account.name, auth_index: account.auth_index, disabled: !enabled },
      }),
    onError: (error) => toast.show(`Couldn't update the account: ${error.message}`, "error"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.credentials }),
  });

  const active = accounts.filter((a) => !a.disabled).length;

  return (
    <>
      <PageHeader
        title="Accounts"
        description={credentials.data ? `${accounts.length} connected · ${active} receiving traffic` : undefined}
      />

      {credentials.isPending && (
        <div className="space-y-1">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[62px] rounded-lg" />
          ))}
        </div>
      )}
      {credentials.isError && <ErrorText>Couldn't load accounts: {credentials.error.message}</ErrorText>}

      {credentials.data && accounts.length === 0 && (
        <EmptyState title="No accounts connected yet">
          Connecting from here arrives in the next step. For now, sign in with the CLI, for example{" "}
          <code>--claude-login</code> or <code>--codex-login</code>.
        </EmptyState>
      )}

      <div className="space-y-8">
        {groupByProvider(accounts).map(([provider, group]) => (
          <section key={provider}>
            <SectionLabel>{getProvider(provider).name}</SectionLabel>
            <div className="space-y-1">
              {group.map((account) => {
                const name = accountName(account, accounts);
                const state = readiness(account);
                const busy = setEnabled.isPending && setEnabled.variables?.account.id === account.id;
                return (
                  <div key={account.id} className="flex items-center gap-4 rounded-lg bg-surface-1 px-4 py-3 transition-colors hover:bg-surface-2/70">
                    <ProviderIcon provider={account.provider} size={24} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-serif text-[17px]">{name}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                        <StatusDot tone={state.tone} />
                        <span>{state.label}</span>
                        {account.account_type && <span>· {account.account_type}</span>}
                        {state.detail && <span className="truncate text-dim">· {state.detail}</span>}
                      </div>
                    </div>
                    <Switch checked={!account.disabled} onChange={(enabled) => setEnabled.mutate({ account, enabled })} disabled={busy} label={`Use ${name}`} />
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
