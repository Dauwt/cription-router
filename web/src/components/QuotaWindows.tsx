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
export function QuotaWindowRow({ window, now }: { window: QuotaWindow; now: number }) {
  const left = remaining(window);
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

/** Every reported window. Labels and percentages grow around a fixed-width meter. */
export function QuotaMiniBars({ quota, className, barWidth = 142 }: {
  quota: AccountQuota | undefined;
  className?: string;
  /** Track width, independent of label and percentage length. */
  barWidth?: number;
}) {
  if (!quota) return <div className={cx("text-[11px] text-dim", className)}>Checking quota…</div>;
  const { fiveHour, weekly, extra } = mainWindows(quota);
  const windows = [fiveHour, weekly, ...extra].filter((window): window is QuotaWindow => Boolean(window));
  if (windows.length === 0) {
    const reason = quota.error?.kind === "unsupported" ? "Quota not available yet" : quota.error?.kind === "reconnect" ? "Reconnect to read quota" : "No quota reported";
    return <div className={cx("text-[11px] text-dim", className)}>{reason}</div>;
  }
  return (
    <div
      className={cx("grid w-max items-center gap-x-2 gap-y-1.5 text-[10px] text-muted", className)}
      style={{ gridTemplateColumns: `minmax(26px, max-content) ${barWidth}px max-content` }}
    >
      {windows.map((window) => {
        const left = remaining(window);
        return (
          <div key={window.id} className="contents">
            <span className="max-w-24 break-words" title={window.label}>{shortLabel(window)}</span>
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
