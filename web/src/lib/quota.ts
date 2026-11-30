import type { AccountQuota, QuotaWindow, ResetCredit } from "./api";
import { parseDate } from "./format";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Fraction left (0–1), or null when the provider didn't report usage. */
export function remaining(window: QuotaWindow, quota?: AccountQuota): number | null {
  // A fresh session allowance cannot be used while the account's weekly limit is exhausted.
  // Model-specific weekly limits do not block the entire account.
  if ((window.id === "five-hour" || window.kind === "5h") &&
      quota?.windows.some((w) => w.id === "weekly" && w.used_percent !== null && w.used_percent >= 100)) {
    return 0;
  }
  return window.used_percent === null ? null : Math.min(1, Math.max(0, 1 - window.used_percent / 100));
}

/**
 * The two windows shown everywhere (5-hour and weekly), plus the rest ("extra limits").
 * Weekly prefers the general weekly window over model-specific ones (Opus, Sonnet).
 */
export function mainWindows(quota: AccountQuota | undefined): { fiveHour?: QuotaWindow; weekly?: QuotaWindow; extra: QuotaWindow[] } {
  const windows = quota?.windows ?? [];
  const fiveHour = windows.find((w) => w.id === "five-hour") ?? windows.find((w) => w.kind === "5h");
  const weekly =
    windows.find((w) => w.id === "weekly") ??
    windows.find((w) => w.kind === "weekly" && w !== fiveHour) ??
    windows.find((w) => w.kind === "monthly" && w !== fiveHour);
  return { fiveHour, weekly, extra: windows.filter((w) => w !== fiveHour && w !== weekly) };
}

// ---- Reset calendar ---------------------------------------------------------------

export type CalendarMode = "session" | "weekly";

export type Span = { start: number; end: number };

/**
 * Visible range. Weekly: two weeks from the Sunday of this week, moving a week per step.
 * Session (5-hour): three days from today's midnight, moving a day per step.
 */
export function calendarSpan(mode: CalendarMode, offset: number, now: number): Span {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (mode === "session") {
    const start = new Date(today);
    start.setDate(start.getDate() + offset);
    const end = new Date(start);
    end.setDate(end.getDate() + 3);
    return { start: start.getTime(), end: end.getTime() };
  }
  const start = new Date(today);
  start.setDate(start.getDate() - start.getDay() + offset * 7);
  const end = new Date(start);
  end.setDate(end.getDate() + 14);
  return { start: start.getTime(), end: end.getTime() };
}

/** Overview: from now, the next 24 hours (5-hour mode) or the next 7 days (weekly). */
export function upcomingSpan(mode: CalendarMode, now: number): Span {
  return { start: now, end: now + (mode === "session" ? DAY : 7 * DAY) };
}

export type Column = { start: number; end: number; label: string; sublabel?: string; today: boolean };

/** Background columns for a span: local days, or fixed-hour blocks (e.g. every 4 hours). */
export function spanColumns(span: Span, now: number, blockHours?: number): Column[] {
  const columns: Column[] = [];
  const todayKey = new Date(now).toDateString();
  if (blockHours) {
    for (let t = span.start, i = 0; t < span.end && i < 48; t += blockHours * HOUR, i++) {
      columns.push({ start: t, end: Math.min(span.end, t + blockHours * HOUR), label: i === 0 ? "now" : `+${i * blockHours} h`, today: false });
    }
    return columns;
  }
  const cursor = new Date(span.start);
  cursor.setHours(0, 0, 0, 0);
  while (cursor.getTime() < span.end && columns.length < 31) {
    const start = cursor.getTime();
    cursor.setDate(cursor.getDate() + 1);
    const day = new Date(start);
    columns.push({
      start: Math.max(start, span.start),
      end: Math.min(cursor.getTime(), span.end),
      label: day.toLocaleDateString(undefined, { weekday: "short" }),
      sublabel: String(day.getDate()),
      today: day.toDateString() === todayKey,
    });
  }
  return columns;
}

/** Day boundaries inside a span (local time), for the axis. */
export function spanDays(span: Span): Date[] {
  const days: Date[] = [];
  const cursor = new Date(span.start);
  while (cursor.getTime() < span.end && days.length < 31) {
    days.push(new Date(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

export type TiledWindow = { start: number; end: number; state: "past" | "live" | "next" };

/**
 * Tile consecutive windows of `length` ms, anchored on a known reset time, across the
 * whole span (backwards and forwards), so a lane is filled edge to edge.
 */
export function tileWindows(resetAt: number, length: number, span: Span, now: number): TiledWindow[] {
  if (!Number.isFinite(resetAt) || !(length > 0) || !(span.end > span.start)) return [];
  if (Math.ceil((span.end - span.start) / length) + 2 > 1000) return [];
  let end = resetAt + Math.ceil((span.start - resetAt) / length) * length;
  const tiles: TiledWindow[] = [];
  while (end - length < span.end) {
    const start = end - length;
    tiles.push({ start, end, state: end <= now ? "past" : start <= now ? "live" : "next" });
    end += length;
  }
  return tiles;
}

/** Which window a calendar lane draws for an account in this mode (needs a reset time and a length). */
export function laneWindow(quota: AccountQuota, mode: CalendarMode): QuotaWindow | undefined {
  const usable = quota.windows.filter((w) => w.resets_at && w.window_seconds > 0);
  if (mode === "session") {
    return usable.find((w) => w.id === "five-hour") ?? usable.find((w) => w.kind === "5h");
  }
  const preferred = usable.find((w) => w.id === "weekly");
  if (preferred) return preferred;
  const maxSeconds = 14 * 24 * 3600;
  return usable
    .filter((w) => w.window_seconds <= maxSeconds && w.kind !== "5h")
    .sort((a, b) => b.window_seconds - a.window_seconds || (parseDate(a.resets_at)?.getTime() ?? 0) - (parseDate(b.resets_at)?.getTime() ?? 0))[0];
}

/** Position helpers: percentage of the span. */
export function spanPercent(t: number, span: Span): number {
  return ((t - span.start) / (span.end - span.start)) * 100;
}

export const calendarDays = { session: 3, weekly: 14 } as const;
export const msPerDay = DAY;

/** Usable provider reset credits, retaining grants with no reported expiration. */
export function availableResets(
  credits: ResetCredit[],
  now: number,
): ResetCredit[] {
  return credits.filter(
    (credit) =>
      credit.remaining > 0 &&
      (!credit.expires_at ||
        (parseDate(credit.expires_at)?.getTime() ?? 0) > now),
  );
}
