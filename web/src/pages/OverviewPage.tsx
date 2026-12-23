import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, endpoints, type AccountQuota, type Credential } from "../lib/api";
import { accountName } from "../lib/accounts";
import { assignSeries, bucketTitle, chartValues, tickLabel } from "../lib/activity";
import { useConnect } from "../lib/connect";
import { formatCount, formatUntil } from "../lib/format";
import { attentionItems, headline, topAccounts, trafficShares, type AttentionItem } from "../lib/overview";
import { quotaByAccount, useAccountActivity, useCredentials, useNow, useQuota, useUsageHistory, type UsageRange } from "../lib/queries";
import { normalizeStrategy, presetFor, presetTitles, type RoutingSettings } from "../lib/routing";
import { AccountIcon } from "../components/AccountIdentity";
import { AccountActivity } from "../components/AccountActivity";
import { AccountStatus } from "../components/AccountStatus";
import { accountRowHeight, quotaMiniWidth, QuotaMiniBars } from "../components/QuotaWindows";
import { UpcomingResets } from "../components/ResetCalendar";
import { StackedBarChart } from "../components/StackedBarChart";
import { Button, cx, PanelTitle, Segmented, Skeleton, StatusDot, Surface } from "../components/ui";
import { Welcome } from "../components/Welcome";

const TOP_ACCOUNTS = 5;

export function OverviewPage() {
  const credentials = useCredentials();
  const activity = useAccountActivity();
  const quota = useQuota();
  const day = useUsageHistory("24h");
  const routing = useQuery({ queryKey: ["routing"], queryFn: () => api<RoutingSettings>(endpoints.routing) });
  const now = useNow();

  const accounts = credentials.data?.files ?? [];
  const quotas = quotaByAccount(quota.data);
  const items = useMemo(() => attentionItems(accounts, quotas), [accounts, quotas]);

  if (credentials.data && accounts.length === 0) return <Welcome />;
  if (!credentials.data) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-12 w-96" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }

  const head = headline(accounts, items);
  const shares = trafficShares(day.data);
  const active = accounts.filter((a) => !a.disabled);
  const blocked = new Set(items.filter((i) => i.blocking).map((i) => i.account.id));
  const ready = active.filter((a) => !blocked.has(a.id)).length;
  const requests24 = day.data?.accounts.reduce((sum, a) => sum + a.total.r, 0);
  const preset = routing.data ? presetTitles[presetFor(normalizeStrategy(routing.data.strategy))] : null;

  return (
    <div className="overview-dashboard">
      <header className="overview-heading">
        <h1 className="font-serif text-[40px] leading-tight font-normal tracking-[-0.015em]">
          {head.lead}{" "}
          <i className={cx(head.tone === "ok" ? "text-ok" : head.tone === "warn" ? "text-warn" : "text-danger")}>{head.emphasis}</i>
          {head.tail}
        </h1>
        <p className="mt-2 text-sm text-muted">
          {ready} of {accounts.length} accounts ready
          {preset && (
            <>
              {" · "}
              <Link to="/routing" className="hover:text-ink">
                {preset}
              </Link>
            </>
          )}
          {requests24 !== undefined && ` · ${formatCount(requests24)} requests in the last 24 h`}
        </p>
      </header>

      {requests24 === 0 && ready > 0 && (
        <Surface className="overview-setup flex flex-wrap items-center justify-between gap-4 p-4">
          <div>
            <div className="font-serif text-[18px]">Next: use it from your tools</div>
            <p className="mt-1 text-sm text-muted">No requests have come through yet. Copy the settings for Claude Code, Codex or another tool, then use them as usual.</p>
          </div>
          <Link
            to="/settings#tools"
            className="shrink-0 rounded-md bg-accent px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-on-accent transition-colors duration-150 hover:bg-accent-hover"
          >
            Set up your tools
          </Link>
        </Surface>
      )}

      <div className="overview-panels">
        <div className="overview-summary">
          <AccountsPanel activity={activity} accounts={accounts} quotas={quotas} shares={shares} />
          <AttentionPanel items={items} now={now} />
        </div>

        <UpcomingResets quotas={quota.data?.accounts ?? []} accounts={accounts} now={now} />

        <TrafficPanel accounts={accounts} />
      </div>
    </div>
  );
}

