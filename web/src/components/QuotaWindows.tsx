import type { AccountQuota, QuotaWindow } from "../lib/api";
import { formatClock, formatPercent, formatUntil, parseDate } from "../lib/format";
import { mainWindows, remaining } from "../lib/quota";
import { cx, LOW_QUOTA, QuotaBar } from "./ui";

const SOON_MS = 30 * 60_000;

function shortLabel(window: QuotaWindow): string {
  if (window.id === "five-hour") return "5 h";
  if (window.id === "weekly") return "7 d";
  if (window.kind === "monthly") return "30 d";
  return window.label;
}

/** Full window row: label, % left, bar, relative and exact reset time. */
export function QuotaWindowRow({ window, quota, now }: { window: QuotaWindow; quota?: AccountQuota; now: number }) {
  const left = remaining(window, quota);
  const reset = parseDate(window.resets_at);
  const soon = reset ? reset.getTime() - now < SOON_MS : false;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[13px]">
        <span className="font-medium">{window.label}</span>
        <span className={cx("font-mono text-xs tabular", left !== null && left < LOW_QUOTA && "text-warn")}>
          {left === null ? "not reported" : `${formatPercent(left)} left`}
        </span>
      </div>
      <QuotaBar remaining={left} label={`${window.label} quota`} />
      <div className="mt-1.5 flex justify-between gap-3 text-[11px] text-muted">
        <span className={cx(soon && "text-warn")}>{reset ? `Resets ${formatUntil(reset, new Date(now))}` : "Reset time not reported"}</span>
        {reset && <span>{formatClock(reset, new Date(now))}</span>}
      </div>
    </div>
  );
}

// Shared geometry keeps quota columns aligned even when values or labels differ.
const WINDOW_LABEL_WIDTH = 64;
const PERCENT_WIDTH = 96;
const COLUMN_GAP = 8;
const WINDOW_HEIGHT = 14;
const WINDOW_GAP = 6;

export function quotaMiniWidth(barWidth: number): number {
  return WINDOW_LABEL_WIDTH + barWidth + PERCENT_WIDTH + 2 * COLUMN_GAP;
}

/** All account lists reserve room for their largest quota stack, including loading rows. */
export function accountRowHeight(quotas: Array<AccountQuota | undefined>): number {
  const windows = Math.max(2, ...quotas.map((quota) => quota?.windows.length ?? 0));
  return Math.max(72, 24 + windows * WINDOW_HEIGHT + (windows - 1) * WINDOW_GAP);
}

/** Every reported window, in columns shared by all account rows. */
export function QuotaMiniBars({ quota, className, barWidth = 142 }: {
  quota: AccountQuota | undefined;
  className?: string;
  /** Track width, independent of label and percentage length. */
  barWidth?: number;
}) {
  const width = quotaMiniWidth(barWidth);
  if (!quota) return <div style={{ width }} className={cx("text-[11px] text-dim", className)}>Checking quota…</div>;
  const { fiveHour, weekly, extra } = mainWindows(quota);
  const windows = [fiveHour, weekly, ...extra].filter((window): window is QuotaWindow => Boolean(window));
  if (windows.length === 0) {
    const reason = quota.error?.kind === "unsupported" ? "Quota not available yet" : quota.error?.kind === "reconnect" ? "Reconnect to read quota" : "No quota reported";
    return <div style={{ width }} className={cx("text-[11px] text-dim", className)}>{reason}</div>;
  }
  return (
    <div
      className={cx("grid w-max items-center gap-x-2 gap-y-1.5 text-[10px] text-muted", className)}
      style={{ width, gridTemplateColumns: `${WINDOW_LABEL_WIDTH}px ${barWidth}px ${PERCENT_WIDTH}px`, gridAutoRows: WINDOW_HEIGHT }}
    >
      {windows.map((window) => {
        const left = remaining(window, quota);
        return (
          <div key={window.id} className="contents">
            <span className="truncate" title={window.label}>{shortLabel(window)}</span>
            <QuotaBar remaining={left} label={`${window.label} quota`} />
            <span className={cx("shrink-0 font-mono tabular", left !== null && left < LOW_QUOTA && "text-warn")}>
              {left === null ? "Not reported" : `${formatPercent(left)} left`}
            </span>
          </div>
        );
      })}
    </div>
  );
}
