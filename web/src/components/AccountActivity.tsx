/** Activity is independent of readiness: disabled accounts can still finish requests. */
export function AccountActivity({ count }: { count?: number }) {
  if (count === undefined || !Number.isFinite(count) || count < 0) return null;
  const detail = count > 0
    ? `${count} ${count === 1 ? "request" : "requests"} in progress`
    : "Recently handled a request. Kept in use for 60 seconds between tool calls.";
  return (
    <span
      className="inline-flex h-5 shrink-0 items-center gap-1 rounded bg-accent/10 px-1.5 font-sans text-[10px] font-medium text-accent tabular"
      aria-label={`In use: ${detail}`}
      title={detail}
    >
      <svg aria-hidden="true" width="10" height="10" viewBox="0 0 12 12" fill="none" className="shrink-0">
        <path d="M1 6h2l1.5-4 3 8L9 6h2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      In use{count > 1 ? ` · ${count}` : ""}
    </span>
  );
}
