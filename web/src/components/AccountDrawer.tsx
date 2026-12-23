import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, endpoints, type AccountQuota, type Credential, type ModelList, type ModelsRefresh } from "../lib/api";
import { accountName, planLabel, readiness, recentCounts } from "../lib/accounts";
import { useConnect } from "../lib/connect";
import { formatCount, formatSince, parseDate } from "../lib/format";
import { getProvider } from "../lib/providers";
import { queryKeys, useNow, useRefreshModels, useRefreshQuota, useUsageHistory } from "../lib/queries";
import { accountTotals } from "../lib/activity";
import { organizeModels, type ModelOrder } from "../lib/models";
import { mainWindows } from "../lib/quota";
import { ResetCreditsRow } from "./ResetCredits";
import { QuotaWindowRow } from "./QuotaWindows";
import { rankOf } from "../lib/routing";
import { AccountActivity } from "./AccountActivity";
import { AccountIcon } from "./AccountIdentity";
import { AccountAppearanceEditor } from "./AccountAppearanceEditor";
import { Button, cx, Drawer, ErrorText, Input, Modal, Spinner, StatusDot, useToast } from "./ui";

export function AccountDrawer({
  account,
  accounts,
  quota,
  onClose,
  activeRequests,
}: {
  account: Credential | null;
  activeRequests?: number;
  accounts: Credential[];
  quota?: AccountQuota;
  onClose: () => void;
}) {
  // Keep the last account while the drawer animates closed.
  const [shown, setShown] = useState(account);
  useEffect(() => {
    if (account) setShown(account);
  }, [account]);

  return (
    <Drawer
      open={Boolean(account)}
      onOpenChange={(open) => !open && onClose()}
      title={
        shown && (
          <>
            <AccountIcon account={shown} size={26} />
            <span className="truncate">{accountName(shown, accounts)}</span>
          </>
        )
      }
      description={shown ? `${getProvider(shown.provider).name} account details` : undefined}
    >
      {shown && <DrawerBody activeRequests={account ? activeRequests : undefined} key={shown.id} account={shown} accounts={accounts} quota={account ? quota : undefined} onClose={onClose} />}
    </Drawer>
  );
}

function DrawerBody(props: { activeRequests?: number; account: Credential; accounts: Credential[]; quota?: AccountQuota; onClose: () => void }) {
  const [tab, setTab] = useState<"details" | "appearance">("details");
  return <>
    <div role="group" aria-label="Account section" className="flex rounded-lg bg-canvas p-1">
      {(["details", "appearance"] as const).map((value) => <button key={value} type="button" aria-pressed={tab === value} onClick={() => setTab(value)} className={cx("flex-1 rounded-md py-1.5 text-[13px]", tab === value ? "bg-surface-2 text-ink" : "text-muted hover:text-ink")}>{value === "details" ? "Details" : "Appearance"}</button>)}
    </div>
    {tab === "appearance" ? <AccountAppearanceEditor account={props.account} accounts={props.accounts} plan={props.quota?.plan} onDone={() => setTab("details")} /> : <AccountDetails {...props} />}
  </>;
}

