import { useMemo, useState } from "react";
import { assignSeries, bucketTitle, chartValues, historyPeriod, historyTotals, metricValue, summaryRows, tickLabel, type Metric } from "../lib/activity";
import { formatCompact, formatCount } from "../lib/format";
import { useCredentials, useUsageHistory, type UsageRange } from "../lib/queries";
import { AccountIcon } from "../components/AccountIdentity";
import { StackedBarChart } from "../components/StackedBarChart";
import { ErrorText, PageHeader, Segmented, Skeleton, Surface } from "../components/ui";

const ranges: Array<{ value: UsageRange; label: string }> = [
  { value: "24h", label: "24 h" },
  { value: "7d", label: "7 d" },
  { value: "30d", label: "30 d" },
  { value: "90d", label: "90 d" },
];
const rangeWords: Record<UsageRange, string> = { "24h": "24 hourly buckets", "7d": "7 calendar days", "30d": "30 calendar days", "90d": "90 calendar days" };

export function ActivityPage() {
  const [metric, setMetric] = useState<Metric>("requests");
  const [range, setRange] = useState<UsageRange>("7d");
  const credentials = useCredentials();
  const history = useUsageHistory(range);
  const accounts = credentials.data?.files ?? [];

  const model = useMemo(() => {
    if (!history.data) return null;
    const { series, seriesOf } = assignSeries(history.data, accounts);
    return {
      series,
      values: chartValues(history.data, series, seriesOf, metric),
      rows: summaryRows(history.data, series, seriesOf, metric),
    };
  }, [history.data, accounts, metric]);

  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  const totals = history.data ? historyTotals(history.data) : undefined;
  const format = metric === "requests" ? formatCount : formatCompact;

  return (
    <>
      <PageHeader
        title="Activity"
        description={
          totals
            ? `${formatCount(totals.r)} requests · ${formatCompact(metricValue(totals, "tokens"))} tokens · ${totals.r ? ((totals.f / totals.r) * 100).toFixed(1) : "0"}% failed`
            : undefined
        }
        actions={
          <>
            <Segmented label="Measure" options={[{ value: "requests", label: "Requests" }, { value: "tokens", label: "Tokens" }]} value={metric} onChange={setMetric} />
            <Segmented label="Time range" options={ranges} value={range} onChange={setRange} />
          </>
        }
      />

      {history.data && (
        <p className="mb-4 text-xs leading-relaxed text-muted">
          {historyPeriod(history.data)} · {rangeWords[range]}, including the current {range === "24h" ? "hour" : "day"}.
          {" "}Only activity handled by this router is recorded. Requests count provider attempts, including retries and failures.
          {" "}Input includes cache reads and writes. Thinking is included in output.
        </p>
      )}
      {totals && totals.p > 0 && (
        <p role="status" className="mb-4 rounded-lg bg-warn/10 px-4 py-2.5 text-sm text-warn">
          {formatCount(totals.p)} requests have incomplete token details. Older totals are minimum known usage; missing cache details cannot be recovered from saved history.
          {history.data?.accounting_since ? ` Complete token accounting started ${new Date(history.data.accounting_since * 1000).toLocaleString()}.` : ""}
        </p>
      )}

      {history.isError && <ErrorText>Couldn't load activity: {history.error.message}</ErrorText>}
      {history.data && !history.data.persisted && (
        <p className="mb-4 rounded-lg bg-warn/10 px-4 py-2.5 text-sm text-warn">
          The router's key-value store is turned off (<code>kv-store.disabled</code>), so this history is kept in memory and resets when the router restarts.
        </p>
      )}

      {!model ? (
        <Skeleton className="h-[330px] rounded-xl" />
      ) : (
        <Surface className="p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-serif text-lg font-normal">{metric === "requests" ? "Requests" : "Total tokens"} by account</h2>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legend">
              {model.series.map((s) => (
                <li key={s.id} className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-[3px]" style={{ background: s.color }} />
                  {s.label}
                </li>
              ))}
            </ul>
          </div>
          <StackedBarChart
            series={model.series}
            values={model.values}
            tickLabel={(i) => tickLabel(history.data!, i)}
            bucketTitle={(i) => bucketTitle(history.data!, i)}
            formatValue={format}
            emptyText={`No ${metric} recorded in this period.`}
          />
        </Surface>
      )}

      {model && model.rows.length > 0 && (
        <Surface className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[940px] text-sm">
            <caption className="sr-only">Activity per account in {rangeWords[range]}</caption>
            <thead>
              <tr className="text-left text-[10.5px] tracking-[0.08em] text-muted uppercase">
                <th className="px-5 py-3 font-medium">Account</th>
                <th className="px-3 py-3 text-right font-medium">Requests</th>
                <th className="px-3 py-3 text-right font-medium">Total tokens</th>
                <th className="px-3 py-3 text-right font-medium">Tokens in</th>
                <th className="px-3 py-3 text-right font-medium">Tokens out</th>
                <th className="px-3 py-3 text-right font-medium">Cache read</th>
                <th className="px-3 py-3 text-right font-medium">Cache write</th>
                {totals && totals.u > 0 && <th className="px-3 py-3 text-right font-medium">Unclassified</th>}
                <th className="px-3 py-3 text-right font-medium">Failed</th>
                <th className="px-5 py-3 text-right font-medium">Share</th>
              </tr>
            </thead>
            <tbody>
              {model.rows.map((row, index) => (
                <tr key={row.id} className={index % 2 === 0 ? "bg-surface-2/40" : undefined}>
                  <td className="px-5 py-2.5">
                    <span className="flex items-center gap-2.5">
                      {accountsById.get(row.id) && <AccountIcon account={accountsById.get(row.id)!} size={18} />}
                      <span className="truncate font-serif text-[15px]">{row.label}</span>
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs tabular">{formatCount(row.totals.r)}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs tabular">
                    {formatCompact(metricValue(row.totals, "tokens"))}
                    {row.totals.p > 0 && <span className="ml-1 text-warn" title="Includes incomplete token details">*</span>}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs tabular">{formatCompact(row.totals.i)}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs tabular">{formatCompact(row.totals.o)}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs text-muted tabular">{row.totals.p > 0 ? "—" : formatCompact(row.totals.c)}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs text-muted tabular">{row.totals.p > 0 ? "—" : formatCompact(row.totals.w)}</td>
                  {totals && totals.u > 0 && <td className="px-3 py-2.5 text-right font-mono text-xs text-muted tabular">{formatCompact(row.totals.u)}</td>}
                  <td className={"px-3 py-2.5 text-right font-mono text-xs tabular " + (row.errorRate > 0.05 ? "text-warn" : "text-muted")}>
                    {row.totals.r ? `${(row.errorRate * 100).toFixed(1)}%` : "—"}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono text-xs tabular">
                    {metricValue(row.totals, metric) > 0 ? `${Math.round(row.share * 100)}%` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Surface>
      )}
    </>
  );
}
