import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { niceTicks, type SeriesInfo } from "../lib/activity";
import { cx } from "./ui";

const DEFAULT_HEIGHT = 260;
const PAD = { top: 12, right: 8, bottom: 26, left: 52 };
const SEGMENT_GAP = 2;
const RADIUS = 4;

type Props = {
  series: SeriesInfo[];
  /** values[bucket][series] */
  values: number[][];
  /** Label for an x tick at this bucket, or null for none. */
  tickLabel: (index: number) => string | null;
  /** Full description of a bucket for the tooltip ("Today 14:00–15:00"). */
  bucketTitle: (index: number) => string;
  formatValue: (value: number) => string;
  emptyText: string;
  height?: number;
};

/** Rounded-top bar path anchored to the baseline (square bottom). */
function topRoundedRect(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export function StackedBarChart({ series, values, tickLabel, bucketTitle, formatValue, emptyText, height: HEIGHT = DEFAULT_HEIGHT }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(Math.max(320, entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const totals = values.map((row) => row.reduce((a, b) => a + b, 0));
  const max = Math.max(0, ...totals);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1]!;
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const n = Math.max(1, values.length);
  const slot = plotW / n;
  const barW = Math.max(2, Math.min(28, slot * 0.72));
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const empty = max === 0;

  const onKey = (event: KeyboardEvent) => {
    if (event.key === "ArrowRight") setHover((h) => Math.min(n - 1, (h ?? -1) + 1));
    else if (event.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? n) - 1));
    else if (event.key === "Escape") setHover(null);
    else return;
    event.preventDefault();
  };

  const tooltipLeft = hover === null ? 0 : PAD.left + slot * hover + slot / 2;

  return (
    <div ref={box} className="relative" onMouseLeave={() => setHover(null)}>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label="Stacked bar chart of activity per account"
        tabIndex={0}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
        className="block focus-visible:outline-none"
      >
        {/* Recessive grid and y-axis labels */}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="rgba(236,235,228,0.06)" />
            <text x={PAD.left - 10} y={y(t)} dy="0.32em" textAnchor="end" className="fill-dim text-[10.5px] tabular">
              {formatValue(t)}
            </text>
          </g>
        ))}

        {hover !== null && <rect x={PAD.left + slot * hover} y={PAD.top} width={slot} height={plotH} fill="rgba(236,235,228,0.04)" rx={4} />}

        {values.map((row, i) => {
          const x = PAD.left + slot * i + (slot - barW) / 2;
          let base = PAD.top + plotH;
          const topIndex = row.reduce((last, v, si) => (v > 0 ? si : last), -1);
          return (
            <g key={i} opacity={hover === null || hover === i ? 1 : 0.45} className="transition-opacity duration-150">
              {row.map((v, si) => {
                if (v <= 0) return null;
                const h = (v / top) * plotH;
                const segY = base - h;
                base = segY;
                // Gap above every segment except the top one, so stacked fills are separated by the surface.
                const drawH = si === topIndex ? h : Math.max(0, h - SEGMENT_GAP);
                const drawY = si === topIndex ? segY : segY + SEGMENT_GAP;
                if (drawH <= 0) return null;
                return si === topIndex ? (
                  <path key={si} d={topRoundedRect(x, drawY, barW, drawH, RADIUS)} fill={series[si]!.color} />
                ) : (
                  <rect key={si} x={x} y={drawY} width={barW} height={drawH} fill={series[si]!.color} />
                );
              })}
            </g>
          );
        })}

        {/* x-axis labels */}
        {values.map((_, i) => {
          const label = tickLabel(i);
          return label ? (
            <text key={i} x={PAD.left + slot * i + slot / 2} y={HEIGHT - 8} textAnchor="middle" className="fill-dim text-[10.5px]">
              {label}
            </text>
          ) : null;
        })}

        {/* Hit targets: whole columns, bigger than the marks */}
        {values.map((_, i) => (
          <rect key={i} x={PAD.left + slot * i} y={PAD.top} width={slot} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>

      {empty && <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-6 text-sm text-dim">{emptyText}</div>}

      {hover !== null && !empty && (
        <div
          role="tooltip"
          className={cx(
            "pointer-events-none absolute top-2 z-10 min-w-48 animate-fade-in rounded-lg bg-surface-3 px-3.5 py-2.5 text-xs shadow-[0_12px_30px_rgba(0,0,0,0.45)]",
          )}
          style={tooltipLeft > width * 0.6 ? { right: width - tooltipLeft + 14 } : { left: tooltipLeft + 14 }}
        >
          <div className="mb-1.5 font-medium text-ink">{bucketTitle(hover)}</div>
          {series.map((s, si) => {
            const v = values[hover]![si]!;
            return (
              <div key={s.id} className={cx("flex items-center gap-2 py-0.5", v === 0 && "text-dim")}>
                <span className="size-2 shrink-0 rounded-[2px]" style={{ background: s.color }} />
                <span className="flex-1 truncate">{s.label}</span>
                <span className="font-mono tabular">{formatValue(v)}</span>
              </div>
            );
          })}
          <div className="mt-1 flex justify-between pt-1 text-muted">
            <span>Total</span>
            <span className="font-mono text-ink tabular">{formatValue(totals[hover]!)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
