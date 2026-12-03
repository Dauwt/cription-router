import { useState, type ReactNode } from "react";
import { AccountIcon } from "../components/AccountIdentity";
import { ProviderIcon } from "../components/ProviderIcon";
import { Button, cx, ErrorText, Picker, SectionLabel, StatusDot, Surface, type PickerOption, type Tone } from "../components/ui";
import type { QuotaRule, RoutingDraft, RuleWindow } from "../lib/routing";
import {
  formatWithin,
  leftOptions,
  multiplierOptions,
  newRule,
  ruleSentence,
  ruleStatus,
  scopeLabel,
  targetKey,
  targetLabel,
  targetOptions,
  windowLabels,
  withinOptions,
  alsoWindowLabels,
  otherWindow,
  withAlso,
  withWindow,
  type RulesExplanation,
} from "../lib/rules";

const statusTone: Record<"active" | "idle" | "missing", Tone> = { active: "ok", idle: "idle", missing: "warn" };

/** Quota rules on the Routing page: sentence rules with inline pickers, edited in the draft. */
export function QuotaRules({
  draft,
  onChange,
  explanation,
  explainError,
  now,
}: {
  draft: RoutingDraft;
  onChange: (draft: RoutingDraft) => void;
  explanation?: RulesExplanation;
  explainError?: string;
  now: number;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const setRules = (rules: QuotaRule[]) => onChange({ ...draft, rules });
  const add = () => {
    const rule = newRule(draft.accounts, draft.rules);
    setRules([...draft.rules, rule]);
    setEditing(rule.id);
  };

  return (
    <section className="mt-8" aria-labelledby="quota-rules-title">
      <div className="mb-2 flex items-end justify-between gap-6">
        <div>
          <SectionLabel>
            <span id="quota-rules-title">Quota adjustments</span>
          </SectionLabel>
          <p className="-mt-1 text-xs text-muted">
            Send more traffic to an account while it has quota left that's about to reset. Adjustments apply after the normal distribution and only use accounts that can serve. The strongest boost wins; boosts do not stack.
          </p>
        </div>
        {draft.accounts.length > 0 && draft.rules.length < 50 && (
          <Button variant="secondary" size="sm" onClick={add}>
            + Add rule
          </Button>
        )}
      </div>

      {draft.rules.length === 0 ? (
        <Surface className="p-5 text-sm text-muted">
          No rules yet. For example: <span className="text-ink">when an account has at least 30% left and resets within 30 min, give it 3× its share.</span>
        </Surface>
      ) : (
        <div className="space-y-2">
          {draft.rules.map((rule) => (
            <RuleCard
              key={rule.id}
              rule={rule}
              draft={draft}
              editing={editing === rule.id}
              status={ruleStatus(rule, explanation, draft.accounts, now)}
              onEdit={() => setEditing(editing === rule.id ? null : rule.id)}
              onDelete={() => {
                setRules(draft.rules.filter((r) => r.id !== rule.id));
                if (editing === rule.id) setEditing(null);
              }}
              onChange={(next) => setRules(draft.rules.map((r) => (r.id === rule.id ? next : r)))}
            />
          ))}
        </div>
      )}
      {explainError && draft.rules.length > 0 && (
        <div className="mt-2">
          <ErrorText>Couldn't check the rules: {explainError}</ErrorText>
        </div>
      )}
      {draft.rules.length > 0 && (
        <p className="mt-2 px-1 text-[11px] text-dim">
          {draft.sessionAffinity ? "Conversations already on an account stay there; rules decide where new conversations go. " : ""}
          Several rules on one account don't add up: the strongest one counts. Quota older than 15 minutes is treated as unknown.
        </p>
      )}
    </section>
  );
}

function RuleCard({
  rule,
  draft,
  editing,
  status,
  onEdit,
  onDelete,
  onChange,
}: {
  rule: QuotaRule;
  draft: RoutingDraft;
  editing: boolean;
  status: ReturnType<typeof ruleStatus>;
  onEdit: () => void;
  onDelete: () => void;
  onChange: (rule: QuotaRule) => void;
}) {
  const fillFirst = draft.strategy === "fill-first";
  const set = (patch: Partial<QuotaRule>) => onChange({ ...rule, ...patch });

  // A value in the sentence: a picker while editing, emphasised text otherwise.
  function slot<T extends string | number>(label: string, value: T, options: Array<PickerOption<T>>, apply: (value: T) => void): ReactNode {
    if (editing) return <Picker label={label} value={value} options={options} onChange={apply} />;
    return <span className="font-medium text-ink">{options.find((o) => o.value === value)?.label ?? String(value)}</span>;
  }

  const targets = targetOptions(draft.accounts);
  const targetAccounts = new Map(draft.accounts.map((a) => [a.id, a]));
  const targetChoices: Array<PickerOption<string>> = targets.map((t) => ({
    value: t.key,
    label: t.label,
    group: t.rule.target === "account" ? "One account" : undefined,
    icon: t.rule.target === "account" && targetAccounts.get(t.rule.account ?? "")
      ? <AccountIcon account={targetAccounts.get(t.rule.account ?? "")!} size={16} />
      : t.provider ? <ProviderIcon provider={t.provider} size={16} /> : <span className="inline-block size-4" />,
  }));
  const currentKey = targetKey(rule);
  if (!targets.some((t) => t.key === currentKey)) targetChoices.push({ value: currentKey, label: targetLabel(rule, draft.accounts) });

  const percent = (n: number) => ({ value: n, label: `${n}%` });
  const within = withInclude(withinOptions, rule.resets_within_minutes).map((n) => ({ value: n, label: formatWithin(n) }));
  const multipliers = withInclude(multiplierOptions, rule.multiplier).map((n) => ({ value: n, label: `${n}×` }));
  const windows = (Object.keys(windowLabels) as RuleWindow[]).map((w) => ({ value: w, label: windowLabels[w] }));
  // The extra condition checks a different window than the main one (unless the main one is "any").
  const alsoWindows = (["5h", "weekly"] as const)
    .filter((w) => rule.window === "any" || w !== rule.window)
    .map((w) => ({ value: w, label: alsoWindowLabels[w] }));
  const scopes = [
    { value: "tier", label: scopeLabel(false) },
    { value: "ignore", label: scopeLabel(true) },
  ];

  return (
    <Surface className={cx("p-4 transition-colors duration-150", editing && "bg-surface-2")}>
      <div className="flex items-start gap-4">
        <div className="flex-1 font-serif text-[16px] leading-[1.9] text-muted" aria-label={editing ? undefined : ruleSentence(rule, draft.strategy, draft.accounts)}>
          When{" "}
          {slot("Applies to", currentKey, targetChoices, (key) => {
            const target = targets.find((t) => t.key === key);
            if (target) onChange({ ...rule, provider: undefined, account: undefined, ...target.rule });
          })}{" "}
          has at least {slot("Quota left", rule.min_left_percent, withInclude(leftOptions, rule.min_left_percent).map(percent), (v) => set({ min_left_percent: v }))} left in{" "}
          {slot("Quota window", rule.window, windows, (v) => onChange(withWindow(rule, v)))} and that window resets within{" "}
          {slot("Resets within", rule.resets_within_minutes, within, (v) => set({ resets_within_minutes: v }))}
          {rule.also_window && (
            <>
              , and{" "}
              {slot("Also check window", rule.also_window, alsoWindows, (v) => onChange(withAlso(rule, { window: v })))} has at least{" "}
              {slot("Also quota left", rule.also_min_left_percent ?? 40, withInclude(leftOptions, rule.also_min_left_percent ?? 40).map(percent), (v) =>
                onChange(withAlso(rule, { min: v })),
              )}{" "}
              left
              {editing && (
                <button
                  type="button"
                  onClick={() => onChange(withAlso(rule, null))}
                  aria-label="Remove the extra quota condition"
                  title="Remove this condition"
                  className="ml-1 rounded px-1 font-sans text-xs text-dim hover:bg-surface-3 hover:text-ink"
                >
                  ✕
                </button>
              )}
            </>
          )}
          ,{" "}
          {fillFirst ? (
            <>use it first</>
          ) : (
            <>give it {slot("Multiplier", rule.multiplier, multipliers, (v) => set({ multiplier: v }))} its share</>
          )}
          , {slot("Priority", rule.ignore_priority ? "ignore" : "tier", scopes, (v) => set({ ignore_priority: v === "ignore" }))}.
        </div>
        <div className="flex shrink-0 gap-1 pt-0.5">
          <Button variant={editing ? "secondary" : "ghost"} size="sm" onClick={onEdit}>
            {editing ? "Done" : "Edit"}
          </Button>
          <Button variant="ghost" size="sm" onClick={onDelete} aria-label={`Delete rule: ${ruleSentence(rule, draft.strategy, draft.accounts)}`}>
            Delete
          </Button>
        </div>
      </div>
      {editing && !rule.also_window && (
        <button
          type="button"
          onClick={() => onChange(withAlso(rule, {}))}
          className="mt-1 rounded-md px-1.5 py-0.5 text-xs text-muted transition-colors hover:bg-surface-3 hover:text-ink"
        >
          + Also require quota left in {alsoWindowLabels[otherWindow(rule.window)].replace("its ", "the ")}
        </button>
      )}
      <p className="mt-2 flex items-center gap-2 text-xs text-muted" aria-live="polite">
        <StatusDot tone={statusTone[status.tone]} />
        {status.text}
      </p>
      {editing && fillFirst && (
        <p className="mt-1.5 text-[11px] text-dim">With Primary + backup there are no shares to multiply, so a matching account is used first.</p>
      )}
    </Surface>
  );
}

/** Option lists always include the current value, even one set outside the UI. */
function withInclude(options: number[], value: number): number[] {
  return options.includes(value) ? options : [...options, value].sort((a, b) => a - b);
}
