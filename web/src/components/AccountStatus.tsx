import type { AccountQuota, Credential } from "../lib/api";
import { planLabel, readiness } from "../lib/accounts";
import { cx, StatusDot } from "./ui";

/** One reserved line for status and plan; diagnostic details stay in the tooltip. */
export function AccountStatus({ account, quota, className }: {
  account: Credential;
  quota?: AccountQuota;
  className?: string;
}) {
  const state = readiness(account, quota);
  const plan = quota?.plan || planLabel(account) || "Plan not reported";
  return (
    <span
      className={cx("flex h-5 min-w-0 items-center gap-1.5 overflow-hidden text-xs whitespace-nowrap text-muted", className)}
      title={[state.label, plan, state.detail].filter(Boolean).join(" · ")}
    >
      <StatusDot tone={state.tone} />
      <span className="truncate">{state.label}</span>
      <span className="shrink-0">· {plan}</span>
    </span>
  );
}
