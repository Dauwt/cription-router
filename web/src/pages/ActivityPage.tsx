import { useMemo, useState } from "react";
import type { UsageHistory } from "../lib/api";
import { assignSeries, chartValues, metricValue, summaryRows, type Metric } from "../lib/activity";
import { formatCompact, formatCount } from "../lib/format";
import { useCredentials, useUsageHistory, type UsageRange } from "../lib/queries";
import { ProviderIcon } from "../components/ProviderIcon";
import { StackedBarChart } from "../components/StackedBarChart";
import { ErrorText, PageHeader, Segmented, Skeleton, Surface } from "../components/ui";

const ranges: Array<{ value: UsageRange; label: string }> = [
  { value: "24h", label: "24 h" },
  { value: "7d", label: "7 d" },
  { value: "30d", label: "30 d" },
  { value: "90d", label: "90 d" },
];
const rangeWords: Record<UsageRange, string> = { "24h": "the last 24 hours", "7d": "the last 7 days", "30d": "the last 30 days", "90d": "the last 90 days" };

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

  const totals = history.data?.accounts.reduce(
    (sum, a) => ({ r: sum.r + a.total.r, f: sum.f + a.total.f, t: sum.t + a.total.i + a.total.o }),
    { r: 0, f: 0, t: 0 },
  );
  const format = metric === "requests" ? formatCount : formatCompact;

  return (
    <>
      <PageHeader
        title="Activity"
        description={
          totals
            ? `${formatCount(totals.r)} requests · ${formatCompact(totals.t)} tokens · ${totals.r ? ((totals.f / totals.r) * 100).toFixed(1) : "0"}% failed in ${rangeWords[range]}`
            : undefined
        }
        actions={
          <>
            <Segmented label="Measure" options={[{ value: "requests", label: "Requests" }, { value: "tokens", label: "Tokens" }]} value={metric} onChange={setMetric} />
            <Segmented label="Time range" options={ranges} value={range} onChange={setRange} />
          </>
        }
      />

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
            <h2 className="font-serif text-lg font-normal">{metric === "requests" ? "Requests" : "Tokens (in + out)"} by account</h2>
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
            emptyText={`No requests in ${rangeWords[range]}.`}
          />
        </Surface>
      )}

      {model && model.rows.length > 0 && (
        <Surface className="mt-2 overflow-hidden">
          <table className="w-full text-sm">
            <caption className="sr-only">Activity per account in {rangeWords[range]}</caption>
            <thead>
              <tr className="text-left text-[10.5px] tracking-[0.08em] text-muted uppercase">
                <th className="px-5 py-3 font-medium">Account</th>
                <th className="px-3 py-3 text-right font-medium">Requests</th>
                <th className="px-3 py-3 text-right font-medium">Tokens in</th>
                <th className="px-3 py-3 text-right font-medium">Tokens out</th>
                <th className="px-3 py-3 text-right font-medium">Cached</th>
                <th className="px-3 py-3 text-right font-medium">Failed</th>
                <th className="px-5 py-3 text-right font-medium">Share</th>
              </tr>
            </thead>
            <tbody>
              {model.rows.map((row, index) => (
                <tr key={row.id} className={index % 2 === 0 ? "bg-surface-2/40" : undefined}>
                  <td className="px-5 py-2.5">
                    <span className="flex items-center gap-2.5">
                      <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: row.color }} />
                      {row.provider && <ProviderIcon provider={row.provider} size={18} />}
                      <span className="truncate font-serif text-[15px]">{row.label}</span>
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs tabular">{formatCount(row.totals.r)}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs tabular">{formatCompact(row.totals.i)}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs tabular">{formatCompact(row.totals.o)}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs text-muted tabular">{formatCompact(row.totals.c)}</td>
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

function bucketDate(history: UsageHistory, index: number): Date {
  return new Date(history.buckets[index]! * 1000);
}

function tickLabel(history: UsageHistory, index: number): string | null {
  const d = bucketDate(history, index);
  switch (history.range) {
    case "24h":
      return index % 3 === 0 ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false }) : null;
    case "7d":
      return d.getHours() === 0 ? d.toLocaleDateString(undefined, { weekday: "short", day: "numeric" }) : null;
    case "30d":
      return index % 5 === 0 ? d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) : null;
    default:
      return index % 15 === 0 ? d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) : null;
  }
}

function bucketTitle(history: UsageHistory, index: number): string {
  const start = bucketDate(history, index);
  const end = new Date(start.getTime() + history.bucket_seconds * 1000);
  const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  const day = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  if (history.bucket_seconds >= 86_400) return day(start);
  return `${day(start)} · ${time(start)}–${time(end)}`;
}
