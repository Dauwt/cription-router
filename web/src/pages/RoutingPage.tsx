import { useEffect, useMemo, useState, type DragEvent, type HTMLAttributes, type ReactNode } from "react";
import { useBlocker } from "react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, endpoints } from "../lib/api";
import { readiness } from "../lib/accounts";
import { getProvider } from "../lib/providers";
import { queryKeys, quotaByAccount, useCredentials, useQuota, useNow } from "../lib/queries";
import { boostsFrom, type RulesExplanation } from "../lib/rules";
import { QuotaRules } from "./RoutingRules";
import {
  applyPreset,
  computeShares,
  countChanges,
  describeRouting,
  diffRouting,
  draftFromServer,
  moveInOrder,
  normalizeRule,
  ordered,
  presetFor,
  setRank,
  setWeight,
  type DraftAccount,
  type Preset,
  type RoutingDraft,
  type RoutingSettings,
  type Share,
} from "../lib/routing";
import { AccountAccent, AccountIcon } from "../components/AccountIdentity";
import { Button, cx, ErrorText, Modal, PageHeader, SectionLabel, Segmented, Skeleton, Slider, StatusDot, Stepper, Surface, Switch, useToast } from "../components/ui";

const presets: Array<{ id: Preset; title: string; hint: string }> = [
  { id: "primary-backup", title: "Primary + backup", hint: "Use one account until it can't serve, then the next" },
  { id: "spread", title: "Spread evenly", hint: "Rotate through every account in turn" },
  { id: "custom", title: "Custom split", hint: "Choose how much each account gets" },
];

