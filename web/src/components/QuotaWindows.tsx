import type { AccountQuota, QuotaWindow } from "../lib/api";
import { formatClock, formatUntil, parseDate } from "../lib/format";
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
          {left === null ? "not reported" : `${Math.round(left * 100)}% left`}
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

/** Compact version for list rows: the 5-hour and weekly bars stacked, with tiny labels. */
export function QuotaMiniBars({ quota, className }: { quota: AccountQuota | undefined; className?: string }) {
  if (!quota) return <div className={cx("text-[11px] text-dim", className)}>Checking quota…</div>;
  const { fiveHour, weekly } = mainWindows(quota);
  if (!fiveHour && !weekly) {
    const reason = quota.error?.kind === "unsupported" ? "Quota not available yet" : quota.error?.kind === "reconnect" ? "Reconnect to read quota" : "No quota reported";
    return <div className={cx("text-[11px] text-dim", className)}>{reason}</div>;
  }
  return (
    <div className={cx("grid grid-cols-[26px_1fr] items-center gap-x-2 gap-y-1.5 text-[10px] text-muted", className)}>
      {[fiveHour, weekly].map(
        (window) =>
          window && (
            <span key={window.id} className="contents">
              <span title={window.label}>{shortLabel(window)}</span>
              <QuotaBar remaining={remaining(window)} label={`${window.label} quota`} />
            </span>
          ),
      )}
    </div>
  );
}
