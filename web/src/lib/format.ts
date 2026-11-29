// Shared formatting so durations, reset times and counts read the same everywhere.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Compact duration: "45 s", "18 m", "2 h 10 m", "3 d 2 h". Negative values clamp to zero. */
export function formatDuration(ms: number): string {
  const value = Math.max(0, ms);
  if (value < MINUTE) return `${Math.floor(value / 1000)} s`;
  if (value < HOUR) return `${Math.floor(value / MINUTE)} m`;
  if (value < DAY) {
    const hours = Math.floor(value / HOUR);
    const minutes = Math.floor((value % HOUR) / MINUTE);
    return minutes ? `${hours} h ${minutes} m` : `${hours} h`;
  }
  const days = Math.floor(value / DAY);
  const hours = Math.floor((value % DAY) / HOUR);
  return hours ? `${days} d ${hours} h` : `${days} d`;
}

/** "in 18 m", or "now" once the moment has passed. */
export function formatUntil(target: Date, now: Date = new Date()): string {
  const delta = target.getTime() - now.getTime();
  if (delta <= 0) return "now";
  if (delta < MINUTE) return "in under a minute";
  return `in ${formatDuration(delta)}`;
}

/** "18 m ago", or "just now" within the last minute. */
export function formatSince(past: Date, now: Date = new Date()): string {
  const delta = now.getTime() - past.getTime();
  if (delta < MINUTE) return "just now";
  return `${formatDuration(delta)} ago`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * Exact wall-clock time relative to today: "Today 14:38", "Tomorrow 09:00",
 * "Yesterday 22:10", otherwise "Tue 2 Dec 09:00".
 */
export function formatClock(target: Date, now: Date = new Date(), locale?: string): string {
  const time = target.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  const days = Math.round((startOfDay(target) - startOfDay(now)) / DAY);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  if (days === -1) return `Yesterday ${time}`;
  const date = target.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });
  return `${date.replace(",", "")} ${time}`;
}

/** 1284 → "1,284". */
export function formatCount(value: number, locale?: string): string {
  return Math.round(value).toLocaleString(locale ?? "en-US");
}

/** 41_200_000 → "41.2M", 9_700 → "9.7K", 312 → "312". */
export function formatCompact(value: number): string {
  const abs = Math.abs(value);
  const units: Array<[number, string]> = [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ];
  for (const [size, suffix] of units) {
    if (abs >= size) {
      const scaled = value / size;
      const text = scaled >= 100 ? scaled.toFixed(0) : scaled.toFixed(1).replace(/\.0$/, "");
      return `${text}${suffix}`;
    }
  }
  return String(Math.round(value));
}

/** Preserve percentage decimals without binary arithmetic noise; clamp to 0–100%. */
export function formatPercent(fraction: number): string {
  return `${Number((Math.min(1, Math.max(0, fraction)) * 100).toFixed(10))}%`;
}

/** Parse an optional ISO timestamp from the API; invalid or zero dates become null. */
export function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getFullYear() <= 1) return null;
  return date;
}
