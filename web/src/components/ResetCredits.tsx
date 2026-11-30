import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ApiError,
  api,
  type AccountQuota,
  type Credential,
  type QuotaList,
  type ResetCredit,
  type ResetCreditResult,
} from "../lib/api";
import { accountName } from "../lib/accounts";
import { formatClock, formatDuration, formatSince, parseDate } from "../lib/format";
import { availableResets } from "../lib/quota";
import { queryKeys, useNow } from "../lib/queries";
import { AccountIcon } from "./AccountIdentity";
import { Button, cx, ErrorText, Modal, Skeleton, Spinner, useToast } from "./ui";

const endpoint = "/v8/management/quota/reset-credits";
const DAY = 86_400_000;

function ResetIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={cx("size-4 shrink-0", className)} fill="none" aria-hidden="true">
      <path
        d="M4 7a6.5 6.5 0 1 1-.4 5M4 3v4h4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A ticket with a perforation: a saved credit you can spend. Drawn bare, never in a tile. */
function TicketIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={cx("size-4 shrink-0", className)} fill="none" aria-hidden="true">
      <path
        d="M3 6.5A1.5 1.5 0 0 1 4.5 5h11A1.5 1.5 0 0 1 17 6.5V8a2 2 0 0 0 0 4v1.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 13.5V12a2 2 0 0 0 0-4Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M12.5 5.5v1.4M12.5 9.3v1.4M12.5 13.1v1.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function Chevron() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5 shrink-0" fill="none" aria-hidden="true">
      <path d="m6 3.5 4.5 4.5L6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** "Expires in 3 d 4 h", warm when under a day, or an honest "not reported". */
function expiryText(credit: ResetCredit, now: number): { text: string; soon: boolean; exact?: Date } {
  const expires = parseDate(credit.expires_at);
  if (!expires) return { text: "No expiry reported by the provider", soon: false };
  const left = expires.getTime() - now;
  if (left <= 0) return { text: "Expired", soon: true, exact: expires };
  return { text: `Expires in ${formatDuration(left)}`, soon: left < DAY, exact: expires };
}

function ExpiryLine({ credit, now }: { credit: ResetCredit; now: number }) {
  const { text, soon, exact } = expiryText(credit, now);
  return (
    <p className="text-xs text-muted">
      <span className={cx(soon && "text-warn")}>{text}</span>
      {exact && (
        <>
          {" · "}
          <time dateTime={credit.expires_at!} title={exact.toLocaleString(undefined, { dateStyle: "full", timeStyle: "long" })}>
            {formatClock(exact, new Date(now))}
          </time>
        </>
      )}
    </p>
  );
}

const outcomes: Record<ResetCreditResult["outcome"], string> = {
  reset: "Reset used. Your account's limits have been reset.",
  already_redeemed: "This reset was already used. Quota refreshed.",
  nothing_to_reset: "The provider reports no limits to reset. No reset was used.",
  no_credit: "This reset is no longer available. Credits refreshed.",
};

/**
 * Quiet row under an account's quota bars. It only appears when there is
 * something to say: saved resets to spend, or a lookup that failed. A provider
 * that reports nothing, or zero resets, leaves the quota view uncluttered.
 */
export function ResetCreditsRow({
  account,
  accounts = [account],
  quota,
  className,
}: {
  account: Credential;
  accounts?: Credential[];
  quota?: AccountQuota;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const now = useNow();
  if (account.provider !== "codex" && account.provider !== "claude") return null;
  const summary = quota?.reset_credits;
  const credits = availableResets(summary?.credits ?? [], now);
  const count = credits.reduce((sum, credit) => sum + credit.remaining, 0);
  const failed = Boolean(summary?.error);
  // Keep the dialog mounted while open even if the last reset was just spent.
  if (!open && !failed && count === 0) return null;

  const next = credits.map((credit) => parseDate(credit.expires_at)).find((d) => d !== null);
  const nextLeft = next ? next.getTime() - now : null;
  const urgent = !failed && nextLeft !== null && nextLeft < DAY;

  return (
    <div className={className}>
      <div className="h-px bg-surface-2" />
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cx(
          "group -mx-1.5 mt-2.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-xs",
          "transition-colors duration-150 hover:bg-surface-2/70 focus-visible:outline-2 focus-visible:outline-accent/60",
        )}
      >
        <TicketIcon className={cx("transition-transform duration-200 group-hover:-rotate-6", failed ? "text-dim" : urgent ? "text-warn" : "text-ok")} />
        <span className="min-w-0 truncate">
          <span className="font-medium text-ink">
            {failed ? "Saved resets unavailable" : `${count} ${count === 1 ? "reset" : "resets"}`}
          </span>
          <span className={cx(urgent ? "text-warn" : "text-muted")}>
            {failed
              ? " · Couldn't read them from the provider"
              : nextLeft === null
                ? " · No expiry reported"
                : ` · next expires in ${formatDuration(nextLeft)}`}
          </span>
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-0.5 text-dim transition-colors group-hover:text-ink">
          {failed && <span className="mr-0.5">Retry</span>}
          <span className="transition-transform duration-200 group-hover:translate-x-0.5">
            <Chevron />
          </span>
        </span>
      </button>
      {open && <CreditMenu account={account} accounts={accounts} quota={quota} onClose={() => setOpen(false)} />}
    </div>
  );
}

