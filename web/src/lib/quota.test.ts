import { describe, expect, it } from "vitest";
import type { AccountQuota, QuotaWindow } from "./api";
import { calendarSpan, laneWindow, mainWindows, remaining, spanColumns, spanDays, tileWindows, upcomingSpan } from "./quota";

const H = 3_600_000;
const win = (over: Partial<QuotaWindow>): QuotaWindow => ({
  id: "w",
  label: "W",
  kind: "other",
  used_percent: 0,
  resets_at: null,
  window_seconds: 0,
  ...over,
});
const quota = (windows: QuotaWindow[]): AccountQuota => ({
  auth_id: "a",
  name: "a.json",
  provider: "claude",
  supported: true,
  windows,
  observed_at: null,
});

describe("remaining", () => {
  it("converts used percent to fraction left", () => {
    expect(remaining(win({ used_percent: 38 }))).toBeCloseTo(0.62);
    expect(remaining(win({ used_percent: null }))).toBeNull();
    expect(remaining(win({ used_percent: 140 }))).toBe(0);
  });
});

describe("weekly exhaustion", () => {
  const five = win({ id: "five-hour", kind: "5h", used_percent: 0 });
  it("shows no usable 5-hour quota when the general weekly limit is exhausted", () => {
    const weekly = win({ id: "weekly", kind: "weekly", used_percent: 100 });
    const account = quota([five, weekly]);
    expect(remaining(five, account)).toBe(0);
    expect(remaining({ ...five, used_percent: null }, account)).toBe(0);
    expect(five.used_percent).toBe(0);
    expect(remaining(weekly, account)).toBe(0);
  });
  it("keeps the session allowance when weekly quota is available or unknown", () => {
    for (const used_percent of [0, 99.9, null]) {
      expect(remaining(five, quota([five, win({ id: "weekly", used_percent })]))).toBe(1);
    }
    expect(remaining(five, quota([five]))).toBe(1);
  });
  it("does not treat model-specific weekly exhaustion as an account-wide limit", () => {
    expect(remaining(five, quota([five, win({ id: "weekly-opus", kind: "weekly", used_percent: 100 })]))).toBe(1);
  });
});

describe("mainWindows", () => {
  it("picks the general 5-hour and weekly windows and keeps the rest as extras", () => {
    const five = win({ id: "five-hour", kind: "5h" });
    const opus = win({ id: "weekly-opus", kind: "weekly" });
    const weekly = win({ id: "weekly", kind: "weekly" });
    const result = mainWindows(quota([opus, five, weekly]));
    expect(result.fiveHour).toBe(five);
    expect(result.weekly).toBe(weekly);
    expect(result.extra).toEqual([opus]);
  });
});

describe("tileWindows", () => {
  const span = { start: 0, end: 24 * H };
  it("fills the whole span with consecutive windows anchored on the reset time", () => {
    const tiles = tileWindows(7 * H, 5 * H, span, 3 * H);
    expect(tiles[0]).toEqual({ start: -3 * H, end: 2 * H, state: "past" });
    expect(tiles[1]).toEqual({ start: 2 * H, end: 7 * H, state: "live" });
    expect(tiles[2]?.state).toBe("next");
    // Edge to edge: first starts at/before the span, last ends at/after it, no gaps.
    expect(tiles[0]!.start).toBeLessThanOrEqual(span.start);
    expect(tiles[tiles.length - 1]!.end).toBeGreaterThanOrEqual(span.end);
    tiles.slice(1).forEach((t, i) => expect(t.start).toBe(tiles[i]!.end));
  });
  it("rejects nonsense input", () => {
    expect(tileWindows(NaN, 5 * H, span, 0)).toEqual([]);
    expect(tileWindows(0, 0, span, 0)).toEqual([]);
  });
});

describe("calendarSpan", () => {
  const now = new Date(2026, 10, 25, 15, 0).getTime(); // Wed 25 Nov 2026
  it("weekly covers two weeks from Sunday", () => {
    const span = calendarSpan("weekly", 0, now);
    expect(new Date(span.start).getDay()).toBe(0);
    expect(new Date(span.start).getDate()).toBe(22);
    expect(spanDays(span)).toHaveLength(14);
    expect(new Date(calendarSpan("weekly", 1, now).start).getDate()).toBe(29);
  });
  it("session covers three days from today", () => {
    const span = calendarSpan("session", 0, now);
    expect(new Date(span.start).getDate()).toBe(25);
    expect(spanDays(span)).toHaveLength(3);
  });
});

describe("laneWindow", () => {
  const five = win({ id: "five-hour", kind: "5h", resets_at: "2026-11-29T16:00:00Z", window_seconds: 18000 });
  const weekly = win({ id: "weekly", kind: "weekly", resets_at: "2026-12-02T09:00:00Z", window_seconds: 604800 });
  it("uses the 5-hour window in session mode and the weekly one otherwise", () => {
    expect(laneWindow(quota([five, weekly]), "session")).toBe(five);
    expect(laneWindow(quota([five, weekly]), "weekly")).toBe(weekly);
  });
  it("skips windows without a reset time", () => {
    expect(laneWindow(quota([{ ...weekly, resets_at: null }]), "weekly")).toBeUndefined();
  });
});

describe("upcoming span and columns", () => {
  const now = new Date(2026, 10, 29, 14, 30).getTime();
  it("covers the next 24 hours in 4-hour blocks", () => {
    const span = upcomingSpan("session", now);
    const columns = spanColumns(span, now, 4);
    expect(columns).toHaveLength(6);
    expect(columns[0]!.label).toBe("now");
    expect(columns[5]!.end).toBe(span.end);
  });
  it("splits the next 7 days at local midnight, clipped to the span", () => {
    const span = upcomingSpan("weekly", now);
    const columns = spanColumns(span, now);
    expect(columns).toHaveLength(8); // partial today, six full days, partial last day
    expect(columns[0]!.start).toBe(span.start);
    expect(columns[0]!.today).toBe(true);
    expect(columns[columns.length - 1]!.end).toBe(span.end);
  });
});
