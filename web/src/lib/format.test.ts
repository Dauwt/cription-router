import { describe, expect, it } from "vitest";
import {
  formatClock,
  formatCompact,
  formatCount,
  formatDuration,
  formatPercent,
  formatSince,
  formatUntil,
  parseDate,
} from "./format";

const m = 60_000;
const h = 60 * m;
const d = 24 * h;

describe("formatDuration", () => {
  it.each([
    [-5_000, "0 s"],
    [45_000, "45 s"],
    [18 * m, "18 m"],
    [2 * h, "2 h"],
    [2 * h + 10 * m, "2 h 10 m"],
    [3 * d, "3 d"],
    [3 * d + 2 * h + 59 * m, "3 d 2 h"],
  ])("%d ms → %s", (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });
});

describe("relative times", () => {
  const now = new Date(2026, 10, 29, 14, 20);
  it("describes the future", () => {
    expect(formatUntil(new Date(now.getTime() + 18 * m), now)).toBe("in 18 m");
    expect(formatUntil(new Date(now.getTime() + 20_000), now)).toBe("in under a minute");
    expect(formatUntil(new Date(now.getTime() - m), now)).toBe("now");
  });
  it("describes the past", () => {
    expect(formatSince(new Date(now.getTime() - 2 * m), now)).toBe("2 m ago");
    expect(formatSince(new Date(now.getTime() - 10_000), now)).toBe("just now");
  });
});

describe("formatClock", () => {
  const now = new Date(2026, 10, 29, 14, 20); // Sun 29 Nov 2026
  it("uses Today / Tomorrow / Yesterday near the present", () => {
    expect(formatClock(new Date(2026, 10, 29, 14, 38), now, "en-GB")).toBe("Today 14:38");
    expect(formatClock(new Date(2026, 10, 30, 9, 0), now, "en-GB")).toBe("Tomorrow 09:00");
    expect(formatClock(new Date(2026, 10, 28, 22, 10), now, "en-GB")).toBe("Yesterday 22:10");
  });
  it("falls back to weekday and date", () => {
    expect(formatClock(new Date(2026, 11, 2, 9, 0), now, "en-GB")).toBe("Wed 2 Dec 09:00");
  });
});

describe("numbers", () => {
  it("formats counts and compact values", () => {
    expect(formatCount(1284)).toBe("1,284");
    expect(formatCompact(41_200_000)).toBe("41.2M");
    expect(formatCompact(9_700)).toBe("9.7K");
    expect(formatCompact(2_000)).toBe("2K");
    expect(formatCompact(312)).toBe("312");
  });
  it("clamps percentages", () => {
    expect(formatPercent(0.623)).toBe("62.3%");
    expect(formatPercent(1.4)).toBe("100%");
    expect(formatPercent(-1)).toBe("0%");
  });
});

describe("parseDate", () => {
  it("rejects empty, invalid and Go zero dates", () => {
    expect(parseDate(undefined)).toBeNull();
    expect(parseDate("nope")).toBeNull();
    expect(parseDate("0001-01-01T00:00:00Z")).toBeNull();
    expect(parseDate("2026-11-29T14:38:00Z")?.toISOString()).toBe("2026-11-29T14:38:00.000Z");
  });
});
