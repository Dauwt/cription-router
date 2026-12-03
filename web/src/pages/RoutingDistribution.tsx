import { applyPreset, presetFor, type Preset, type RoutingDraft } from "../lib/routing";
import { cx, ErrorText, Picker, SectionLabel } from "../components/ui";

const distributions: Array<{ id: Preset; title: string; hint: string }> = [
  { id: "primary-backup", title: "Primary + backup", hint: "Use one account until it can't serve, then the next" },
  { id: "spread", title: "Spread evenly", hint: "Rotate through every account in turn" },
  { id: "quota", title: "Follow remaining quota", hint: "Give accounts with more quota left a larger share" },
  { id: "custom", title: "Custom split", hint: "Choose how much each account gets" },
];

/** Normal distribution is independent of temporary adjustments and session stickiness. */
export function DistributionControls({ draft, onChange, loading, error }: {
  draft: RoutingDraft;
  onChange: (draft: RoutingDraft) => void;
  loading?: boolean;
  error?: string;
}) {
  const preset = presetFor(draft.strategy, draft.quotaWeightWindow);
  return (
    <fieldset className="mb-6">
      <legend><SectionLabel>Normal distribution</SectionLabel></legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {distributions.map((distribution) => (
          <div key={distribution.id} className={cx(
            "distribution-card flex flex-wrap items-center gap-x-3 rounded-xl transition-[background-color,box-shadow] duration-150",
            preset === distribution.id ? "bg-surface-2 shadow-[inset_0_0_0_1.5px_var(--color-accent)]" : "bg-surface-1 hover:bg-surface-2/70",
          )}>
            <label className="min-w-[180px] flex-1 cursor-pointer rounded-xl p-4 text-left">
              <input className="sr-only" type="radio" name="routing-distribution" aria-label={distribution.title} checked={preset === distribution.id} onChange={() => onChange(applyPreset(draft, distribution.id))} />
              <span className="block font-serif text-[17px]">{distribution.title}</span>
              <span className="mt-1 block text-xs text-muted">{distribution.hint}</span>
            </label>
            {distribution.id === "quota" && preset === "quota" && (
              <div className="mx-4 my-3 shrink-0">
                <Picker
                  label="Quota window"
                  variant="control"
                  value={draft.quotaWeightWindow || "weekly"}
                  options={[
                    { value: "5h", label: "5-hour quota" },
                    { value: "weekly", label: "Weekly quota" },
                    { value: "both", label: "Both windows" },
                  ]}
                  onChange={(quotaWeightWindow) => onChange({ ...draft, quotaWeightWindow })}
                />
              </div>
            )}
            {distribution.id === "quota" && preset === "quota" && error && <div className="w-full px-4 pb-3"><ErrorText>Couldn't read quota inputs: {error}</ErrorText></div>}
          </div>
        ))}
      </div>
      {preset === "quota" && loading && <span role="status" className="sr-only">Checking current quota inputs…</span>}
    </fieldset>
  );
}
