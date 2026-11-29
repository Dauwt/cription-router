import { useState } from "react";
import type { AccountQuota, Credential } from "../lib/api";
import { accountName } from "../lib/accounts";
import { formatClock, parseDate } from "../lib/format";
import { calendarSpan, laneWindow, remaining, spanDays, spanPercent, tileWindows, type CalendarMode, type Span } from "../lib/quota";
import { ProviderIcon } from "./ProviderIcon";
import { cx, LOW_QUOTA, PanelTitle, Segmented, Surface } from "./ui";

const modeOptions = [
  { value: "session" as const, label: "5-hour · 3 days" },
  { value: "weekly" as const, label: "Weekly · 2 weeks" },
];

/**
 * One lane per account; each bar is one full quota window, from when it opened to when it
 * resets, tiled edge to edge across the visible range. The fill on the current window is
 * how much of it is used. Accounts without a reported reset stay empty rather than guessed.
 */
export function ResetCalendar({ quotas, accounts, now }: { quotas: AccountQuota[]; accounts: Credential[]; now: number }) {
  const [mode, setMode] = useState<CalendarMode>("weekly");
  const [offset, setOffset] = useState(0);
  const span = calendarSpan(mode, offset, now);
  const days = spanDays(span);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const lanes = quotas.filter((q) => byId.has(q.auth_id));
  const fmt = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

  return (
    <Surface className="p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <PanelTitle>
          Reset calendar
          <span className="mt-0.5 block font-sans text-xs text-muted">
            {fmt(new Date(span.start))} – {fmt(new Date(span.end - 1))}
          </span>
        </PanelTitle>
        <div className="flex items-center gap-2">
          <Segmented
            label="Calendar mode"
            options={modeOptions}
            value={mode}
            onChange={(value) => {
              setMode(value);
              setOffset(0);
            }}
          />
          <div className="flex rounded-md bg-surface-2 p-0.5 text-xs">
            <button type="button" aria-label="Earlier" onClick={() => setOffset((o) => o - 1)} className="rounded-[5px] px-2 py-1 text-muted hover:text-ink">
              ‹
            </button>
            <button type="button" onClick={() => setOffset(0)} className={cx("rounded-[5px] px-2 py-1", offset === 0 ? "text-dim" : "text-muted hover:text-ink")}>
              Today
            </button>
            <button type="button" aria-label="Later" onClick={() => setOffset((o) => o + 1)} className="rounded-[5px] px-2 py-1 text-muted hover:text-ink">
              ›
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-[168px_1fr] items-center gap-x-3 gap-y-1.5">
        <span />
        <div className="grid text-center text-[10px] text-dim" style={{ gridTemplateColumns: `repeat(${days.length}, 1fr)` }}>
          {days.map((day) => {
            const isToday = new Date(now).toDateString() === day.toDateString();
            return (
              <span key={day.getTime()} className={cx(isToday && "text-accent")}>
                <span className={cx("block text-[11px] font-medium", isToday ? "text-accent" : "text-muted")}>{day.getDate()}</span>
                {day.toLocaleDateString(undefined, { weekday: "short" })}
              </span>
            );
          })}
        </div>

        {lanes.length === 0 && (
          <>
            <span />
            <p className="py-3 text-xs text-dim">No account reports quota yet.</p>
          </>
        )}

        {lanes.map((quota) => {
          const account = byId.get(quota.auth_id)!;
          const window = laneWindow(quota, mode);
          return (
            <Lane
              key={quota.auth_id}
              name={accountName(account, accounts)}
              provider={account.provider}
              subtitle={[quota.plan, window?.label].filter(Boolean).join(" · ") || "no window"}
              quota={quota}
              mode={mode}
              span={span}
              days={days.length}
              now={now}
            />
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap gap-4 text-[11px] text-muted">
        <span className="flex items-center gap-1.5">
          <i className="inline-block h-2 w-4 rounded-sm bg-[#3c4433]" />
          current window (fill = used)
        </span>
        <span className="flex items-center gap-1.5">
          <i className="inline-block h-2 w-4 rounded-sm bg-ok/20" />
          upcoming
        </span>
        <span className="flex items-center gap-1.5">
          <i className="inline-block h-2.5 w-0.5 bg-accent" />
          now
        </span>
      </div>
    </Surface>
  );
}

function Lane({
  name,
  provider,
  subtitle,
  quota,
  mode,
  span,
  days,
  now,
}: {
  name: string;
  provider: string;
  subtitle: string;
  quota: AccountQuota;
  mode: CalendarMode;
  span: Span;
  days: number;
  now: number;
}) {
  const window = laneWindow(quota, mode);
  const reset = window ? parseDate(window.resets_at) : null;
  const tiles = window && reset ? tileWindows(reset.getTime(), window.window_seconds * 1000, span, now) : [];
  const left = window ? remaining(window) : null;
  const firstNext = tiles.find((t) => t.state === "next");
  const nowInSpan = now >= span.start && now < span.end;

  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <ProviderIcon provider={provider} size={20} />
        <div className="min-w-0">
          <div className="truncate font-serif text-[14px] leading-tight">{name}</div>
          <div className="truncate text-[10px] text-muted">{subtitle}</div>
        </div>
      </div>
      <div
        className="relative h-7 overflow-hidden rounded-md bg-surface-2"
        style={{ backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent calc(${100 / days}% - 1px), rgba(255,255,255,0.03) calc(${100 / days}% - 1px), rgba(255,255,255,0.03) ${100 / days}%)` }}
      >
        {tiles.length === 0 && (
          <span className="absolute inset-0 flex items-center pl-3 text-[10.5px] text-dim italic">
            {quota.error && quota.error.kind !== "no_data" ? quota.error.message : mode === "session" ? "No 5-hour window counting down" : "No weekly window counting down"}
          </span>
        )}
        {tiles.map((tile) => {
          const from = Math.max(0, spanPercent(tile.start, span));
          const to = Math.min(100, spanPercent(tile.end, span));
          const used = window?.used_percent ?? 0;
          const low = left !== null && left < LOW_QUOTA;
          return (
            <div
              key={tile.start}
              title={`${formatClock(new Date(tile.start), new Date(now))} → ${formatClock(new Date(tile.end), new Date(now))}`}
              className={cx(
                "absolute top-1 bottom-1 flex items-center overflow-hidden rounded px-1.5 text-[10px] whitespace-nowrap",
                tile.state === "live" && "bg-[#3c4433] text-ink",
                tile.state === "next" && "bg-ok/12 text-muted",
                tile.state === "past" && "bg-white/[0.035] text-dim",
              )}
              style={{ left: `calc(${from}% + 1px)`, width: `calc(${to - from}% - 2px)` }}
            >
              {tile.state === "live" && (
                <span
                  aria-hidden
                  className={cx("absolute inset-y-0 left-0 opacity-55 transition-[width] duration-500", low ? "bg-warn" : "bg-ok")}
                  style={{ width: `${Math.min(100, used)}%` }}
                />
              )}
              <span className="relative truncate [text-shadow:0_0_4px_#1e211c]">
                {tile.state === "live"
                  ? `${Math.round(used)}% used · resets ${formatClock(new Date(tile.end), new Date(now))}`
                  : tile === firstNext
                    ? "next window"
                    : ""}
              </span>
            </div>
          );
        })}
        {nowInSpan && <div aria-hidden className="absolute top-0 bottom-0 w-0.5 bg-accent" style={{ left: `${spanPercent(now, span)}%` }} />}
      </div>
    </>
  );
}
