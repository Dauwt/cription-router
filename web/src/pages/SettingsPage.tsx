import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, endpoints, managementKey, type RouterSettings, type SettingsResponse, type SetupStatus } from "../lib/api";
import { generateClientKey, maskKey } from "../lib/settings";
import { Button, ErrorText, Input, Modal, PageHeader, Skeleton, Surface, Switch, useToast } from "../components/ui";
import { ToolsSetup } from "../components/ToolsSetup";

const settingsKey = ["settings"] as const;

export function SettingsPage() {
  const settings = useQuery({ queryKey: settingsKey, queryFn: () => api<SettingsResponse>(endpoints.settings) });
  const save = useSaveSettings();

  // /settings#tools (linked from the Overview) scrolls to the tools section once loaded.
  const loaded = Boolean(settings.data);
  useEffect(() => {
    if (loaded && window.location.hash === "#tools") document.getElementById("tools")?.scrollIntoView({ block: "start" });
  }, [loaded]);

  if (settings.isError) {
    return (
      <>
        <PageHeader title="Settings" />
        <ErrorText>Couldn't load settings: {settings.error.message}</ErrorText>
      </>
    );
  }
  if (!settings.data) {
    return (
      <>
        <PageHeader title="Settings" />
        <Skeleton className="h-96 rounded-xl" />
      </>
    );
  }
  const data = settings.data;
  const s = data.settings;

  return (
    <>
      <PageHeader title="Settings" description="Running the router." />
      <div className="space-y-10">
        <Section
          id="tools"
          title="Use with your tools"
          description="Point Claude Code, Codex or another tool at Cription Router. Requests then go through the accounts and routing you set up here."
        >
          <ToolsSetup keys={s.api_keys} creating={save.isPending} onCreateKey={() => save.mutate({ api_keys: [...s.api_keys, generateClientKey()] })} />
        </Section>

        <Section title="Router access" description="Keys your tools use to call Cription Router. These aren't provider keys; your subscriptions stay signed in through Accounts.">
          <ClientKeys keys={s.api_keys} onSave={(api_keys) => save.mutateAsync({ api_keys })} saving={save.isPending} />
        </Section>

        <Section title="Management" description="Who can open this dashboard and the management API.">
          <ChangePassword data={data} />
          <RemoteAccess data={data} onSave={(allow_remote) => save.mutateAsync({ allow_remote })} />
        </Section>

        <Section title="Network">
          <TextSetting
            label="Outbound proxy"
            hint="Every provider request goes through this proxy. Leave empty to connect directly. http, https, socks5 or socks5h."
            value={s.proxy_url}
            placeholder="socks5://127.0.0.1:1080"
            onSave={(proxy_url) => save.mutateAsync({ proxy_url })}
          />
        </Section>

        <Section title="Model catalogs" description="Leave blank to discover models from each connected account. To override discovery, enter an HTTP(S) URL or an absolute path to a JSON catalog on the router.">
          <TextSetting
            label="Claude Code catalog"
            hint="Uses the claude section of a models.json catalog."
            value={s.claude_catalog ?? ""}
            onSave={(claude_catalog) => save.mutateAsync({ claude_catalog })}
          />
          <TextSetting
            label="Codex catalog"
            hint="Uses codex-free, codex-team, codex-plus, and codex-pro sections. Omitted plans use the shared catalog."
            value={s.codex_routing_catalog ?? ""}
            onSave={(codex_routing_catalog) => save.mutateAsync({ codex_routing_catalog })}
          />
        </Section>

        <Section title="Requests" description="What the router does when a provider fails a request (403, 408, 429 or 5xx).">
          <NumberSetting
            label="Retry rounds"
            hint="Extra rounds across your accounts after the first one fails. 0 turns retries off."
            value={s.request_retry}
            max={100}
            onSave={(request_retry) => save.mutateAsync({ request_retry })}
          />
          <NumberSetting
            label="Accounts per round"
            hint="How many different accounts to try in each round. 0 tries every available account."
            value={s.max_retry_credentials}
            max={100}
            onSave={(max_retry_credentials) => save.mutateAsync({ max_retry_credentials })}
          />
          <NumberSetting
            label="Longest wait between rounds"
            hint="Seconds to wait for an account's cooldown before the next round. 0 never waits."
            unit="s"
            value={s.max_retry_interval}
            max={3600}
            onSave={(max_retry_interval) => save.mutateAsync({ max_retry_interval })}
          />
        </Section>

        <Section title="Logging">
          <ToggleSetting label="Debug logging" hint="Much more detail in the router's log. Useful when something misbehaves." checked={s.debug} onChange={(debug) => save.mutateAsync({ debug })} />
          <ToggleSetting label="Write logs to files" hint="Keep logs on disk next to the router, not only in the console." checked={s.logging_to_file} onChange={(logging_to_file) => save.mutateAsync({ logging_to_file })} />
          <NumberSetting
            label="Log folder size limit"
            hint="Oldest log files are removed above this size. 0 means no limit."
            unit="MB"
            value={s.logs_max_total_size_mb}
            max={1 << 20}
            onSave={(logs_max_total_size_mb) => save.mutateAsync({ logs_max_total_size_mb })}
          />
          <ToggleSetting
            label="Record full requests"
            hint="Saves each request and response, including prompts. Turn on only to debug, then off again."
            checked={s.request_log}
            onChange={(request_log) => save.mutateAsync({ request_log })}
          />
        </Section>
      </div>

      <p className="mt-12 text-xs text-dim">
        Settings for upstream API keys, plugins and model aliases are still in the{" "}
        <a href="/management.html" className="underline decoration-dim underline-offset-2 hover:text-muted">
          legacy panel
        </a>
        .
      </p>
    </>
  );
}