function AccountDetails({ account, accounts, quota, onClose, activeRequests }: { activeRequests?: number; account: Credential; accounts: Credential[]; quota?: AccountQuota; onClose: () => void }) {
  const connect = useConnect();
  // The connect modal is its own dialog; close the drawer first so the two don't compete for focus.
  const reconnect = (target: Credential) => {
    connect.reconnect(target);
    onClose();
  };
  const state = readiness(account, quota);
  const plan = quota?.plan || planLabel(account);
  const day = useUsageHistory("24h");
  const last24 = accountTotals(day.data, account.id);
  const recent = last24 ? { ok: last24.r - last24.f, failed: last24.f } : recentCounts(account);
  const signIn = state.kind === "reconnect";
  const problem = account.refresh_error?.message || (state.tone !== "ok" ? account.last_error?.message || account.status_message || state.detail : undefined);
  const refreshed = parseDate(account.last_refresh);

  return (
    <>
      <NicknameField account={account} accounts={accounts} />

      {signIn && (
        <div className="rounded-lg bg-danger/10 p-3.5 text-sm">
          <p className="text-ink">This account needs to sign in again.</p>
          <p className="mt-1 text-xs text-muted">Until then it won't receive traffic.</p>
          <Button className="mt-3" size="sm" onClick={() => reconnect(account)}>
            Reconnect now
          </Button>
        </div>
      )}

      {!signIn && state.kind && (
        <div role="status" className="rounded-lg bg-warn/10 p-3.5 text-sm">
          <p className="text-ink">{accountName(account, accounts)}: {state.label}</p>
          {state.detail && <p className="mt-1 text-xs text-muted">{state.detail}</p>}
        </div>
      )}

      <dl className="grid grid-cols-[104px_1fr] gap-x-3 gap-y-2.5 text-[13px]">
        <Row label="Account">
          <HiddenEmail email={account.email} />
        </Row>
        <Row label="Provider">{getProvider(account.provider).name}</Row>
        {plan && <Row label="Plan">{plan}</Row>}
        <Row label="Status">
          <span className="inline-flex items-center gap-1.5">
            <StatusDot tone={state.tone} />
            {state.label}
          </span>
        </Row>
        {activeRequests !== undefined ? <Row label="Activity"><AccountActivity count={activeRequests} /></Row> : null}
        <Row label="Routing">
          Priority {rankOf(account, accounts)}
          {rankOf(account, accounts) === 1 && <span className="text-muted"> (preferred)</span>}
          {account.weight !== undefined && <span className="text-muted"> · weight {account.weight}</span>}
        </Row>
        <Row label={last24 ? "24 hourly buckets" : "Last 3 hours"}>
          {formatCount(recent.ok)} ok
          <span className={cx(recent.failed > 0 ? "text-warn" : "text-muted")}> · {formatCount(recent.failed)} failed</span>
        </Row>
        {refreshed && <Row label="Token refreshed">{formatSince(refreshed)}</Row>}
        {problem && <Row label="Last problem">{<span className="text-muted">{problem}</span>}</Row>}
      </dl>

      <QuotaSection account={account} quota={quota} />

      <ModelsList account={account} />

      <div className="flex flex-wrap gap-2">
        {!signIn && !state.kind && (
          <Button variant="secondary" size="sm" onClick={() => reconnect(account)}>
            Reconnect
          </Button>
        )}
      </div>

      <RemoveAccount account={account} name={accountName(account, accounts)} onRemoved={onClose} />
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

/** Blurred until clicked; it blurs again when the drawer closes (this component unmounts). */
function HiddenEmail({ email }: { email?: string }) {
  const [revealed, setRevealed] = useState(false);
  if (!email) return <span className="text-dim">Not reported</span>;
  return (
    <button
      type="button"
      onClick={() => setRevealed((r) => !r)}
      aria-label={revealed ? "Hide email" : "Reveal email"}
      title={revealed ? "Click to hide" : "Click to reveal"}
      className="max-w-full truncate rounded-[5px] text-left transition-[filter] duration-200"
      style={{ filter: revealed ? "none" : "blur(3px)" }}
    >
      {email}
    </button>
  );
}

function NicknameField({ account, accounts }: { account: Credential; accounts: Credential[] }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const current = account.nickname ?? "";
  const [value, setValue] = useState(current || accountName(account, accounts));

  const save = useMutation({
    mutationFn: (nickname: string) => api(endpoints.credentialFields, { method: "PATCH", body: { name: account.name, nickname } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.credentials }),
    onError: (error) => toast.show(`Couldn't rename: ${error.message}`, "error"),
  });

  const commit = () => {
    const next = value.trim();
    if (next === (current || accountName(account, accounts))) return;
    save.mutate(next);
  };

  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between text-[11px] font-medium tracking-[0.08em] text-muted uppercase">
        Nickname {save.isPending && <Spinner className="size-3" />}
      </span>
      <Input
        value={value}
        maxLength={40}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setValue(current || accountName(account, accounts));
            e.stopPropagation();
          }
        }}
        className="font-serif text-[15px]"
      />
    </label>
  );
}

const modelOrderKey = "cription.modelOrder";

function readModelOrder(): ModelOrder {
  try {
    const saved = localStorage.getItem(modelOrderKey);
    if (saved === "version" || saved === "alphabetical") return saved;
  } catch {
    // The drawer can still be used when browser storage is blocked.
  }
  return "family";
}

function refreshSummary({ accounts, refreshed }: ModelsRefresh, provider: string): string {
  if (refreshed < accounts) return `Updated ${refreshed} of ${accounts} ${provider} accounts. The rest keep their current list.`;
  return accounts === 1 ? "Models are up to date." : `Models are up to date for all ${accounts} ${provider} accounts.`;
}

