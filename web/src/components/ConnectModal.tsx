import { useState, type FormEvent } from "react";
import { useConnect } from "../lib/connect";
import { featuredProviders, moreProviders, type Provider } from "../lib/providers";
import { ProviderIcon } from "./ProviderIcon";
import { Button, cx, ErrorText, Input, Modal, Spinner } from "./ui";

export function ConnectModal() {
  const { state, close } = useConnect();
  const reconnecting = Boolean(state.target);
  const title = state.phase === "choose" ? "Connect an account" : reconnecting ? `Reconnect ${state.provider?.name}` : `Connect ${state.provider?.name}`;
  const description =
    state.phase === "choose"
      ? "Choose a provider. Sign-in opens in a new tab."
      : reconnecting
        ? "Sign in with the same account. Its nickname and routing settings stay as they are."
        : undefined;

  return (
    <Modal open={state.open} onOpenChange={(open) => !open && close()} title={title} description={description} width={460}>
      {state.phase === "choose" ? <ProviderPicker /> : <SignInProgress />}
    </Modal>
  );
}

function ProviderPicker() {
  const { connect } = useConnect();
  const [showMore, setShowMore] = useState(false);
  return (
    <div className="space-y-3">
      <ProviderGrid providers={featuredProviders} onPick={connect} />
      {showMore ? (
        <div className="animate-fade-in">
          <ProviderGrid providers={moreProviders} onPick={connect} />
        </div>
      ) : (
        <button type="button" onClick={() => setShowMore(true)} className="text-xs text-muted transition-colors hover:text-ink">
          Show {moreProviders.length} more providers ({moreProviders.map((p) => p.name).slice(0, 3).join(", ")}, …)
        </button>
      )}
    </div>
  );
}

export function ProviderGrid({ providers, onPick }: { providers: Provider[]; onPick: (id: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {providers.map((provider) => (
        <button
          key={provider.id}
          type="button"
          onClick={() => onPick(provider.id)}
          className="flex items-center gap-3 rounded-lg bg-surface-2 p-3 text-left transition-colors duration-150 hover:bg-surface-3"
        >
          <ProviderIcon provider={provider.id} size={28} />
          <span>
            <span className="block font-serif text-[15px]">{provider.name}</span>
            <span className="block text-[11px] text-muted">{provider.hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function SignInProgress() {
  const { state, setNickname, close, backToChoose, connect, reconnect } = useConnect();
  const session = state.session;
  const device = session?.flow === "device";

  if (state.phase === "error") {
    return (
      <div className="space-y-4">
        <ErrorText>{state.error}</ErrorText>
        <div className="flex gap-2">
          <Button onClick={() => (state.target ? reconnect(state.target) : connect(state.provider?.id))}>Try again</Button>
          {!state.target && (
            <Button variant="secondary" onClick={backToChoose}>
              Choose another provider
            </Button>
          )}
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {!state.target && (
        <label className="block">
          <span className="mb-1.5 block text-[11px] font-medium tracking-[0.08em] text-muted uppercase">Nickname</span>
          <Input
            value={state.nickname}
            onChange={(e) => setNickname(e.target.value)}
            maxLength={40}
            className="font-serif text-[15px]"
            aria-describedby="nickname-hint"
          />
          <span id="nickname-hint" className="mt-1 block text-[11px] text-dim">
            Shown instead of the account's email. You can change it now or later.
          </span>
        </label>
      )}

      {device && session?.user_code && (
        <div className="rounded-lg bg-surface-2 p-4 text-center">
          <div className="text-[11px] tracking-[0.08em] text-muted uppercase">Enter this code on the sign-in page</div>
          <div className="mt-2 font-mono text-2xl tracking-[0.2em] select-all">{session.user_code}</div>
        </div>
      )}

      <div className="flex items-start gap-3 rounded-lg bg-surface-2 p-3.5 text-sm text-muted">
        <Spinner className="mt-0.5" />
        <div className="space-y-1">
          <p>
            {state.phase === "starting"
              ? "Preparing sign-in…"
              : state.phase === "finishing"
                ? "Signed in. Saving the account…"
                : state.popupBlocked
                  ? "Your browser blocked the sign-in tab."
                  : "Waiting for you to finish signing in…"}
          </p>
          {session && state.phase === "waiting" && (
            <a href={session.url} target="_blank" rel="noopener noreferrer" className="text-ink underline decoration-dim underline-offset-2 hover:decoration-ink">
              {state.popupBlocked ? "Open the sign-in page" : "Reopen the sign-in page"}
            </a>
          )}
        </div>
      </div>

      {!device && state.phase === "waiting" && <CallbackPaste />}
    </div>
  );
}

/** For routers on another machine: the provider redirects to localhost there, so the user pastes that URL here. */
function CallbackPaste() {
  const { submitCallback } = useConnect();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setStatus("sending");
    try {
      await submitCallback(url);
      setStatus("sent");
    } catch (e) {
      setError((e as Error).message);
      setStatus("error");
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs text-muted transition-colors hover:text-ink">
        Signing in on another device? Paste the callback URL
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="animate-fade-in space-y-2">
      <p className="text-xs text-muted">
        After signing in, the browser lands on a <code>localhost</code> page that may fail to load. Copy that page's full address and
        paste it here.
      </p>
      <div className="flex gap-2">
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://localhost:…/callback?code=…" className="font-mono text-xs" autoFocus />
        <Button type="submit" variant="secondary" disabled={!url.trim() || status === "sending"}>
          Send
        </Button>
      </div>
      {status === "sent" && <p className={cx("text-xs text-ok")}>Received. Finishing sign-in…</p>}
      {status === "error" && <ErrorText>{error}</ErrorText>}
    </form>
  );
}