function useSaveSettings() {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (patch: Partial<RouterSettings>) => api<SettingsResponse>(endpoints.settings, { method: "PATCH", body: patch }),
    onSuccess: (data) => {
      queryClient.setQueryData(settingsKey, data);
      toast.show("Saved.");
    },
    onError: (error) => toast.show(`Couldn't save: ${error.message}`, "error"),
  });
}

// ---- Layout -----------------------------------------------------------------------

function Section({ id, title, description, children }: { id?: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6">
      <h2 className="font-serif text-[22px] font-normal">{title}</h2>
      {description && <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p>}
      <div className="mt-4 space-y-1">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <Surface className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 rounded-lg px-5 py-4">
      <div className="min-w-0 flex-1 basis-72">
        <div className="text-[14px] font-medium">{label}</div>
        {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </Surface>
  );
}

// ---- Simple settings ------------------------------------------------------------------

function ToggleSetting({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (value: boolean) => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Row label={label} hint={hint}>
      <Switch
        checked={checked}
        label={label}
        disabled={busy}
        onChange={(value) => {
          setBusy(true);
          onChange(value).finally(() => setBusy(false));
        }}
      />
    </Row>
  );
}

function TextSetting({ label, hint, value, placeholder, onSave }: { label: string; hint?: string; value: string; placeholder?: string; onSave: (value: string) => Promise<unknown> }) {
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(value), [value]);
  const dirty = draft.trim() !== value;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    onSave(draft.trim()).finally(() => setBusy(false));
  };
  return (
    <Row label={label} hint={hint}>
      <form onSubmit={submit} className="flex items-center gap-2">
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder} className="w-72 font-mono text-xs" spellCheck={false} />
        {dirty && (
          <Button type="submit" size="sm" disabled={busy}>
            Save
          </Button>
        )}
      </form>
    </Row>
  );
}

function NumberSetting({ label, hint, value, max, unit, onSave }: { label: string; hint?: string; value: number; max: number; unit?: string; onSave: (value: number) => Promise<unknown> }) {
  const [draft, setDraft] = useState(String(value));
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(String(value)), [value]);
  const parsed = Number(draft);
  const valid = draft.trim() !== "" && Number.isInteger(parsed) && parsed >= 0 && parsed <= max;
  const dirty = valid && parsed !== value;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!dirty) return;
    setBusy(true);
    onSave(parsed).finally(() => setBusy(false));
  };
  return (
    <Row label={label} hint={hint}>
      <form onSubmit={submit} className="flex items-center gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          inputMode="numeric"
          aria-invalid={!valid}
          className={"w-24 text-right font-mono text-xs tabular " + (valid ? "" : "text-danger")}
        />
        <span className="w-6 text-xs text-muted">{unit}</span>
        {dirty && (
          <Button type="submit" size="sm" disabled={busy}>
            Save
          </Button>
        )}
      </form>
    </Row>
  );
}

// ---- Client keys ---------------------------------------------------------------------