export function ModelsList({ account }: { account: Credential }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState(readModelOrder);
  const models = useQuery({
    queryKey: [...queryKeys.credentialModels, account.id],
    queryFn: () => api<ModelList>(`${endpoints.credentialModels}?name=${encodeURIComponent(account.name)}`),
    enabled: open,
    staleTime: 5 * 60_000,
  });
  const refresh = useRefreshModels(account.provider);
  const provider = getProvider(account.provider).name;
  const available = models.data?.models ?? [];
  const groups = open ? organizeModels(available, order, search) : [];
  const resultCount = groups.reduce((count, group) => count + group.models.length, 0);

  function changeOrder(next: ModelOrder) {
    setOrder(next);
    try {
      localStorage.setItem(modelOrderKey, next);
    } catch {
      // Keep the selection for the current drawer if it cannot be saved.
    }
  }

  return (
    <div className="rounded-lg bg-surface-2">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between rounded-lg px-3.5 py-2.5 text-[13px]">
        <span className="flex items-center gap-2">
          Available models
          {models.data && <span className="rounded-md bg-surface-3 px-1.5 py-0.5 text-[11px] leading-none text-muted tabular">{available.length}</span>}
        </span>
        <span aria-hidden className={cx("text-muted transition-transform duration-200", open && "rotate-180")}>
          ▾
        </span>
      </button>
      {open && (
        <div className="animate-fade-in px-3.5 pb-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p role="status" aria-label="Model refresh" className="text-xs text-muted">
              {refresh.isPending
                ? `Checking ${provider} for new models…`
                : refresh.data
                  ? refreshSummary(refresh.data, provider)
                  : `Refreshes every ${provider} account.`}
            </p>
            <Button size="sm" variant="ghost" className="-mr-2" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
              {refresh.isPending ? <Spinner className="size-3" /> : "↻"} Refresh models
            </Button>
          </div>
          {refresh.isError && <ErrorText>Couldn't refresh models: {refresh.error.message}</ErrorText>}
          {models.isPending && <Spinner />}
          {models.isError && <ErrorText>{models.error.message}</ErrorText>}
          {models.data && available.length === 0 && <p className="text-xs text-muted">No models reported for this account yet.</p>}
          {available.length > 0 && (
            <>
              <div className="flex flex-wrap gap-2">
                <input
                  type="search"
                  aria-label="Search models"
                  placeholder="Search models…"
                  value={search}
                  onChange={(event) => setSearch(event.currentTarget.value)}
                  className="min-w-0 flex-[1_1_8rem] rounded-md bg-surface-1 px-2.5 py-2 text-xs text-ink placeholder:text-muted"
                />
                <select
                  aria-label="Organize models"
                  value={order}
                  onChange={(event) => changeOrder(event.currentTarget.value as ModelOrder)}
                  className="max-w-full rounded-md bg-surface-3 px-2 py-2 text-xs text-ink"
                >
                  <option value="family">By family</option>
                  <option value="version">By version</option>
                  <option value="alphabetical">Alphabetical</option>
                </select>
              </div>
              <p role="status" className={resultCount ? "sr-only" : "mt-3 text-xs text-muted"}>
                {resultCount === 0 ? "No models match your search." : `${resultCount} of ${available.length} models`}
              </p>
              {resultCount > 0 && (
                <div role="region" aria-label="Model results" tabIndex={0} className="mt-2 max-h-64 space-y-3 overflow-y-auto rounded-md bg-surface-1 p-1.5 [scrollbar-width:thin]">
                  {groups.map((group) => (
                    <div key={group.label}>
                      {group.label && <h3 className="rounded-sm bg-surface-2 px-2 py-1 text-[11px] font-medium text-muted">{group.label}</h3>}
                      <ul className="px-2 py-0.5 text-xs leading-relaxed text-ink">
                        {group.models.map((model) => (
                          <li key={model.id} className="py-1 wrap-anywhere" title={model.id}>{model.name}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function RemoveAccount({ account, name, onRemoved }: { account: Credential; name: string; onRemoved: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => api(`${endpoints.credentials}?name=${encodeURIComponent(account.name)}`, { method: "DELETE" }),
    onSuccess: async () => {
      setConfirming(false);
      onRemoved();
      toast.show(`${name} was removed.`);
      await queryClient.invalidateQueries({ queryKey: queryKeys.credentials });
    },
  });

  return (
    <>
      <div className="mt-auto pt-2">
        <Button variant="danger" size="sm" className="-ml-2.5" onClick={() => setConfirming(true)}>
          Remove account…
        </Button>
      </div>
      <Modal open={confirming} onOpenChange={setConfirming} title={`Remove ${name}?`} description="Its saved sign-in is deleted from this router. You can connect it again later." width={400}>
        {remove.isError && <ErrorText>{remove.error.message}</ErrorText>}
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button onClick={() => remove.mutate()} disabled={remove.isPending}>
            {remove.isPending ? "Removing…" : "Remove"}
          </Button>
        </div>
      </Modal>
    </>
  );
}

function QuotaSection({ account, quota }: { account: Credential; quota?: AccountQuota }) {
  const refresh = useRefreshQuota();
  const toast = useToast();
  const now = useNow();
  const { fiveHour, weekly, extra } = mainWindows(quota);
  const windows = [fiveHour, weekly, ...extra].filter((w) => w !== undefined);
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium tracking-[0.08em] text-muted uppercase">Quota</span>
        {quota?.supported && (
          <Button
            size="sm"
            variant="ghost"
            className="-mr-2"
            disabled={refresh.isPending}
            onClick={() => refresh.mutate([account.id], { onError: (e) => toast.show(`Couldn't refresh quota: ${e.message}`, "error") })}
          >
            {refresh.isPending ? <Spinner className="size-3" /> : "↻"} Refresh quota
          </Button>
        )}
      </div>
      {windows.length > 0 ? (
        windows.map((window) => <QuotaWindowRow key={window.id} window={window} quota={quota} now={now} />)
      ) : (
        <p className="text-[13px] text-muted">{!quota ? "Checking…" : (quota.error?.message ?? "No quota reported for this account.")}</p>
      )}
      <ResetCreditsRow className="mt-1" account={account} quota={quota} />

    </section>
  );
}