export function AccountsPanel({ accounts, quotas, shares, activity }: { activity?: Record<string, number>; accounts: Credential[]; quotas: Map<string, AccountQuota>; shares: Map<string, number> }) {
  const top = topAccounts(accounts, shares, TOP_ACCOUNTS);
  const rowHeight = accountRowHeight(top.map((account) => quotas.get(account.id)));
  const columns = `32px minmax(0, 1fr) ${quotaMiniWidth(90)}px 44px`;
  return (
    <Surface className="overview-panel p-5">
      <div className="mb-3 grid shrink-0 items-end gap-3" style={{ gridTemplateColumns: columns }}>
        <h3 className="col-span-2 font-serif text-lg font-normal">Accounts</h3>
        <span className="text-xs text-muted">Quota left</span>
        <span className="text-right text-[10px] leading-tight text-muted" title="Share of requests in the last 24 hours">
          Share<span className="block">24 h</span>
        </span>
      </div>
      <div className="overview-scroll" tabIndex={0} role="region" aria-label="Accounts">
        <ul>
          {top.map((account, index) => {
            const share = shares.get(account.id);
            return (
              <li key={account.id} className={cx(index > 0 && "shadow-[0_-1px_0_var(--color-surface-2)]")}>
                <Link
                  to={`/accounts?account=${encodeURIComponent(account.id)}`}
                  className={cx("grid items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-surface-2/60", account.disabled && "opacity-50")}
                  style={{ height: rowHeight, gridTemplateColumns: columns }}
                >
                  <AccountIcon account={account} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-serif text-[16px]">{accountName(account, accounts)}</span>
                      <AccountActivity count={activity?.[account.id]} />
                    </span>
                    <AccountStatus account={account} quota={quotas.get(account.id)} className="text-[11px]" />
                  </span>
                  <QuotaMiniBars quota={quotas.get(account.id)} barWidth={90} className="shrink-0" />
                  <span className="w-11 shrink-0 text-right font-mono text-xs text-muted tabular">
                    {account.disabled ? "off" : share !== undefined ? `${Math.round(share * 100)}%` : "—"}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
      {accounts.length > TOP_ACCOUNTS && (
        <Link to="/accounts" className="mt-2 inline-block shrink-0 text-xs text-muted hover:text-ink">
          View all {accounts.length} accounts →
        </Link>
      )}
    </Surface>
  );
}

function AttentionPanel({ items, now }: { items: AttentionItem[]; now: number }) {
  const { reconnect } = useConnect();
  return (
    <Surface className="overview-panel p-5">
      <div className="shrink-0">
        <PanelTitle aside={items.length > 0 ? String(items.length) : undefined}>Needs attention</PanelTitle>
      </div>
      {items.length === 0 ? (
        <div className="flex items-start gap-2.5 rounded-lg bg-surface-2/60 p-3.5 text-sm">
          <StatusDot tone="ok" className="mt-1.5" />
          <span>
            Nothing needs you right now.
            <span className="mt-0.5 block text-xs text-muted">Every switched-on account is signed in and has quota left.</span>
          </span>
        </div>
      ) : (
        <div className="overview-scroll" tabIndex={0} role="region" aria-label="Needs attention">
          <ul className="space-y-1.5">
            {items.map((item) => (
              <li key={`${item.account.id}-${item.kind}`} className="rounded-lg bg-surface-2/60 p-3.5">
                <div className="flex items-center gap-2">
                  <AccountIcon account={item.account} size={18} />
                  <span className="min-w-0 truncate font-serif text-[15px]">{item.name}</span>
                  <StatusDot tone={item.blocking ? "danger" : "warn"} className="ml-auto" />
                </div>
                <p className="mt-1.5 text-[13px] text-ink">{item.title}</p>
                <p className="text-xs text-muted">
                  {item.detail}
                  {item.resetsAt && ` · resets ${formatUntil(item.resetsAt, new Date(now))}`}
                </p>
                <div className="mt-2.5 flex gap-2">
                  {item.kind === "reconnect" && (
                    <Button size="sm" onClick={() => reconnect(item.account)}>
                      Reconnect
                    </Button>
                  )}
                  {item.kind === "verify" && item.url && (
                    <a href={item.url} target="_blank" rel="noopener noreferrer" className="rounded-md bg-accent px-2.5 py-1.5 text-xs font-medium text-on-accent hover:bg-accent-hover">
                      Verify with Google
                    </a>
                  )}
                  <Link
                    to={`/accounts?account=${encodeURIComponent(item.account.id)}`}
                    className="rounded-md bg-surface-3 px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-3/70"
                  >
                    Open account
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Surface>
  );
}

const trafficRanges: Array<{ value: UsageRange; label: string }> = [
  { value: "24h", label: "24 h" },
  { value: "7d", label: "7 d" },
  { value: "30d", label: "30 d" },
];

function TrafficPanel({ accounts }: { accounts: Credential[] }) {
  const [range, setRange] = useState<UsageRange>("24h");
  const history = useUsageHistory(range);
  const model = useMemo(() => {
    if (!history.data) return null;
    const { series, seriesOf } = assignSeries(history.data, accounts);
    return { series, values: chartValues(history.data, series, seriesOf, "requests") };
  }, [history.data, accounts]);

  return (
    <Surface className="p-5">
      <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <h3 className="font-serif text-lg font-normal">Requests by account</h3>
        <div className="flex items-center gap-3">
          <Segmented label="Time range" options={trafficRanges} value={range} onChange={setRange} />
          <Link to="/activity" className="text-xs text-muted hover:text-ink">
            Activity →
          </Link>
        </div>
      </div>
      {model && model.series.length > 0 && (
        <ul className="overview-legend mb-2 flex shrink-0 flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legend">
          {model.series.map((s) => (
            <li key={s.id} className="flex items-center gap-1.5">
              <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: s.color }} />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      {!model ? (
        <Skeleton className="h-[210px]" />
      ) : (
        <StackedBarChart
          series={model.series}
          values={model.values}
          tickLabel={(i) => tickLabel(history.data!, i)}
          bucketTitle={(i) => bucketTitle(history.data!, i)}
          formatValue={formatCount}
          emptyText="No requests yet in this range."
          height={210}
        />
      )}
    </Surface>
  );
}
