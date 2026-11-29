import type { Credential, UsageCounts, UsageHistory } from "./api";
import { accountName } from "./accounts";

/**
 * Account series colours, in fixed order (validated for the dark surface; see index.css).
 * Colour follows the account, never its rank: accounts are ordered by when they were
 * connected, so an account keeps its colour across ranges and metrics.
 */
export const SERIES_COLORS = ["#5b93dc", "#7fae5a", "#a58ae8", "#24a594", "#c58c3a", "#dd6f98"];
export const OTHER_COLOR = "#6f7368";
export const OTHER_ID = "__other__";

export type Metric = "requests" | "tokens";

export type SeriesInfo = { id: string; label: string; color: string; provider?: string; removed: boolean };

/** Stable colour assignment; the 7th account onwards folds into "Other". */
export function assignSeries(history: UsageHistory, credentials: Credential[]): { series: SeriesInfo[]; seriesOf: Map<string, string> } {
  const known = new Map(credentials.map((c) => [c.id, c]));
  const ordered = [...history.accounts.map((a) => a.auth_id)].sort((a, b) => {
    const ca = known.get(a);
    const cb = known.get(b);
    if (ca && !cb) return -1;
    if (!ca && cb) return 1;
    return (ca?.created_at ?? "").localeCompare(cb?.created_at ?? "") || a.localeCompare(b);
  });
  const series: SeriesInfo[] = [];
  const seriesOf = new Map<string, string>();
  ordered.forEach((id, index) => {
    if (index < SERIES_COLORS.length) {
      const credential = known.get(id);
      series.push({
        id,
        label: credential ? accountName(credential, credentials) : "Removed account",
        color: SERIES_COLORS[index]!,
        provider: credential?.provider,
        removed: !credential,
      });
      seriesOf.set(id, id);
    } else {
      seriesOf.set(id, OTHER_ID);
    }
  });
  if (ordered.length > SERIES_COLORS.length) series.push({ id: OTHER_ID, label: "Other", color: OTHER_COLOR, removed: false });
  return { series, seriesOf };
}

export function metricValue(counts: UsageCounts, metric: Metric): number {
  return metric === "requests" ? counts.r : counts.i + counts.o;
}

const zero = (): UsageCounts => ({ r: 0, f: 0, i: 0, o: 0, c: 0 });
function add(a: UsageCounts, b: UsageCounts): UsageCounts {
  return { r: a.r + b.r, f: a.f + b.f, i: a.i + b.i, o: a.o + b.o, c: a.c + b.c };
}

/** values[bucket][seriesIndex] for the chart, with folded accounts summed into "Other". */
export function chartValues(history: UsageHistory, series: SeriesInfo[], seriesOf: Map<string, string>, metric: Metric): number[][] {
  const index = new Map(series.map((s, i) => [s.id, i]));
  const values = history.buckets.map(() => series.map(() => 0));
  for (const account of history.accounts) {
    const si = index.get(seriesOf.get(account.auth_id) ?? "");
    if (si === undefined) continue;
    account.buckets.forEach((counts, bi) => {
      values[bi]![si]! += metricValue(counts, metric);
    });
  }
  return values;
}

export type SummaryRow = { id: string; label: string; color: string; provider?: string; removed: boolean; totals: UsageCounts; share: number; errorRate: number };

/** One row per series (accounts plus "Other"), sorted by the chosen metric. */
export function summaryRows(history: UsageHistory, series: SeriesInfo[], seriesOf: Map<string, string>, metric: Metric): SummaryRow[] {
  const totals = new Map(series.map((s) => [s.id, zero()]));
  for (const account of history.accounts) {
    const id = seriesOf.get(account.auth_id);
    if (id && totals.has(id)) totals.set(id, add(totals.get(id)!, account.total));
  }
  const grand = [...totals.values()].reduce((sum, t) => sum + metricValue(t, metric), 0);
  return series
    .map((s) => {
      const t = totals.get(s.id)!;
      return { ...s, totals: t, share: grand > 0 ? metricValue(t, metric) / grand : 0, errorRate: t.r > 0 ? t.f / t.r : 0 };
    })
    .sort((a, b) => metricValue(b.totals, metric) - metricValue(a.totals, metric));
}

/** A "nice" axis maximum (1, 2, 2.5 or 5 × 10^n) at or above the data maximum, plus tick values. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw)!;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(Math.round(v * 1000) / 1000);
  if (ticks[ticks.length - 1]! < max) ticks.push(ticks[ticks.length - 1]! + step);
  return ticks;
}

/** Totals over a whole history for one account (used for the drawer's "last 24 hours"). */
export function accountTotals(history: UsageHistory | undefined, authID: string): UsageCounts | null {
  const account = history?.accounts.find((a) => a.auth_id === authID);
  return account ? account.total : null;
}

// ---- Axis and tooltip text ---------------------------------------------------------------

function bucketDate(history: UsageHistory, index: number): Date {
  return new Date(history.buckets[index]! * 1000);
}

/** x-axis label for a bucket, or null when this bucket gets none. */
export function tickLabel(history: UsageHistory, index: number): string | null {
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

/** Full bucket description for tooltips ("Sun 29 Nov · 14:00–15:00"). */
export function bucketTitle(history: UsageHistory, index: number): string {
  const start = bucketDate(history, index);
  const end = new Date(start.getTime() + history.bucket_seconds * 1000);
  const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  const day = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  if (history.bucket_seconds >= 86_400) return day(start);
  return `${day(start)} · ${time(start)}–${time(end)}`;
}
