import { useEffect, useId, useRef, useState } from "react";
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

export type PickerOption<T extends string | number> = { value: T; label: string; icon?: React.ReactNode; group?: string };

/**
 * An inline value inside a sentence that opens a short list of choices (quota rules).
 * Keyboard: Enter/Space/↓ opens, ↑↓ move, Enter picks, Escape closes.
 */
export function Picker<T extends string | number>({
  value,
  options,
  onChange,
  label,
  variant = "inline",
}: {
  value: T;
  options: Array<PickerOption<T>>;
  onChange: (value: T) => void;
  label: string;
  variant?: "inline" | "control";
}) {
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(0);
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selectedIndex = Math.max(0, options.findIndex((o) => o.value === value));
  const current = options[selectedIndex];

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  useEffect(() => {
    if (open) list.current?.querySelectorAll<HTMLElement>("[role=option]")[focus]?.focus();
  }, [open, focus]);

  const show = () => {
    setFocus(selectedIndex);
    setOpen(true);
  };
  const pick = (option: PickerOption<T>) => {
    onChange(option.value);
    setOpen(false);
    button.current?.focus();
  };
  const onListKey = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") setFocus((i) => Math.min(options.length - 1, i + 1));
    else if (event.key === "ArrowUp") setFocus((i) => Math.max(0, i - 1));
    else if (event.key === "Home") setFocus(0);
    else if (event.key === "End") setFocus(options.length - 1);
    else if (event.key === "Escape" || event.key === "Tab") {
      setOpen(false);
      if (event.key === "Escape") button.current?.focus();
      return;
    } else return;
    event.preventDefault();
  };

  return (
    <span ref={root} className="relative inline-block">
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`${label}: ${current?.label ?? ""}`}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            show();
          }
        }}
        className={cx(
          "inline-flex items-baseline gap-1 font-medium text-ink transition-colors duration-150",
          variant === "control" ? "rounded-lg px-2.5 py-2 text-xs" : "rounded-md px-1.5 py-px",
          open ? "bg-accent/20" : "bg-surface-3 hover:bg-accent/15",
        )}
      >
        {current?.label}
        <span aria-hidden className="text-[9px] text-muted">
          ▾
        </span>
      </button>
      {open && (
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label={label}
          onKeyDown={onListKey}
          className="absolute top-full left-0 z-40 mt-1 max-h-72 min-w-full animate-fade-in overflow-y-auto rounded-lg bg-surface-3 p-1 font-sans text-[13px] leading-normal shadow-[0_12px_30px_rgba(0,0,0,0.45)]"
        >
          {options.map((option, index) => (
            <div key={String(option.value)}>
              {option.group && option.group !== options[index - 1]?.group && (
                <div className={cx("px-2.5 pt-1.5 pb-1 text-[10px] font-medium tracking-[0.08em] text-dim uppercase", index > 0 && "mt-1")}>{option.group}</div>
              )}
              <div
                role="option"
                tabIndex={-1}
                aria-selected={option.value === value}
                onClick={() => pick(option)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    pick(option);
                  }
                }}
                className={cx(
                  "flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 whitespace-nowrap outline-none hover:bg-canvas/40 focus:bg-canvas/40",
                  option.value === value ? "text-accent" : "text-ink",
                )}
              >
                {option.icon}
                <span className="flex-1">{option.label}</span>
                {option.value === value && <span aria-hidden>✓</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </span>
  );
}