export function RoutingPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const credentials = useCredentials();
  const quota = useQuota();
  const settings = useQuery({ queryKey: ["routing"], queryFn: () => api<RoutingSettings>(endpoints.routing) });

  const original = useMemo(
    () => (settings.data && credentials.data ? draftFromServer(settings.data, credentials.data.files) : null),
    [settings.data, credentials.data],
  );
  const [draft, setDraft] = useState<RoutingDraft | null>(null);
  const changes = original && draft ? countChanges(original, draft) : 0;
  const now = useNow();
  const [view, setView] = useState<"now" | "without">("now");

  // What the draft's rules do right now, checked by the router (it holds the quota data).
  const draftRules = draft?.rules.map(normalizeRule) ?? [];
  const explain = useQuery({
    queryKey: ["routing-explain", JSON.stringify(draftRules)],
    queryFn: () => api<RulesExplanation>(endpoints.routingExplain, { method: "POST", body: { quota_rules: draftRules } }),
    enabled: draftRules.length > 0,
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });

  // Follow server updates (polling, other tabs) while there are no local edits.
  useEffect(() => {
    if (original) {
      setDraft((current) => !current || changes === 0 ? original : {
        ...current,
        accounts: current.accounts.map((account) => ({ ...account, appearance: original.accounts.find((a) => a.id === account.id)?.appearance })),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [original]);

  const apply = useMutation({
    mutationFn: () => {
      const update = original && draft ? diffRouting(original, draft) : null;
      return update ? api(endpoints.routing, { method: "PUT", body: update }) : Promise.resolve(null);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["routing"] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.credentials }),
        queryClient.invalidateQueries({ queryKey: ["routing-explain"] }),
      ]);
      toast.show("Routing updated.");
    },
    onError: (error) => toast.show(`Couldn't apply routing: ${error.message}`, "error"),
  });

  // After a successful apply, adopt the fresh server state as the new baseline.
  useEffect(() => {
    if (apply.isSuccess && original) {
      setDraft(original);
      apply.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [original]);

  const blocker = useBlocker(changes > 0 && !apply.isPending);
  useEffect(() => {
    if (changes === 0) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changes]);

  if (credentials.isError || settings.isError) {
    return (
      <>
        <PageHeader title="Routing" />
        <ErrorText>Couldn't load routing: {(credentials.error ?? settings.error)?.message}</ErrorText>
      </>
    );
  }
  if (!draft || !original) {
    return (
      <>
        <PageHeader title="Routing" />
        <Skeleton className="mb-2 h-20" />
        <Skeleton className="h-64" />
      </>
    );
  }

  const preset = presetFor(draft.strategy);
  const liveBoosts = draft.rules.length > 0 ? boostsFrom(explain.data) : new Map();
  const boosts = view === "now" ? liveBoosts : new Map();
  const shares = computeShares(draft, boosts);
  const quotas = quotaByAccount(quota.data);
  const statusById = new Map(credentials.data!.files.map((c) => [c.id, readiness(c, quotas.get(c.id))]));

  return (
    <div className="pb-24">
      <PageHeader title="Routing" description="Every request goes to the highest-priority account that can serve its model." />

      <div role="radiogroup" aria-label="Routing preset" className="mb-6 grid grid-cols-3 gap-2">
        {presets.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={preset === p.id}
            onClick={() => setDraft(applyPreset(draft, p.id))}
            className={cx(
              "rounded-xl p-4 text-left transition-[background-color,box-shadow] duration-150",
              preset === p.id ? "bg-surface-2 shadow-[inset_0_0_0_1.5px_var(--color-accent)]" : "bg-surface-1 hover:bg-surface-2/70",
            )}
          >
            <div className="font-serif text-[17px]">{p.title}</div>
            <div className="mt-1 text-xs text-muted">{p.hint}</div>
          </button>
        ))}
      </div>

      {draft.accounts.length === 0 ? (
        <Surface className="p-6 text-sm text-muted">Connect an account first; routing decides how connected accounts share traffic.</Surface>
      ) : (
        <AccountTable draft={draft} shares={shares} statusById={statusById} onChange={setDraft} />
      )}

      {draft.accounts.length > 0 && (
        <Surface className="mt-4 space-y-1 p-5">
          <div className="flex items-start justify-between gap-4">
            <SectionLabel>In practice</SectionLabel>
            {liveBoosts.size > 0 && (
              <Segmented
                label="Show shares"
                size="xs"
                value={view}
                onChange={setView}
                options={[
                  { value: "now", label: "Right now" },
                  { value: "without", label: "Without rules" },
                ]}
              />
            )}
          </div>
          {describeRouting(draft, boosts).map((line) => (
            <p key={line} className="font-serif text-[16px] leading-relaxed">
              {line}
            </p>
          ))}
          <p className="pt-1 text-xs text-dim">Accounts that are cooling down or need reconnecting are skipped until they recover.</p>
        </Surface>
      )}

      <Surface className="mt-4 flex items-center justify-between gap-6 p-5">
        <div>
          <div className="font-serif text-[17px]">Keep conversations on one account</div>
          <p className="mt-1 text-xs text-muted">
            Follow-up messages go to the same account, so the provider's prompt cache is reused. Turn off to rebalance every request.
          </p>
        </div>
        <Switch
          checked={draft.sessionAffinity}
          onChange={(value) => setDraft({ ...draft, sessionAffinity: value })}
          label="Keep conversations on one account"
        />
      </Surface>

      <QuotaRules draft={draft} onChange={setDraft} explanation={explain.data} explainError={explain.isError ? explain.error.message : undefined} now={now} />

      {changes > 0 && (
        <DraftBar
          changes={changes}
          applying={apply.isPending}
          onDiscard={() => setDraft(original)}
          onApply={() => apply.mutate()}
        />
      )}

      <Modal
        open={blocker.state === "blocked"}
        onOpenChange={(open) => !open && blocker.reset?.()}
        title="Leave without applying?"
        description={`You have ${changes} unsaved routing ${changes === 1 ? "change" : "changes"}.`}
        width={400}
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => blocker.reset?.()}>
            Stay
          </Button>
          <Button onClick={() => blocker.proceed?.()}>Discard and leave</Button>
        </div>
      </Modal>
    </div>
  );
}

function DraftBar({ changes, applying, onDiscard, onApply }: { changes: number; applying: boolean; onDiscard: () => void; onApply: () => void }) {
  return (
    <div className="fixed bottom-6 left-[calc(50%+110px)] z-30 flex -translate-x-1/2 animate-rise-in items-center gap-3 rounded-xl bg-surface-3 py-2 pr-2 pl-4 text-sm shadow-[0_12px_30px_rgba(0,0,0,0.45)]">
      <span className="text-muted">
        {changes} unsaved {changes === 1 ? "change" : "changes"}
      </span>
      <Button variant="secondary" size="sm" onClick={onDiscard} disabled={applying}>
        Discard
      </Button>
      <Button size="sm" onClick={onApply} disabled={applying}>
        {applying ? "Applying…" : "Apply"}
      </Button>
    </div>
  );
}