function CreditMenu({
  account,
  accounts,
  quota,
  onClose,
}: {
  account: Credential;
  accounts: Credential[];
  quota?: AccountQuota;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const now = useNow(30_000);
  const [selected, setSelected] = useState<ResetCredit | null>(null);
  // Keep the claim ID on uncertain responses. A retry must address the same claim,
  // especially for Claude grants containing more than one reset. Session storage
  // also preserves an unanswered claim when this dialog is closed or reloaded.
  const claim = useRef<string | null>(null);
  const name = accountName(account, accounts);
  const updateQuota = (data: AccountQuota) =>
    client.setQueryData<QuotaList>(
      queryKeys.quota,
      (previous) =>
        previous && {
          accounts: previous.accounts.map((entry) => (entry.auth_id === data.auth_id ? data : entry)),
        },
    );
  const detail = useQuery({
    queryKey: ["reset-credits", account.id],
    queryFn: async () => {
      const data = await api<AccountQuota>(`${endpoint}?auth_id=${encodeURIComponent(account.id)}`);
      updateQuota(data);
      return data;
    },
    retry: false,
    refetchOnWindowFocus: false,
  });
  const consume = useMutation({
    mutationFn: (credit: ResetCredit) => {
      const storageKey = `cription.resetClaim:${account.id}:${credit.id}`;
      claim.current ??= sessionStorage.getItem(storageKey) ?? crypto.randomUUID();
      sessionStorage.setItem(storageKey, claim.current);
      return api<ResetCreditResult>(`${endpoint}/consume`, {
        method: "POST",
        body: {
          auth_id: account.id,
          credit_id: credit.id,
          request_id: claim.current,
          confirmed: true,
        },
      });
    },
    retry: false,
    onError: (error, credit) => {
      if (error instanceof ApiError && error.retrySameRequest === false) {
        sessionStorage.removeItem(`cription.resetClaim:${account.id}:${credit.id}`);
        claim.current = null;
      }
    },
    onSuccess: (data, credit) => {
      sessionStorage.removeItem(`cription.resetClaim:${account.id}:${credit.id}`);
      claim.current = null;
      updateQuota(data.account);
      client.setQueryData(["reset-credits", account.id], data.account);
      void client.invalidateQueries({ queryKey: queryKeys.credentials });
      void client.invalidateQueries({ queryKey: ["routing-explain"] });
      setSelected(null);
      toast.show(
        data.warning || outcomes[data.outcome] || "Reset status refreshed.",
        data.warning ? "error" : "info",
      );
      if (data.outcome === "reset" || data.outcome === "already_redeemed") {
        // The spent reset is gone; close once nothing else is left to choose.
        const left = availableResets(data.account.reset_credits?.credits ?? [], Date.now());
        if (left.length === 0) onClose();
      }
    },
  });
  const data = detail.data ?? quota;
  const summary = data?.reset_credits;
  const credits = availableResets(summary?.credits ?? [], now);
  const count = credits.reduce((sum, credit) => sum + credit.remaining, 0);
  const expired = selected?.expires_at ? (parseDate(selected.expires_at)?.getTime() ?? 0) <= now : false;
  const error = detail.error?.message ?? summary?.error?.message ?? data?.error?.message;
  const loading = detail.isFetching && !summary;

  const observed = parseDate(data?.observed_at ?? null);
  const kind = account.provider === "codex" ? "Codex" : "Claude";
  const label = (n: number) => (n === 1 ? "1 reset" : `${n} resets`);

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !consume.isPending) onClose();
      }}
      title={selected ? "Use this reset?" : "Saved resets"}
      description={
        selected
          ? "One saved reset will be spent."
          : "Spend one to refresh your limits right away instead of waiting for the window to end."
      }
      width={440}
    >
      <div className="mb-4 flex items-center gap-2.5">
        <AccountIcon account={account} size={24} />
        <span className="min-w-0 truncate text-sm font-medium">{name}</span>
        <span className="shrink-0 text-xs text-muted">
          {kind}
          {data?.plan ? ` · ${data.plan}` : ""}
        </span>
        {!selected && !error && summary && (
          <span className="ml-auto shrink-0 text-xs text-muted tabular-nums">{count} available</span>
        )}
      </div>

      {selected ? (
        <div key="confirm" className="animate-rise-in">
          <p className="text-[13px] leading-relaxed text-muted">
            This refreshes your eligible 5-hour and weekly limits now. Your provider decides which can be reset, and
            allowance you haven't used in those windows doesn't carry over.
          </p>
          <div className="mt-4 flex items-center justify-between gap-3 rounded-lg bg-surface-2 px-4 py-3">
            <span className="text-sm font-medium">{label(1)}</span>
            <ExpiryLine credit={selected} now={now} />
          </div>
          <p className="mt-3 text-xs text-warn">This can't be undone.</p>
          {expired && (
            <div className="mt-3">
              <ErrorText>This reset has expired. Go back to refresh the list.</ErrorText>
            </div>
          )}
          {consume.isError && (
            <div className="mt-3">
              <ErrorText>{consume.error.message}</ErrorText>
            </div>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <Button
              variant="ghost"
              disabled={consume.isPending}
              onClick={() => {
                setSelected(null);
                consume.reset();
              }}
            >
              Back
            </Button>
            <Button
              disabled={consume.isPending || expired || account.disabled}
              onClick={() => {
                if (!consume.isPending) consume.mutate(selected);
              }}
            >
              {consume.isPending ? (
                <>
                  <Spinner className="border-on-accent/30 border-t-on-accent" /> Using reset…
                </>
              ) : consume.isError ? (
                "Retry reset"
              ) : (
                "Use reset"
              )}
            </Button>
          </div>
        </div>
      ) : (
        <div key="list" className="animate-rise-in">
          {account.disabled && (
            <p className="mb-3 rounded-lg bg-warn/10 px-3 py-2.5 text-[13px] text-warn">
              This account is switched off. Switch it on to use a reset.
            </p>
          )}
          {loading ? (
            <div className="space-y-px overflow-hidden rounded-lg" aria-label="Checking saved resets">
              <Skeleton className="h-[62px] rounded-none" />
              <Skeleton className="h-[62px] rounded-none" />
            </div>
          ) : error ? (
            <ErrorText>{error}</ErrorText>
          ) : !summary ? (
            <p className="rounded-lg bg-surface-2 p-4 text-[13px] text-muted">
              The provider hasn't reported saved resets for this account.
            </p>
          ) : credits.length === 0 ? (
            <p className="rounded-lg bg-surface-2 p-4 text-[13px] text-muted">
              No saved resets available for this account.
            </p>
          ) : (
            <ul className="max-h-[45vh] overflow-y-auto rounded-lg bg-surface-2">
              {credits.map((credit, index) => (
                <li
                  key={credit.id}
                  style={{ animationDelay: `${index * 45}ms` }}
                  className="group flex animate-row-in items-center gap-3 py-3 pr-2.5 pl-4 not-first:shadow-[inset_0_1px_0_var(--color-surface-3)]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="mb-0.5 text-sm font-medium">{label(credit.remaining)}</p>
                    <ExpiryLine credit={credit} now={now} />
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-ink hover:bg-surface-3"
                    disabled={account.disabled}
                    aria-label={`Use reset ${index + 1}`}
                    onClick={() => {
                      claim.current = null;
                      consume.reset();
                      setSelected(credit);
                    }}
                  >
                    Use
                    <span className="-ml-1 transition-transform duration-200 group-hover:translate-x-0.5">
                      <Chevron />
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex items-center justify-between gap-3">
            <span className="text-[11px] text-dim">
              {observed ? `Checked ${formatSince(observed, new Date(now))}` : ""}
            </span>
            <Button size="sm" variant="ghost" className="-mr-2" disabled={detail.isFetching} onClick={() => void detail.refetch()}>
              {detail.isFetching ? <Spinner className="size-3" /> : <ResetIcon className="size-3.5" />} Refresh
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
