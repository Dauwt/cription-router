import { useState, type ReactNode } from "react";
import type { AccountQuota, Credential, QuotaWindow } from "../lib/api";
import { accountName } from "../lib/accounts";
import { formatClock, parseDate } from "../lib/format";
import { resolveAppearance } from "../lib/appearance";
import { calendarSpan, laneWindow, mainWindows, remaining, spanColumns, spanDays, spanPercent, tileWindows, upcomingSpan, type CalendarMode, type Column, type Span } from "../lib/quota";
import { AccountIcon } from "./AccountIdentity";
import { cx, LOW_QUOTA, Segmented, Surface } from "./ui";

const modeOptions = [
  { value: "weekly" as const, label: "Weekly" },
  { value: "session" as const, label: "5-hour" },
];

const LANE_HEAD = 248;
/** Below this share of the visible range, a current-window bar only shows its percentage. */
const NARROW_PERCENT = 16;

/**
 * Reset calendar. One lane per account; every bar is one full quota window, from when it
 * opened to when it resets, tiled edge to edge across the range. The current window shows
 * how much is left and when it resets; each upcoming window shows its own reset time.
 * Accounts without a reported reset stay empty rather than guessed.
 */
export function ResetCalendar({
  quotas,
  accounts,
  now,
  initialMode = "weekly",
}: {
  quotas: AccountQuota[];
  accounts: Credential[];
  now: number;
  initialMode?: CalendarMode;
}) {
  const [mode, setMode] = useState<CalendarMode>(initialMode);
  const [offset, setOffset] = useState(0);
  const span = calendarSpan(mode, offset, now);
  const days = spanDays(span);
  const columns = spanColumns(span, now);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const lanes = quotas.filter((q) => byId.has(q.auth_id));
  const todayKey = new Date(now).toDateString();
  const range = `${fmtDay(new Date(span.start))} – ${fmtDay(new Date(span.end - 1))}`;

  return (
    <Surface className="overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-4 px-6 pt-5 pb-4">
        <div>
          <h2 className="font-serif text-[22px] font-normal">Reset calendar</h2>
          <p className="mt-0.5 text-xs text-muted">
            {range} · {mode === "weekly" ? "two weeks" : "three days"}
            {offset === 0 ? " · current" : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-md bg-surface-2 p-0.5 text-xs">
            <button type="button" aria-label="Earlier" onClick={() => setOffset((o) => o - 1)} className="rounded-[5px] px-2.5 py-1 text-muted hover:text-ink">
              ‹
            </button>
            <button type="button" onClick={() => setOffset(0)} disabled={offset === 0} className="rounded-[5px] px-2.5 py-1 text-muted hover:text-ink disabled:text-dim">
              Today
            </button>
            <button type="button" aria-label="Later" onClick={() => setOffset((o) => o + 1)} className="rounded-[5px] px-2.5 py-1 text-muted hover:text-ink">
              ›
            </button>
          </div>
          <Segmented
            label="Calendar mode"
            options={modeOptions}
            value={mode}
            onChange={(value) => {
              setMode(value);
              setOffset(0);
            }}
          />
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-[960px]">
          {/* Axis */}
          <div className="flex bg-surface-2/60">
            <div className="flex shrink-0 items-end px-6 pb-2.5 text-[10px] font-medium tracking-[0.08em] text-muted uppercase" style={{ width: LANE_HEAD }}>
              Account
            </div>
            <div className="grid flex-1" style={{ gridTemplateColumns: `repeat(${days.length}, 1fr)` }}>
              {days.map((day, i) => {
                const today = day.toDateString() === todayKey;
                return (
                  <div key={day.getTime()} className={cx("px-1 py-2.5 text-center", i % 2 === 1 && "bg-white/[0.015]", today && "bg-accent/10")}>
                    <div className={cx("text-[10px] uppercase", today ? "text-accent" : "text-dim")}>{day.toLocaleDateString(undefined, { weekday: "short" })}</div>
                    <div className={cx("mt-0.5 font-serif text-[15px]", today ? "text-accent" : "text-ink")}>
                      {day.getDate()} <span className="text-[11px] text-muted">{day.toLocaleDateString(undefined, { month: "short" })}</span>
                    </div>
                    {mode === "session" && (
                      <div className="mt-1 grid grid-cols-4 text-[9px] text-dim tabular">
                        <span>00</span>
                        <span>06</span>
                        <span>12</span>
                        <span>18</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {lanes.length === 0 && <p className="px-6 py-8 text-sm text-dim">No account reports quota yet.</p>}
          {lanes.map((quota, index) => (
            <Lane
              key={quota.auth_id}
              account={byId.get(quota.auth_id)!}
              accounts={accounts}
              quota={quota}
              mode={mode}
              span={span}
              columns={columns}
              now={now}
              striped={index % 2 === 1}
              timesOnly={mode === "session"}
            />
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-5 px-6 py-4 text-[11px] text-muted">
        <Legend swatch={<i className="block h-2.5 w-5 rounded-sm bg-ok/70" />} label="current window (fill = used)" />
        <Legend swatch={<i className="block h-2.5 w-5 rounded-sm bg-ok/15" />} label="upcoming" />
        <Legend swatch={<i className="block h-2.5 w-5 rounded-sm bg-white/[0.05]" />} label="elapsed" />
        <Legend swatch={<i className="block h-3 w-0.5 bg-ink" />} label="now" />
      </div>
    </Surface>
  );
}

function Legend({ swatch, label }: { swatch: ReactNode; label: string }) {
  return (
    <span className="flex items-center gap-2">
      {swatch}
      {label}
    </span>
  );
}

function hhmm(t: number): string {
  return new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
}

function fmtDay(d: Date): string {
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

function WindowChip({ window, quota, label }: { window?: QuotaWindow; quota: AccountQuota; label: string }) {
  if (!window) return null;
  const left = remaining(window, quota);
  return (
    <span className="rounded-[5px] bg-surface-2 px-1.5 py-0.5 text-[10.5px] whitespace-nowrap text-muted">
      {label}{" "}
      <span className={cx("font-mono tabular", left !== null && left < LOW_QUOTA ? "text-warn" : "text-ink")}>
        {left === null ? "—" : `${Math.round(left * 100)}%`}
      </span>
    </span>
  );
}

function Lane({
  account,
  accounts,
  quota,
  mode,
  span,
  columns,
  now,
  striped,
  timesOnly = false,
  headWidth = LANE_HEAD,
  compact = false,
}: {
  account: Credential;
  accounts: Credential[];
  quota: AccountQuota;
  mode: CalendarMode;
  span: Span;
  /** Background columns (days or hour blocks), positioned by time. */
  columns: Column[];
  now: number;
  striped: boolean;
  /** Label upcoming windows with just their opening time (many short windows in view). */
  timesOnly?: boolean;
  headWidth?: number;
  compact?: boolean;
}) {
  const color = resolveAppearance(account).color;
  const window = laneWindow(quota, mode);
  const reset = window ? parseDate(window.resets_at) : null;
  const tiles = window && reset ? tileWindows(reset.getTime(), window.window_seconds * 1000, span, now) : [];
  const left = window ? remaining(window, quota) : null;
  const low = left !== null && left < LOW_QUOTA;
  const { fiveHour, weekly } = mainWindows(quota);
  const nowInSpan = now >= span.start && now < span.end;
  const clock = (t: number) => formatClock(new Date(t), new Date(now));
  // A current window close to its reset is too narrow for its label: show just the
  // percentage there and move the reset time onto the next window, which starts at that moment.
  const liveTile = tiles.find((t) => t.state === "live");
  const liveNarrow = liveTile ? Math.min(100, spanPercent(liveTile.end, span)) - Math.max(0, spanPercent(liveTile.start, span)) < NARROW_PERCENT : false;

  return (
    <div className={cx("flex", compact ? "min-h-[56px]" : "min-h-[68px]", striped && "bg-white/[0.012]", account.disabled && "opacity-55")}>
      <div className={cx("flex shrink-0 flex-col justify-center gap-1.5 py-3", compact ? "px-5" : "px-6")} style={{ width: headWidth }}>
        <div className="flex min-w-0 items-center gap-2">
          <AccountIcon account={account} size={20} />
          <span className="truncate font-serif text-[15px]">{accountName(account, accounts)}</span>
          {quota.plan && <span className="shrink-0 text-[10.5px] text-muted">{quota.plan}</span>}
        </div>
        <div className="flex flex-wrap gap-1">
          <WindowChip window={fiveHour} quota={quota} label="5 h" />
          <WindowChip window={weekly} quota={quota} label="7 d" />
          {!fiveHour && !weekly && <span className="text-[10.5px] text-dim">{quota.error?.kind === "unsupported" ? "quota not available yet" : "no quota reported"}</span>}
        </div>
      </div>

      <div className={cx("relative min-w-0 flex-1", compact && "overflow-hidden")}>
        {/* Columns: tint only, no lines. */}
        {columns.map((column, i) => (
          <div
            key={column.start}
            aria-hidden
            className={cx("absolute inset-y-0", i % 2 === 1 && "bg-white/[0.015]", column.today && "bg-accent/[0.05]")}
            style={{ left: `${spanPercent(column.start, span)}%`, width: `${spanPercent(column.end, span) - spanPercent(column.start, span)}%` }}
          />
        ))}

        {tiles.length === 0 && (
          <span className="absolute inset-0 flex items-center pl-4 text-xs text-dim italic">
            {quota.error && quota.error.kind !== "no_data" && quota.error.kind !== "unsupported"
              ? quota.error.message
              : mode === "session"
                ? "No 5-hour window counting down"
                : "No weekly window counting down"}
          </span>
        )}

        {tiles.map((tile, index) => {
          const from = Math.max(0, spanPercent(tile.start, span));
          const to = Math.min(100, spanPercent(tile.end, span));
          const usedWidth = window?.used_percent === null || window?.used_percent === undefined ? 0 : window.used_percent;
          // The fill covers the used part of the whole window, clipped to what's visible.
          const visibleStart = Math.max(tile.start, span.start);
          const fillEnd = tile.start + (usedWidth / 100) * (tile.end - tile.start);
          const fillPct = Math.max(0, Math.min(100, ((fillEnd - visibleStart) / (Math.min(tile.end, span.end) - visibleStart)) * 100));
          const isFirstNext = tile.state === "next" && tiles[index - 1]?.state === "live";
          const pct = left === null ? "?" : `${Math.round(left * 100)}%`;
          let text = "";
          if (to - from < 2.5) {
            // Too narrow for any text (minutes left in the range); the lane chips show the numbers.
          } else if (timesOnly) {
            // Many short windows: label each with the time it opens, which is when the previous one
            // resets. The day and hour are already on the axis.
            if (tile.state === "live") text = pct;
            else if (tile.state === "next") text = hhmm(tile.start);
          } else if (tile.state === "live") {
            text = liveNarrow ? pct : `${pct} left · resets ${clock(tile.end)}`;
          } else if (tile.state === "next") {
            if (isFirstNext && liveNarrow) {
              // Short bars (e.g. 5-hour windows in a 24-hour view) only have room for the current reset.
              text = to - from < 30 ? `current resets ${clock(tile.start)}` : `current resets ${clock(tile.start)} · next resets ${clock(tile.end)}`;
            } else {
              text = `resets ${clock(tile.end)}`;
            }
          }
          return (
            <div
              key={tile.start}
              title={`${clock(tile.start)} → ${clock(tile.end)}`}
              className={cx(
                "absolute top-1/2 flex h-8 -translate-y-1/2 items-center overflow-hidden rounded-md text-[11.5px] whitespace-nowrap tabular",
                timesOnly ? "justify-center px-1" : "px-2.5",
                tile.state === "past" && "bg-white/[0.045] text-dim",
              )}
              style={{
                left: `calc(${from}% + 2px)`,
                width: `calc(${to - from}% - 4px)`,
                ...(tile.state === "live" ? { background: `color-mix(in srgb, ${color} 22%, transparent)` } : {}),
                ...(tile.state === "next" ? { background: `color-mix(in srgb, ${color} 9%, transparent)` } : {}),
              }}
            >
              {tile.state === "live" && (
                <span
                  aria-hidden
                  className="absolute inset-y-0 left-0 transition-[width] duration-500"
                  style={{ width: `${fillPct}%`, background: low ? "var(--color-warn)" : color, opacity: 0.75 }}
                />
              )}
              <span className={cx("relative truncate", tile.state === "live" ? "font-medium text-ink [text-shadow:0_1px_3px_rgba(0,0,0,0.55)]" : "text-muted")}>
                {text}
              </span>
            </div>
          );
        })}

        {nowInSpan && (
          <div aria-hidden className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-ink/80" style={{ left: `${spanPercent(now, span)}%` }}>
            <span className="absolute -top-0.5 -left-[3px] size-2 rounded-full bg-ink" />
          </div>
        )}
      </div>
    </div>
  );
}

const upcomingModes = [
  { value: "session" as const, label: "5-hour · next 24 h" },
  { value: "weekly" as const, label: "Weekly · next 7 days" },
];

/**
 * Overview panel: the same lanes as the reset calendar, starting now and looking ahead.
 * Every lane is tiled edge to edge with consecutive windows.
 */
export function UpcomingResets({ quotas, accounts, now }: { quotas: AccountQuota[]; accounts: Credential[]; now: number }) {
  const [mode, setMode] = useState<CalendarMode>("session");
  const span = upcomingSpan(mode, now);
  const columns = mode === "session" ? spanColumns(span, now, 4) : spanColumns(span, now);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const lanes = quotas.filter((q) => byId.has(q.auth_id) && !byId.get(q.auth_id)!.disabled);
  const head = 200;

  return (
    <Surface className="overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-3">
        <h3 className="font-serif text-lg font-normal">Upcoming resets</h3>
        <Segmented label="Window" options={upcomingModes} value={mode} onChange={setMode} />
      </div>
      <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="Upcoming resets">
        <div className="min-w-[640px]">
          <div className="flex bg-surface-2">
            <div className="shrink-0" style={{ width: head }} />
            <div className="relative h-8 flex-1 overflow-hidden">
              {columns.map((column) => (
                <span
                  key={column.start}
                  className={cx("absolute top-0 flex h-full items-center pl-1.5 text-[10.5px] whitespace-nowrap", column.today ? "text-accent" : "text-dim")}
                  style={{ left: `${spanPercent(column.start, span)}%` }}
                >
                  {column.sublabel ? `${column.label} ${column.sublabel}` : column.label}
                </span>
              ))}
            </div>
          </div>
          {lanes.length === 0 && <p className="px-5 py-6 text-sm text-dim">No switched-on account reports quota yet.</p>}
          {lanes.map((quota, index) => (
            <Lane
              key={quota.auth_id}
              account={byId.get(quota.auth_id)!}
              accounts={accounts}
              quota={quota}
              mode={mode}
              span={span}
              columns={columns}
              now={now}
              striped={index % 2 === 1}
              headWidth={head}
              compact
            />
          ))}
        </div>
      </div>
    </Surface>
  );
}