export function AccountTable({
  draft,
  shares,
  statusById,
  onChange,
}: {
  draft: RoutingDraft;
  shares: Map<string, Share>;
  statusById: Map<string, ReturnType<typeof readiness>>;
  onChange: (draft: RoutingDraft) => void;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const orderedMode = draft.strategy === "fill-first";
  const custom = draft.strategy === "weighted-round-robin";
  const rows = ordered(draft.accounts);
  const lastDropRow = rows.filter((row) => row.id !== dragging).at(-1)?.id;
  const maxRank = Math.max(...rows.map((a) => a.rank));
  const tiers = [...new Set(rows.map((a) => a.rank))];
  const weightMax = Math.max(10, ...draft.accounts.map((a) => a.weight));
  const columns = custom ? "grid-cols-[14px_26px_1fr_96px_minmax(140px,1.1fr)_64px]" : "grid-cols-[14px_26px_1fr_96px_64px]";

  const endDrag = () => {
    setDragging(null);
    setDropTarget(null);
  };
  const dropOn = (target: string) => (event: DragEvent) => {
    event.preventDefault();
    if (!dragging) return;
    if (target.startsWith("row:")) onChange(moveInOrder(draft, dragging, target.slice(4)));
    else if (target === "end") onChange(orderedMode ? moveInOrder(draft, dragging, null) : setRank(draft, dragging, maxRank + 1));
    else if (target.startsWith("tier:")) onChange(setRank(draft, dragging, Number(target.slice(5))));
    endDrag();
  };
  // Resolve the entire table, including gaps and controls, to a drop destination.
  // Only the handle starts a drag; the native browser drag still scrolls at the edges.
  const targetAt = (event: DragEvent<HTMLElement>): string => {
    if (event.target instanceof Element && event.target.closest("[data-drop-end]")) return "end";
    if (orderedMode) {
      const targets = event.currentTarget.querySelectorAll<HTMLElement>("[data-row]");
      for (const row of targets) {
        if (row.dataset.row === dragging) continue;
        const bounds = row.getBoundingClientRect();
        if (event.clientY < bounds.top + bounds.height / 2) return `row:${row.dataset.row}`;
      }
      return "end";
    }
    const sections = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-rank]")];
    const distance = (section: HTMLElement) => {
      const bounds = section.getBoundingClientRect();
      return Math.max(bounds.top - event.clientY, 0, event.clientY - bounds.bottom);
    };
    const closest = sections.reduce<HTMLElement | undefined>((best, section) => !best || distance(section) < distance(best) ? section : best, undefined);
    return closest ? `tier:${closest.dataset.rank}` : "end";
  };
  const over = (event: DragEvent<HTMLElement>) => {
    if (!dragging) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTarget(targetAt(event));
  };

  // Stepper: in Primary + backup each account is its own step, so moving swaps with a neighbour.
  const stepRank = (account: DraftAccount, next: number) => {
    if (!orderedMode) return onChange(setRank(draft, account.id, next));
    const index = rows.findIndex((a) => a.id === account.id);
    const target = next < account.rank ? rows[index - 1] : rows[index + 2];
    onChange(moveInOrder(draft, account.id, target ? target.id : null));
  };

  return (
    <div
      onDragOver={over}
      onDrop={(event) => dropOn(targetAt(event))(event)}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropTarget(null);
      }}
    >
      <div className={cx("grid items-center gap-3 px-3 pb-1.5 text-[10px] font-medium tracking-[0.08em] text-muted uppercase", columns)}>
        <span />
        <span />
        <span>Account</span>
        <span>Priority</span>
        {custom && <span>Weight</span>}
        <span className="text-right">Share</span>
      </div>

      {tiers.map((rank) => (
        <section
          key={rank}
          data-rank={rank}
          className={cx("rounded-xl transition-colors duration-150", !orderedMode && dropTarget === `tier:${rank}` && "bg-accent/5")}
        >
          {!orderedMode && (
            <div className="mt-3 mb-1 px-3 text-[10px] font-medium tracking-[0.08em] text-dim uppercase">
              Priority {rank} · {rank === 1 ? "preferred" : "backup"}
            </div>
          )}
          <div className="space-y-1">
            {rows
              .filter((a) => a.rank === rank)
              .map((account) => (
                <Row
                  key={account.id}
                  account={account}
                  columns={columns}
                  custom={custom}
                  weightMax={weightMax}
                  share={shares.get(account.id)}
                  status={statusById.get(account.id)}
                  maxRank={maxRank}
                  dragging={dragging === account.id}
                  dropBefore={orderedMode && dropTarget === `row:${account.id}` && dragging !== account.id}
                  dropAfter={orderedMode && dropTarget === "end" && account.id === lastDropRow}
                  handleProps={{
                    draggable: true,
                    onDragStart: (event: DragEvent<HTMLElement>) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", account.id);
                      // Drag preview is the whole row, though only the handle starts a drag
                      // (so sliders and steppers inside the row keep working normally).
                      const row = event.currentTarget.closest("[data-row]");
                      if (row instanceof HTMLElement) event.dataTransfer.setDragImage(row, 24, row.offsetHeight / 2);
                      setDragging(account.id);
                    },
                    onDragEnd: endDrag,
                  }}
                  onRank={(next) => stepRank(account, next)}
                  onWeight={(weight) => onChange(setWeight(draft, account.id, weight))}
                />
              ))}
          </div>
        </section>
      ))}

      {dragging && (
        <div
          data-drop-end
          className={cx(
            "mt-2 animate-fade-in rounded-lg px-4 py-2.5 text-center text-xs text-muted outline-[1.5px] -outline-offset-[1.5px] outline-surface-3 outline-dashed",
            dropTarget === "end" && "bg-accent/5 text-ink",
          )}
        >
          {orderedMode ? "Drop here to make it the last fallback" : "Drop here for a new, lower priority"}
        </div>
      )}
      <p className="mt-2 px-3 text-[11px] text-dim">
        Drag accounts by the handle, or use the priority stepper. {orderedMode ? "Accounts are tried top to bottom." : "Shares are per provider: a Claude request is only served by Claude accounts."}
      </p>
    </div>
  );
}

