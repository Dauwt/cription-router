import { useSearchParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, endpoints, type Credential } from "../lib/api";
import { accountName, groupByProvider, planLabel, readiness } from "../lib/accounts";
import { useConnect } from "../lib/connect";
import { getProvider } from "../lib/providers";
import { quotaByAccount, queryKeys, useCredentials, useQuota } from "../lib/queries";
import type { AccountQuota } from "../lib/api";
import { QuotaMiniBars } from "../components/QuotaWindows";
import { AccountDrawer } from "../components/AccountDrawer";
import { ProviderIcon } from "../components/ProviderIcon";
import { Welcome } from "../components/Welcome";
import { Button, ErrorText, PageHeader, SectionLabel, Skeleton, StatusDot, Switch, useToast } from "../components/ui";

export function AccountsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { connect } = useConnect();
  const credentials = useCredentials();
  const quota = useQuota();
  const quotas = quotaByAccount(quota.data);
  const accounts = credentials.data?.files ?? [];
  // The open drawer lives in the URL (?account=<id>) so other pages can link straight to an account.
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("account");
  const setSelectedId = (id: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id) next.set("account", id);
        else next.delete("account");
        return next;
      },
      { replace: true },
    );
  const selected = accounts.find((a) => a.id === selectedId) ?? null;

  const setEnabled = useMutation({
    mutationFn: ({ account, enabled }: { account: Credential; enabled: boolean }) =>
      api(endpoints.credentialStatus, {
        method: "PATCH",
        body: { name: account.name, auth_index: account.auth_index, disabled: !enabled },
      }),
    onError: (error) => toast.show(`Couldn't update the account: ${error.message}`, "error"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.credentials }),
  });

  if (credentials.data && accounts.length === 0) return <Welcome />;

  const active = accounts.filter((a) => !a.disabled).length;

  return (
    <>
      <PageHeader
        title="Accounts"
        description={credentials.data ? `${accounts.length} connected · ${active} receiving traffic` : undefined}
        actions={<Button onClick={() => connect()}>+ Connect account</Button>}
      />

      {credentials.isPending && (
        <div className="space-y-1">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[62px] rounded-lg" />
          ))}
        </div>
      )}
      {credentials.isError && <ErrorText>Couldn't load accounts: {credentials.error.message}</ErrorText>}

      <div className="space-y-8">
        {groupByProvider(accounts).map(([provider, group]) => (
          <section key={provider}>
            <SectionLabel>{getProvider(provider).name}</SectionLabel>
            <div className="space-y-1">
              {group.map((account) => (
                <AccountRow
                  key={account.id}
                  account={account}
                  name={accountName(account, accounts)}
                  quota={quotas.get(account.id)}
                  selected={account.id === selectedId}
                  busy={setEnabled.isPending && setEnabled.variables?.account.id === account.id}
                  onOpen={() => setSelectedId(account.id)}
                  onToggle={(enabled) => setEnabled.mutate({ account, enabled })}
                />
              ))}
            </div>
          </section>
        ))}
      </div>

      <AccountDrawer account={selected} accounts={accounts} quota={selected ? quotas.get(selected.id) : undefined} onClose={() => setSelectedId(null)} />
    </>
  );
}

function AccountRow({
  account,
  name,
  quota,
  selected,
  busy,
  onOpen,
  onToggle,
}: {
  account: Credential;
  name: string;
  quota?: AccountQuota;
  selected: boolean;
  busy: boolean;
  onOpen: () => void;
  onToggle: (enabled: boolean) => void;
}) {
  const state = readiness(account, quota);
  const plan = quota?.plan || planLabel(account);
  return (
    <div
      onClick={onOpen}
      className={
        "group flex cursor-pointer items-center gap-4 rounded-lg px-4 py-3 transition-colors duration-150 " +
        (selected ? "bg-surface-2" : "bg-surface-1 hover:bg-surface-2/70")
      }
    >
      <ProviderIcon provider={account.provider} size={26} />
      {/* The name is the keyboard-accessible way to open the drawer; the whole row is clickable too. */}
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left focus-visible:outline-offset-4">
        <span className="block truncate font-serif text-[17px]">{name}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
          <StatusDot tone={state.tone} />
          <span>{state.label}</span>
          {plan && <span>· {plan}</span>}
          {state.detail && state.tone !== "ok" && <span className="truncate text-dim">· {state.detail}</span>}
        </span>
      </button>
      <QuotaMiniBars quota={quota} className="w-44 shrink-0" />
      <div onClick={(e) => e.stopPropagation()}>
        <Switch checked={!account.disabled} onChange={onToggle} disabled={busy} label={`Use ${name}`} />
      </div>
    </div>
  );
}
