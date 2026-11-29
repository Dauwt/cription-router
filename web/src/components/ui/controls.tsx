import { useId } from "react";
import { cx } from "./core";

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-[18px] w-8 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50",
        checked ? "bg-accent" : "bg-surface-3",
      )}
    >
      <span
        className={cx(
          "absolute top-[3px] left-[3px] size-3 rounded-full transition-transform duration-200 ease-[var(--ease-soft)]",
          checked ? "translate-x-[14px] bg-ink" : "bg-muted",
        )}
      />
    </button>
  );
}

export type SegmentOption<T extends string> = { value: T; label: string };

/** A small pill group for mutually exclusive choices (time ranges, modes). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = "sm",
}: {
  options: Array<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  label: string;
  size?: "xs" | "sm";
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md bg-surface-2 p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          className={cx(
            "rounded-[5px] transition-colors duration-150",
            size === "xs" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs",
            option.value === value ? "bg-surface-3 text-ink" : "text-muted hover:text-ink",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({
  value,
  onChange,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  label,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  label: string;
}) {
  const step = (delta: number) => onChange(Math.min(max, Math.max(min, value + delta)));
  return (
    <div className="inline-flex items-center rounded-md bg-surface-2 font-mono text-xs tabular" aria-label={label} role="group">
      <button type="button" aria-label={`Decrease ${label}`} disabled={value <= min} onClick={() => step(-1)} className="px-2 py-1 text-muted hover:text-ink disabled:opacity-40">
        −
      </button>
      <span className="min-w-5 text-center" aria-live="polite">
        {value}
      </span>
      <button type="button" aria-label={`Increase ${label}`} disabled={value >= max} onClick={() => step(1)} className="px-2 py-1 text-muted hover:text-ink disabled:opacity-40">
        +
      </button>
    </div>
  );
}

/** Range input styled to match (terracotta track, cream thumb). See .range in index.css. */
export function Slider({
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  label,
  disabled,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  disabled?: boolean;
}) {
  const id = useId();
  const fill = ((value - min) / (max - min || 1)) * 100;
  return (
    <input
      id={id}
      type="range"
      aria-label={label}
      className="range w-full"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      style={{ "--fill": `${fill}%` } as React.CSSProperties}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  );
}