function Row({
  account,
  columns,
  custom,
  weightMax,
  share,
  status,
  maxRank,
  dragging,
  dropBefore,
  dropAfter,
  handleProps,
  onRank,
  onWeight,
}: {
  account: DraftAccount;
  columns: string;
  custom: boolean;
  weightMax: number;
  share?: Share;
  status?: ReturnType<typeof readiness>;
  maxRank: number;
  dragging: boolean;
  dropBefore: boolean;
  dropAfter: boolean;
  handleProps: HTMLAttributes<HTMLSpanElement>;
  onRank: (rank: number) => void;
  onWeight: (weight: number) => void;
}) {
  return (
    <div
      data-row={account.id}
      className={cx(
        "grid items-center gap-3 rounded-lg bg-surface-1 px-3 py-2.5 transition-[opacity,box-shadow] duration-150",
        columns,
        !account.enabled && "opacity-50",
        dragging && "opacity-40",
        dropBefore && "shadow-[inset_0_2px_0_var(--color-accent)]",
        dropAfter && "shadow-[inset_0_-2px_0_var(--color-accent)]",
      )}
    >
      <span {...handleProps} aria-hidden className="-mx-3 -my-2.5 cursor-grab px-3 py-2.5 text-[11px] tracking-[-2px] text-dim select-none active:cursor-grabbing" title="Drag to reorder">
        ⋮⋮
      </span>
      <AccountIcon account={account} size={22} />
      <span className="min-w-0">
        <span className="block truncate font-serif text-[15px]"><AccountAccent account={account} />{account.label}</span>
        <span className="block text-[11px] text-muted">{getProvider(account.provider).name}</span>
        {status && status.tone !== "ok" && (
          <span className="flex items-center gap-1.5 text-[11px] text-muted">
            <StatusDot tone={status.tone} />
            {status.label}
          </span>
        )}
        {share?.boosted && share.role === "active" && (
          <span className="block text-[11px] text-accent/90">{share.share < 1 ? "Quota rule: more traffic right now" : "Quota rule: used first right now"}</span>
        )}
      </span>
      <Stepper value={account.rank} min={1} max={maxRank + 1} onChange={onRank} label={`priority of ${account.label}`} />
      {custom && (
        <span className="flex items-center gap-2.5">
          <Slider value={account.weight} min={0} max={weightMax} onChange={onWeight} label={`weight of ${account.label}`} disabled={!account.enabled} />
          <span className="w-5 text-right font-mono text-[11px] text-muted tabular">{account.weight}</span>
        </span>
      )}
      <ShareCell share={share} />
    </div>
  );
}

function ShareCell({ share }: { share?: Share }) {
  let content: ReactNode = "—";
  if (share?.role === "active" && share.boosted) {
    content = (
      <span className="text-accent" title="A quota rule is giving this account more traffic right now">
        <span aria-hidden>↑ </span>
        {Math.round(share.share * 100)}%<span className="sr-only"> (boosted by a quota rule)</span>
      </span>
    );
  } else if (share?.role === "active") content = `${Math.round(share.share * 100)}%`;
  else if (share?.role === "standby") content = <span className="text-dim">next</span>;
  else if (share?.role === "fallback") content = <span className="text-dim">backup</span>;
  else if (share?.role === "off") content = <span className="text-dim">off</span>;
  return <span className="text-right font-mono text-xs tabular transition-colors">{content}</span>;
}
