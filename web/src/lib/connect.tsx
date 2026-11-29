import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, endpoints, type Credential, type CredentialList, type OAuthStart, type OAuthStatus } from "./api";
import { accountName, findConnectedAccount, nextAutoName } from "./accounts";
import { getProvider, type Provider } from "./providers";
import { queryKeys } from "./queries";
import { useToast } from "../components/ui";

export type ConnectPhase = "choose" | "starting" | "waiting" | "finishing" | "error";

export type ConnectState = {
  open: boolean;
  phase: ConnectPhase;
  provider?: Provider;
  /** Set when reconnecting an existing account: the new sign-in replaces its tokens. */
  target?: Credential;
  session?: OAuthStart;
  /** The sign-in tab couldn't be opened automatically (pop-up blocked). */
  popupBlocked: boolean;
  nickname: string;
  error?: string;
};

type ConnectApi = {
  state: ConnectState;
  /** Open the picker, or start straight away when a provider is given (call from a click). */
  connect: (providerId?: string) => void;
  /** Sign in again into an existing account (call from a click). */
  reconnect: (account: Credential) => void;
  setNickname: (value: string) => void;
  /** Remote setups: hand the redirect URL from the other device to the router. */
  submitCallback: (redirectUrl: string) => Promise<void>;
  close: () => void;
  backToChoose: () => void;
};

const ConnectContext = createContext<ConnectApi | null>(null);

export function useConnect(): ConnectApi {
  const api = useContext(ConnectContext);
  if (!api) throw new Error("useConnect must be used inside <ConnectProvider>");
  return api;
}

const closed: ConnectState = { open: false, phase: "choose", popupBlocked: false, nickname: "" };

/** Open a blank tab synchronously inside the click, then point it at the sign-in URL once known. */
function openPendingTab(): Window | null {
  const tab = window.open("", "_blank");
  if (!tab) return null;
  try {
    tab.opener = null;
    tab.document.title = "Signing in…";
    tab.document.body.style.cssText = "background:#161814;color:#a3a69a;font:15px system-ui;padding:3rem";
    tab.document.body.textContent = "Opening the sign-in page…";
  } catch {
    // Cross-origin or locked-down browsers: the tab still navigates below.
  }
  return tab;
}

export function ConnectProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [state, setState] = useState<ConnectState>(closed);
  const before = useRef<Set<string>>(new Set());
  const tab = useRef<Window | null>(null);
  const nicknameRef = useRef("");
  nicknameRef.current = state.nickname;

  const currentAccounts = useCallback(
    () => queryClient.getQueryData<CredentialList>(queryKeys.credentials)?.files ?? [],
    [queryClient],
  );

  const start = useCallback(
    (provider: Provider, target?: Credential) => {
      tab.current = openPendingTab();
      const accounts = currentAccounts();
      before.current = new Set(accounts.map((a) => a.id));
      setState({
        open: true,
        phase: "starting",
        provider,
        target,
        popupBlocked: false,
        nickname: target ? "" : nextAutoName(provider.id, accounts),
      });

      const body: Record<string, unknown> = { provider: provider.id, is_webui: true };
      if (target) {
        body.name = target.name;
        if (target.auth_index) body.auth_index = target.auth_index;
      }
      api<OAuthStart>(endpoints.oauthStart, { method: "POST", body })
        .then((session) => {
          const opened = tab.current && !tab.current.closed;
          if (opened) tab.current!.location.href = session.url;
          setState((s) => ({ ...s, phase: "waiting", session, popupBlocked: !opened }));
        })
        .catch((error: Error) => {
          tab.current?.close();
          setState((s) => ({ ...s, phase: "error", error: error.message }));
        });
    },
    [currentAccounts],
  );

  const connect = useCallback(
    (providerId?: string) => {
      if (providerId) start(getProvider(providerId));
      else setState({ ...closed, open: true });
    },
    [start],
  );

  const reconnect = useCallback((account: Credential) => start(getProvider(account.provider), account), [start]);

  const close = useCallback(() => {
    setState((s) => {
      if (s.session && (s.phase === "waiting" || s.phase === "starting")) {
        void api(`${endpoints.oauthSession}?state=${encodeURIComponent(s.session.state)}`, { method: "DELETE" }).catch(() => {});
      }
      return closed;
    });
  }, []);

  const backToChoose = useCallback(() => setState({ ...closed, open: true }), []);

  // Poll the login until the router reports success or failure.
  const pollState = state.phase === "waiting" ? state.session?.state : undefined;
  const status = useQuery({
    queryKey: ["oauth-status", pollState],
    queryFn: () => api<OAuthStatus>(`${endpoints.oauthStatus}?state=${encodeURIComponent(pollState!)}`),
    enabled: Boolean(pollState),
    refetchInterval: 2000,
    gcTime: 0,
  });

  useEffect(() => {
    const result = status.data;
    if (!result || state.phase !== "waiting") return;
    if (result.status === "error") {
      setState((s) => ({ ...s, phase: "error", error: result.error || "Sign-in failed." }));
      return;
    }
    if (result.status !== "ok") return;

    setState((s) => ({ ...s, phase: "finishing" }));
    const { target, provider } = state;
    void (async () => {
      try {
        const list = await queryClient.fetchQuery({
          queryKey: queryKeys.credentials,
          queryFn: () => api<CredentialList>(endpoints.credentials),
          staleTime: 0,
        });
        const account = target ?? findConnectedAccount(before.current, list.files, result.auth_id);
        const nickname = nicknameRef.current.trim();
        if (!target && account && nickname) {
          await api(endpoints.credentialFields, { method: "PATCH", body: { name: account.name, nickname } });
          await queryClient.invalidateQueries({ queryKey: queryKeys.credentials });
        }
        if (target) toast.show(`${accountName(target, list.files)} is signed in again.`);
        else if (account) toast.show(`${nickname || accountName(account, list.files)} is connected.`);
        else toast.show(`Signed in to ${provider?.name ?? "the provider"}.`);
        setState(closed);
      } catch (error) {
        setState((s) => ({ ...s, phase: "error", error: (error as Error).message }));
      }
    })();
    // Only react to new poll results.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.data]);

  const submitCallback = useCallback(
    async (redirectUrl: string) => {
      const session = state.session;
      if (!session) return;
      await api(endpoints.oauthCallback, {
        method: "POST",
        body: { provider: state.provider?.id, state: session.state, redirect_url: redirectUrl.trim() },
      });
    },
    [state.session, state.provider],
  );

  const setNickname = useCallback((value: string) => setState((s) => ({ ...s, nickname: value })), []);

  const value = useMemo<ConnectApi>(
    () => ({ state, connect, reconnect, setNickname, submitCallback, close, backToChoose }),
    [state, connect, reconnect, setNickname, submitCallback, close, backToChoose],
  );

  return <ConnectContext.Provider value={value}>{children}</ConnectContext.Provider>;
}
