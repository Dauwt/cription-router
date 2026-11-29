import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, endpoints, type Credential, type CredentialList } from "../lib/api";
import { Badge, Card, ErrorText, PageHeader, Switch } from "../components/ui";

const providerNames: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  gemini: "Gemini",
  "gemini-cli": "Gemini CLI",
  antigravity: "Antigravity",
  kimi: "Kimi",
  xai: "xAI",
  devin: "Devin",
  meta: "Meta",
  vertex: "Vertex",
};

const providerName = (id: string) => providerNames[id] ?? id;

export function AccountsPage() {
  const queryClient = useQueryClient();
  const credentials = useQuery({
    queryKey: ["credentials"],
    queryFn: () => api<CredentialList>(endpoints.credentials),
    refetchInterval: 15_000,
  });

  const setEnabled = useMutation({
    mutationFn: ({ account, enabled }: { account: Credential; enabled: boolean }) =>
      api(endpoints.credentialStatus, {
        method: "PATCH",
        body: { name: account.name, auth_index: account.auth_index, disabled: !enabled },
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["credentials"] }),
  });

  const groups = useMemo(() => {
    const byProvider = new Map<string, Credential[]>();
    for (const account of credentials.data?.files ?? []) {
      const list = byProvider.get(account.provider) ?? [];
      list.push(account);
      byProvider.set(account.provider, list);
    }
    return [...byProvider.entries()].sort(([a], [b]) => providerName(a).localeCompare(providerName(b)));
  }, [credentials.data]);

  return (
    <>
      <PageHeader
        title="Accounts"
        description="Your connected subscriptions. Turn an account off to stop it receiving traffic."
      />

      {credentials.isPending && <p className="text-sm text-zinc-500">Loading accounts…</p>}
      {credentials.isError && <ErrorText>Couldn't load accounts: {credentials.error.message}</ErrorText>}
      {setEnabled.isError && <ErrorText>Couldn't update account: {setEnabled.error.message}</ErrorText>}

      {credentials.data && groups.length === 0 && (
        <Card className="p-8 text-center">
          <p className="font-medium">No accounts connected yet</p>
          <p className="mt-1 text-sm text-zinc-500">
            Connecting accounts from this page is coming next. For now, use <code>/management.html</code> or the CLI
            login (for example <code>--claude-login</code> or <code>--codex-login</code>).
          </p>
        </Card>
      )}

      <div className="space-y-8">
        {groups.map(([provider, accounts]) => (
          <section key={provider}>
            <h2 className="mb-2 text-sm font-semibold text-zinc-500">
              {providerName(provider)} <span className="font-normal">· {accounts.length}</span>
            </h2>
            <Card className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {accounts.map((account) => (
                <AccountRow
                  key={account.id}
                  account={account}
                  busy={setEnabled.isPending && setEnabled.variables?.account.id === account.id}
                  onToggle={(enabled) => setEnabled.mutate({ account, enabled })}
                />
              ))}
            </Card>
          </section>
        ))}
      </div>
    </>
  );
}

function AccountRow({ account, busy, onToggle }: { account: Credential; busy: boolean; onToggle: (enabled: boolean) => void }) {
  const title = account.label || account.email || account.account || account.name;
  const subtitle = [account.email && account.email !== title ? account.email : null, account.account_type, account.note]
    .filter(Boolean)
    .join(" · ");
  const readiness = describeReadiness(account);

  return (
    <div className="flex items-center gap-4 p-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate font-medium">{title}</span>
          <Badge tone={readiness.tone}>{readiness.label}</Badge>
          {account.priority !== undefined && <Badge tone="zinc">Priority {account.priority}</Badge>}
        </div>
        {subtitle && <p className="mt-0.5 truncate text-sm text-zinc-500">{subtitle}</p>}
        {readiness.detail && <p className="mt-0.5 text-sm text-zinc-500">{readiness.detail}</p>}
      </div>
      <Switch checked={!account.disabled} onChange={onToggle} disabled={busy} label={`Use ${title}`} />
    </div>
  );
}

function describeReadiness(account: Credential): { label: string; tone: "green" | "amber" | "red" | "zinc"; detail?: string } {
  if (account.disabled) return { label: "Off", tone: "zinc" };
  // Persistent auth failures are reported as unavailable *and* status=error; they need a reconnect, not a wait.
  if (account.status === "error") return { label: "Needs attention", tone: "red", detail: account.status_message };
  if (account.status === "pending" || account.status === "refreshing") return { label: "Refreshing", tone: "zinc" };
  if (account.unavailable) {
    const retry = account.next_retry_after ? new Date(account.next_retry_after) : null;
    const detail = [
      account.status_message,
      retry && !Number.isNaN(retry.getTime()) ? `Retrying ${relativeTime(retry)}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return { label: "Cooling down", tone: "amber", detail: detail || undefined };
  }
  return { label: "Ready", tone: "green" };
}

function relativeTime(date: Date): string {
  const minutes = Math.round((date.getTime() - Date.now()) / 60_000);
  if (minutes <= 0) return "now";
  if (minutes < 60) return `in ${minutes} min`;
  return `at ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}
