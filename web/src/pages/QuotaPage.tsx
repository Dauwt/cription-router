import { useState } from "react";
import type { AccountQuota, Credential } from "../lib/api";
import { accountName } from "../lib/accounts";
import { useConnect } from "../lib/connect";
import { formatSince, parseDate } from "../lib/format";
import { getProvider } from "../lib/providers";
import { mainWindows } from "../lib/quota";
import { quotaByAccount, useCredentials, useNow, useQuota, useRefreshQuota } from "../lib/queries";
import { AccountIcon } from "../components/AccountIdentity";
import { QuotaWindowRow } from "../components/QuotaWindows";
import { ResetCreditsRow } from "../components/ResetCredits";
import { ResetCalendar } from "../components/ResetCalendar";
import { Button, cx, ErrorText, PageHeader, Skeleton, Spinner, Surface, useToast } from "../components/ui";
import { Welcome } from "../components/Welcome";

export function QuotaPage() {
  const credentials = useCredentials();
  const quota = useQuota();
  const refresh = useRefreshQuota();
  const toast = useToast();
  const now = useNow();
  const accounts = credentials.data?.files ?? [];
  const byAccount = quotaByAccount(quota.data);

  if (credentials.data && accounts.length === 0) return <Welcome />;

  const quotas = accounts.map((a) => byAccount.get(a.id)).filter((q): q is AccountQuota => Boolean(q));
  const reporting = quotas.filter((q) => q.windows.length > 0).length;
  const newest = quotas
    .map((q) => parseDate(q.observed_at))
    .filter((d): d is Date => d !== null)
    .sort((a, b) => b.getTime() - a.getTime())[0];

  return (
    <>
      <PageHeader
        title="Quota"
        description={
          quota.data
            ? `${newest ? `Last checked ${formatSince(newest, new Date(now))} · ` : ""}${reporting} of ${accounts.length} accounts report quota`
            : "Reading each account's limits from its provider…"
        }
        actions={
          <Button
            variant="secondary"
            disabled={refresh.isPending}
            onClick={() =>
              refresh.mutate(undefined, {
                onSuccess: () => toast.show("Quota refreshed."),
                onError: (e) => toast.show(`Couldn't refresh quota: ${e.message}`, "error"),
              })
            }
          >
            {refresh.isPending ? <Spinner /> : "↻"} Refresh all
          </Button>
        }
      />

      {quota.isError && <ErrorText>Couldn't load quota: {quota.error.message}</ErrorText>}

      {!quota.data && !quota.isError ? (
        <div className="space-y-2">
          <Skeleton className="h-56 rounded-xl" />
          <div className="grid grid-cols-2 gap-2">
            <Skeleton className="h-44 rounded-xl" />
            <Skeleton className="h-44 rounded-xl" />
          </div>
        </div>
      ) : (
        quota.data && (
          <>
            <ResetCalendar quotas={quotas} accounts={accounts} now={now} />
            <div className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-2 2xl:grid-cols-3">
              {accounts.map((account) => (
                <QuotaCard key={account.id} account={account} accounts={accounts} quota={byAccount.get(account.id)} now={now} />
              ))}
            </div>
          </>
        )
      )}
    </>
  );
}

function QuotaCard({ account, accounts, quota, now }: { account: Credential; accounts: Credential[]; quota?: AccountQuota; now: number }) {
  const { reconnect } = useConnect();
  const refresh = useRefreshQuota();
  const [showExtra, setShowExtra] = useState(false);
  const { fiveHour, weekly, extra } = mainWindows(quota);
  const shown = [fiveHour, weekly].filter((w) => w !== undefined);

  return (
    <Surface className={cx("p-5", account.disabled && "opacity-60")}>
      <div className="mb-4 flex items-center gap-2.5">
        <AccountIcon account={account} size={24} />
        <span className="truncate font-serif text-[18px]">{accountName(account, accounts)}</span>
        <span className="ml-auto shrink-0 text-xs text-muted">
          {getProvider(account.provider).name}
          {quota?.plan && ` · ${quota.plan}`}
        </span>
      </div>

      {shown.length > 0 ? (
        <div className="space-y-4">
          {shown.map((window) => (
            <QuotaWindowRow key={window.id} window={window} quota={quota} now={now} />
          ))}
          {extra.length > 0 && (
            <div>
              <button type="button" onClick={() => setShowExtra((s) => !s)} className="text-xs text-muted transition-colors hover:text-ink" aria-expanded={showExtra}>
                {showExtra ? "▾" : "▸"} {extra.length} more {extra.length === 1 ? "limit" : "limits"} ({extra.map((w) => w.label).join(", ")})
              </button>
              {showExtra && (
                <div className="mt-3 animate-fade-in space-y-4">
                  {extra.map((window) => (
                    <QuotaWindowRow key={window.id} window={window} quota={quota} now={now} />
                  ))}
                </div>
              )}
            </div>
          )}
          {account.disabled && <p className="text-xs text-dim">Switched off: not receiving traffic.</p>}
        </div>
      ) : (
        <div className="rounded-lg bg-surface-2 p-3.5 text-[13px] leading-relaxed text-muted">
          {!quota ? (
            "Checking…"
          ) : quota.error?.kind === "unsupported" ? (
            `Cription Router can't read ${getProvider(account.provider).name} quota yet.`
          ) : (
            <>
              {quota.error?.message ?? `${getProvider(account.provider).name} hasn't reported quota for this account.`}
              <div className="mt-2.5 flex gap-2">
                {quota.error?.kind === "reconnect" && (
                  <Button size="sm" onClick={() => reconnect(account)}>
                    Reconnect
                  </Button>
                )}
                {quota.error?.kind === "verify" && quota.error.url && (
                  <a href={quota.error.url} target="_blank" rel="noopener noreferrer" className="rounded-md bg-accent px-2.5 py-1.5 text-xs font-medium text-on-accent hover:bg-accent-hover">
                    Verify with Google
                  </a>
                )}
                <Button size="sm" variant="secondary" disabled={refresh.isPending} onClick={() => refresh.mutate([account.id])}>
                  {refresh.isPending ? "Checking…" : "Try again"}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
      <ResetCreditsRow className="mt-5" account={account} accounts={accounts} quota={quota} />
    </Surface>
  );
}
