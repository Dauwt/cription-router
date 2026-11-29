import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  api,
  endpoints,
  type Credential,
  type CredentialList,
} from "../lib/api";
import { accountName, planLabel } from "../lib/accounts";
import {
  appearanceOf,
  appearancePresets,
  defaultAppearance,
  iconChoices,
  resolveAppearance,
  sameAppearance,
  type AccountAppearance,
  type ColorPreset,
} from "../lib/appearance";
import { getProvider } from "../lib/providers";
import { queryKeys } from "../lib/queries";
import { AccountIcon } from "./AccountIdentity";
import { Button, cx, ErrorText, useToast } from "./ui";

/** Local draft only; a failed save leaves the draft intact and never changes other views. */
export function AccountAppearanceEditor({
  account,
  accounts,
  plan,
  onDone,
}: {
  account: Credential;
  accounts: Credential[];
  plan?: string;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState(() => appearanceOf(account));
  const [reset, setReset] = useState(false);
  const queryClient = useQueryClient();
  const toast = useToast();
  const preview = { ...account, appearance: draft };
  const provider = getProvider(account.provider);
  const resolved = resolveAppearance(preview);
  const icons = iconChoices(account.provider);
  const dirty =
    !sameAppearance(draft, appearanceOf(account)) ||
    (reset && Boolean(account.appearance));
  const choose = (patch: Partial<AccountAppearance>) => {
    setReset(false);
    setDraft((prev) => ({ ...prev, ...patch }));
  };
  const save = useMutation({
    mutationFn: async (appearance: AccountAppearance | null) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.credentials });
      await api(endpoints.credentialFields, {
        method: "PATCH",
        body: { name: account.name, appearance },
      });
      // Older backends accept arbitrary metadata but omit appearance from the
      // credential list. A successful PATCH alone does not prove it is usable.
      const list = await api<CredentialList>(endpoints.credentials);
      const saved = list.files.find((a) => a.id === account.id);
      if (!saved)
        throw new Error(
          "This account is no longer connected. Refresh Accounts before trying again.",
        );
      if (
        appearance
          ? !saved.appearance || !sameAppearance(saved.appearance, appearance)
          : Boolean(saved.appearance)
      ) {
        throw new Error(
          "The router did not return the saved appearance. Update or restart the router, then try again.",
        );
      }
      return list;
    },
    onSuccess: async (list) => {
      // Ignore any poll started during the write and publish the server's actual
      // state. Never replace it with an unverified copy of the local draft.
      await queryClient.cancelQueries({ queryKey: queryKeys.credentials });
      queryClient.setQueryData(queryKeys.credentials, list);
      toast.show("Appearance saved.");
      onDone();
    },
  });
  const iconButton = (icon: (typeof icons)[number]) => (
    <button
      key={icon.id}
      type="button"
      aria-label={icon.id === "provider" ? provider.name : icon.name}
      aria-pressed={draft.icon === icon.id}
      disabled={save.isPending}
      onClick={() => choose({ icon: icon.id })}
      className={cx(
        "flex h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-md bg-surface-2 text-[10px] text-muted transition-colors hover:bg-surface-3 disabled:opacity-50",
        draft.icon === icon.id &&
          "text-ink shadow-[inset_0_0_0_1.5px_var(--color-accent)]",
      )}
    >
      <AccountIcon
        account={{
          ...preview,
          appearance: {
            ...draft,
            icon: icon.id,
            background: "charcoal",
            foreground: "cream",
          },
        }}
        size={40}
      />
      {icon.id === "provider" ? provider.name : icon.name}
    </button>
  );

  return (
    <div className="flex flex-1 flex-col gap-5">
      <div
        className="flex items-center gap-3 rounded-lg bg-surface-2 p-3.5"
        aria-label="Appearance preview"
      >
        <AccountIcon account={preview} size={52} />
        <div className="min-w-0">
          <div className="truncate font-serif text-[19px]">
            {accountName(account, accounts)}
          </div>
          <p className="mt-0.5 text-[11px] text-muted">
            {provider.name}
            {(plan || planLabel(account)) && ` · ${plan || planLabel(account)}`}
          </p>
        </div>
      </div>
      <fieldset disabled={save.isPending}>
        <legend className="mb-2 flex w-full items-center justify-between text-[13px]">
          Icon{" "}
          <span className="text-[11px] text-muted">
            {draft.icon === "provider"
              ? provider.name
              : icons.find((i) => i.id === draft.icon)?.name}
          </span>
        </legend>
        <p className="mb-1.5 text-[11px] text-muted">{provider.name}</p>
        <div className="grid grid-cols-4 gap-1.5">
          {icons.filter((i) => !("shared" in i && i.shared)).map(iconButton)}
        </div>
        <p className="mt-3 mb-1.5 text-[11px] text-muted">For any account</p>
        <div className="grid grid-cols-4 gap-1.5">
          {icons.filter((i) => "shared" in i && i.shared).map(iconButton)}
        </div>
      </fieldset>
      <ColorChoices
        label="Account accent"
        options={appearancePresets.accents}
        value={draft.accent}
        disabled={save.isPending}
        onChange={(accent) => choose({ accent })}
      />
      <p className="-mt-3 text-[11px] text-muted">
        Used in charts, legends and the reset calendar.
      </p>
      <ColorChoices
        label="Icon background"
        options={appearancePresets.backgrounds}
        value={draft.background}
        fallback={provider.tile}
        disabled={save.isPending}
        dark
        onChange={(background) => choose({ background })}
      />
      <ColorChoices
        label="Icon color"
        options={appearancePresets.foregrounds}
        value={draft.foreground}
        fallback={provider.glyph}
        disabled={save.isPending}
        onChange={(foreground) => choose({ foreground })}
      />
      <p className="text-[11px] text-muted">
        Preview changes here, then save to apply everywhere.
      </p>
      {save.isError && (
        <ErrorText>Couldn't save appearance: {save.error.message}</ErrorText>
      )}
      <div className="mt-auto flex items-center gap-2 pt-1">
        <Button
          variant="ghost"
          size="sm"
          disabled={save.isPending}
          className="mr-auto -ml-2.5 text-[11px]"
          onClick={() => {
            setDraft(defaultAppearance(account));
            setReset(true);
          }}
        >
          Reset to default
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={save.isPending}
          onClick={onDone}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={!dirty || save.isPending}
          onClick={() => save.mutate(reset ? null : draft)}
        >
          {save.isPending ? "Saving…" : "Save appearance"}
        </Button>
      </div>
      <span className="sr-only" aria-live="polite">
        Preview accent {resolved.accent}
      </span>
    </div>
  );
}

