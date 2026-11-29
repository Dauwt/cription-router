import { describe, expect, it } from "vitest";
import type { Credential, UsageCounts, UsageHistory } from "./api";
import { resolveAppearance } from "./appearance";
import { assignSeries, chartValues, niceTicks, OTHER_ID, summaryRows, historyTotals, metricValue, normalizeUsageCounts } from "./activity";

const c = (r: number, f = 0, i = 0, o = 0): UsageCounts => ({ r, f, i, o, c: 0, w: 0, t: i + o, u: 0, p: 0 });
const cred = (id: string, created: string, nickname?: string): Credential => ({
  id,
  name: id,
  provider: "claude",
  disabled: false,
  unavailable: false,
  created_at: created,
  nickname,
});

const history = (ids: string[]): UsageHistory => ({
  range: "24h",
  start: 0,
  bucket_seconds: 3600,
  buckets: [0, 3600],
  persisted: true,
  accounts: ids.map((id, n) => ({ auth_id: id, buckets: [c(n + 1, 0, 10, 5), c(1)], total: c(n + 2, 1, 10, 5) })),
});

describe("assignSeries", () => {
  it("orders by connection time so colours follow the account, not its rank", () => {
    const creds = [cred("b", "2026-02-01", "Work"), cred("a", "2026-01-01", "Personal")];
    const { series } = assignSeries(history(["b", "a"]), creds);
    expect(series.map((s) => [s.label, s.color])).toEqual([
      ["Personal", resolveAppearance(creds[1]!).color],
      ["Work", resolveAppearance(creds[0]!).color],
    ]);
  });
  it("keeps more than six connected accounts distinct and groups removed history", () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const creds = ids.slice(0, 7).map((id, i) => cred(id, `2026-01-0${i + 1}`));
    const { series, seriesOf } = assignSeries(history(ids), creds);
    expect(series).toHaveLength(8);
    expect(series[6]!.id).toBe("g");
    expect(seriesOf.get("g")).toBe("g");
    expect(seriesOf.get("h")).toBe(OTHER_ID); // only deleted history is aggregated
  });
});

it("uses the saved accent even when the account has no traffic in another range", () => {
  const a = { ...cred("a", "2026-01-01"), appearance: { icon: "leaf", accent: "rose", background: "forest", foreground: "cream" } };
  const b = cred("b", "2026-02-01");
  const full = assignSeries(history(["a", "b"]), [a, b]);
  const subset = assignSeries(history(["a"]), [a]);
  expect(full.series.find((s) => s.id === "a")?.color).toBe("#dd6f98");
  expect(subset.series[0]?.color).toBe(full.series[0]?.color);
  expect(summaryRows(history(["a"]), subset.series, subset.seriesOf, "tokens")[0]?.color).toBe("#dd6f98");
});

describe("chartValues / summaryRows", () => {
  const creds = [cred("a", "2026-01-01", "Personal"), cred("b", "2026-02-01", "Work")];
  const h = history(["a", "b"]);
  const { series, seriesOf } = assignSeries(h, creds);
  it("builds per-bucket stacks for requests and tokens", () => {
    expect(chartValues(h, series, seriesOf, "requests")).toEqual([
      [1, 2],
      [1, 1],
    ]);
    expect(chartValues(h, series, seriesOf, "tokens")[0]).toEqual([15, 15]);
  });
  it("summarises totals, shares and error rates", () => {
    const rows = summaryRows(h, series, seriesOf, "requests");
    expect(rows.map((r) => r.label)).toEqual(["Work", "Personal"]);
    expect(rows[0]!.share).toBeCloseTo(3 / 5);
    expect(rows[1]!.errorRate).toBeCloseTo(1 / 2);
  });
});

describe("niceTicks", () => {
  it("rounds the axis up to a readable step", () => {
    expect(niceTicks(87)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(1)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(niceTicks(0)).toEqual([0, 1]);
    expect(niceTicks(4200)).toEqual([0, 2000, 4000, 6000]);
  });
});

describe("empty history from a fresh install", () => {
  it("treats null lists as empty", async () => {
    const { normalizeUsageHistory } = await import("./queries");
    const h = normalizeUsageHistory({ range: "24h", start: 0, bucket_seconds: 3600, buckets: [1, 2], accounts: null, persisted: true } as never);
    expect(h.accounts).toEqual([]);
    expect(chartValues(h, [], new Map(), "requests")).toEqual([[], []]);
  });
});

describe("canonical token totals", () => {
  it("uses the same total for the headline, chart, ranking and shares", () => {
    const h = history(["a", "b"]);
    const claude: UsageCounts = { r: 1, f: 0, i: 101003, o: 100, c: 100000, w: 1000, t: 101103, u: 0, p: 0 };
    const codex: UsageCounts = { r: 1, f: 0, i: 1000, o: 100, c: 900, w: 0, t: 1100, u: 0, p: 0 };
    h.accounts[0] = { auth_id: "a", buckets: [claude, c(0)], total: claude };
    h.accounts[1] = { auth_id: "b", buckets: [codex, c(0)], total: codex };
    const { series, seriesOf } = assignSeries(h, [cred("a", "2026-01-01"), cred("b", "2026-02-01")]);
    expect(metricValue(historyTotals(h), "tokens")).toBe(102203);
    expect(chartValues(h, series, seriesOf, "tokens")[0]).toEqual([101103, 1100]);
    const rows = summaryRows(h, series, seriesOf, "tokens");
    expect(rows[0]!.id).toBe("a");
    expect(rows[0]!.share).toBeCloseTo(101103 / 102203);
    expect(rows[1]!.totals.t).toBe(1100); // Cached Codex input is not added again.
  });
  it("retains authoritative totals when token categories are unknown", () => {
    const unknown = { ...c(1), t: 91, u: 91, p: 1 };
    expect(metricValue(unknown, "tokens")).toBe(91);
  });
  it("recovers safe lower bounds from older API responses and marks them partial", () => {
    const old = (i: number, cached: number) => ({ r: 2, f: 1, i, o: 20, c: cached }) as UsageCounts;
    expect(normalizeUsageCounts(old(10, 1000))).toEqual({ r: 2, f: 1, i: 1000, o: 20, c: 1000, w: 0, t: 1020, u: 0, p: 2 });
    expect(normalizeUsageCounts(old(1000, 900)).t).toBe(1020);
  });
});
