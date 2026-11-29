import { useEffect, useRef, useState } from "react";
import { formatPercent } from "../../lib/format";
import { cx } from "./core";

/** Below this fraction of quota left, bars turn amber. */
export const LOW_QUOTA = 0.1;

/**
 * Thin quota meter. `remaining` is the fraction left (0–1); null means the provider
 * didn't report it, which is drawn as an empty track rather than a guess.
 */
export function QuotaBar({
  remaining,
  className,
  label,
}: {
  remaining: number | null;
  className?: string;
  label: string;
}) {
  const value = remaining === null ? null : Math.min(1, Math.max(0, remaining));
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Number.parseFloat(formatPercent(value))}
      aria-valuetext={value === null ? "not reported" : `${formatPercent(value)} left`}
      className={cx("h-1 overflow-hidden rounded-full bg-surface-3", className)}
    >
      {value !== null && (
        <div
          className={cx("h-full rounded-full transition-[width] duration-500 ease-[var(--ease-soft)]", value < LOW_QUOTA ? "bg-warn" : "bg-ok")}
          style={{ width: `${value * 100}%` }}
        />
      )}
    </div>
  );
}

/** Counts smoothly from the previous value to the new one (~400 ms). */
export function AnimatedNumber({ value, format = (n) => String(Math.round(n)) }: { value: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);

  useEffect(() => {
    const start = from.current;
    if (start === value || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      from.current = value;
      setShown(value);
      return;
    }
    const began = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - began) / 400);
      const eased = 1 - (1 - t) ** 3;
      setShown(start + (value - start) * eased);
      if (t < 1) frame = requestAnimationFrame(tick);
      else from.current = value;
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      from.current = value;
    };
  }, [value]);

  return <span className="tabular">{format(shown)}</span>;
}