function ClientKeys({ keys, onSave, saving }: { keys: string[]; onSave: (keys: string[]) => Promise<unknown>; saving: boolean }) {
  const toast = useToast();
  const [fresh, setFresh] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const copy = async (key: string) => {
    try {
      await navigator.clipboard.writeText(key);
      toast.show("Key copied.");
    } catch {
      toast.show("Couldn't copy; select the key and copy it manually.", "error");
    }
  };

  const generate = async () => {
    const key = generateClientKey();
    await onSave([...keys, key]);
    setFresh(key);
  };

  return (
    <>
      {keys.length === 0 && (
        <p className="mb-2 rounded-lg bg-warn/10 px-4 py-3 text-sm text-warn">
          There are no client keys, so the router accepts requests from anyone who can reach it. Generate a key and use it in your tools.
        </p>
      )}
      {fresh && (
        <div className="mb-2 animate-rise-in rounded-lg bg-ok/10 px-4 py-3 text-sm">
          <p className="text-ink">New key created. Copy it now and paste it into your tool's settings.</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="flex-1 truncate px-2 py-1 select-all">{fresh}</code>
            <Button size="sm" variant="secondary" onClick={() => copy(fresh)}>
              Copy
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setFresh(null)}>
              Done
            </Button>
          </div>
        </div>
      )}
      {keys.map((key, index) => (
        <Row key={key} label={`Key ${index + 1}`} hint={<span className="font-mono">{revealed === key ? key : maskKey(key)}</span>}>
          <Button size="sm" variant="ghost" onClick={() => setRevealed(revealed === key ? null : key)}>
            {revealed === key ? "Hide" : "Show"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => copy(key)}>
            Copy
          </Button>
          <Button size="sm" variant="danger" onClick={() => setRemoving(key)}>
            Remove
          </Button>
        </Row>
      ))}
      <div className="pt-2">
        <Button variant="secondary" onClick={generate} disabled={saving}>
          + Generate a key
        </Button>
      </div>
      <Modal
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Remove this key?"
        description="Any tool still using it will start getting 401 errors."
        width={400}
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setRemoving(null)}>
            Cancel
          </Button>
          <Button
            onClick={() =>
              onSave(keys.filter((k) => k !== removing)).then(() => {
                if (fresh === removing) setFresh(null);
                setRemoving(null);
              })
            }
            disabled={saving}
          >
            Remove key
          </Button>
        </div>
      </Modal>
    </>
  );
}

// ---- Management -----------------------------------------------------------------------

function ChangePassword({ data }: { data: SettingsResponse }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const change = useMutation({
    mutationFn: () => api(endpoints.settingsPassword, { method: "POST", body: { current, new: next } }),
    onSuccess: () => {
      // Keep this tab signed in with the new password.
      managementKey.set(next);
      setOpen(false);
      setCurrent("");
      setNext("");
      setConfirm("");
      toast.show("Password changed.");
    },
  });
  const valid = current.length > 0 && next.length >= 8 && next.length <= 72 && next === confirm;

  if (!data.password_in_file) {
    return (
      <Row label="Management password" hint="Set with the MANAGEMENT_PASSWORD environment variable where the router is started. Change it there." >
        <span className="text-xs text-dim">Managed outside</span>
      </Row>
    );
  }
  return (
    <>
      <Row label="Management password" hint="The password for this dashboard. Stored hashed in config.yaml.">
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          Change…
        </Button>
      </Row>
      <Modal open={open} onOpenChange={setOpen} title="Change management password" width={420}>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) change.mutate();
          }}
        >
          <Input type="password" autoComplete="current-password" placeholder="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
          <Input type="password" autoComplete="new-password" placeholder="New password (at least 8 characters)" value={next} onChange={(e) => setNext(e.target.value)} maxLength={72} />
          <Input type="password" autoComplete="new-password" placeholder="Confirm new password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          {confirm.length > 0 && next !== confirm && <ErrorText>Passwords don't match.</ErrorText>}
          {change.isError && <ErrorText>{change.error.message}</ErrorText>}
          {data.env_password && <p className="text-xs text-muted">MANAGEMENT_PASSWORD is also set, and keeps working alongside this password.</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || change.isPending}>
              {change.isPending ? "Changing…" : "Change password"}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

function RemoteAccess({ data, onSave }: { data: SettingsResponse; onSave: (value: boolean) => Promise<unknown> }) {
  const setup = useQuery({ queryKey: ["setup"], queryFn: () => api<SetupStatus>(endpoints.setup, { anonymous: true }), staleTime: Infinity });
  const [confirmOff, setConfirmOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const enabled = data.settings.allow_remote || data.remote_forced;
  const apply = (value: boolean) => {
    setBusy(true);
    onSave(value).finally(() => setBusy(false));
  };

  return (
    <>
      <Row
        label="Allow managing from other devices"
        hint={
          data.remote_forced
            ? "Always on while MANAGEMENT_PASSWORD is set where the router is started."
            : "Off: this dashboard only works on the machine running the router. A password is always required."
        }
      >
        <Switch
          checked={enabled}
          label="Allow managing from other devices"
          disabled={busy || data.remote_forced}
          onChange={(value) => {
            // Turning this off from another device would lock this browser out.
            if (!value && setup.data && !setup.data.local_client) setConfirmOff(true);
            else apply(value);
          }}
        />
      </Row>
      <Modal
        open={confirmOff}
        onOpenChange={setConfirmOff}
        title="Lock out this device?"
        description="You're managing the router from another device. After this, the dashboard only works on the machine running the router."
        width={420}
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmOff(false)}>
            Keep remote access
          </Button>
          <Button
            onClick={() => {
              setConfirmOff(false);
              apply(false);
            }}
          >
            Turn off
          </Button>
        </div>
      </Modal>
    </>
  );
}