function ColorChoices({
  label,
  options,
  value,
  fallback,
  disabled,
  dark,
  onChange,
}: {
  label: string;
  options: ColorPreset[];
  value: string;
  fallback?: string;
  disabled: boolean;
  dark?: boolean;
  onChange: (id: string) => void;
}) {
  const id = useId();
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-2 flex w-full items-center justify-between text-[13px]">
        {label}
        <span className="text-[11px] text-muted">
          {options.find((p) => p.id === value)?.name}
        </span>
      </legend>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            title={option.name}
            aria-label={option.name}
            aria-pressed={option.id === value}
            aria-describedby={option.id === "provider" ? id : undefined}
            onClick={() => onChange(option.id)}
            className={cx(
              "flex size-[30px] items-center justify-center rounded-full bg-surface-2 disabled:opacity-50",
              option.id === value && "shadow-[0_0_0_1.5px_var(--color-accent)]",
            )}
          >
            <span
              className={cx(
                "flex size-[22px] items-center justify-center rounded-full text-xs font-semibold",
                dark ? "text-ink" : "text-canvas",
              )}
              style={{ background: option.color ?? fallback }}
            >
              {option.id === value ? (
                "✓"
              ) : option.id === "provider" ? (
                <span
                  className={cx(
                    "size-1 rounded-full",
                    dark ? "bg-ink" : "bg-canvas",
                  )}
                />
              ) : null}
            </span>
          </button>
        ))}
      </div>
      {fallback && (
        <span id={id} className="sr-only">
          Provider default follows the provider's original colors.
        </span>
      )}
    </fieldset>
  );
}
