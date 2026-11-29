import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, endpoints, managementKey, UNAUTHORIZED_EVENT, type SetupStatus } from "./api";
import { LoginPage } from "../pages/LoginPage";
import { SetupPage } from "../pages/SetupPage";
import { AuthFrame } from "../components/AuthFrame";

type Session = { signOut: () => void };
const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession must be used inside <SessionGate>");
  return session;
}

/**
 * Decides what to show before the app: first-run setup, sign-in, or the app itself.
 * The setup endpoint is always reachable, so this works before a password exists.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [hasKey, setHasKey] = useState(() => managementKey.get() !== null);

  const setup = useQuery({
    queryKey: ["setup"],
    queryFn: () => api<SetupStatus>(endpoints.setup, { anonymous: true }),
    staleTime: Infinity,
  });

  useEffect(() => {
    const onUnauthorized = () => setHasKey(false);
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, []);

  const signIn = useCallback((key: string) => {
    managementKey.set(key);
    setHasKey(true);
  }, []);

  const signOut = useCallback(() => {
    managementKey.clear();
    queryClient.clear();
    setHasKey(false);
  }, [queryClient]);

  if (setup.isPending) return <AuthFrame title="Connecting to the router…" />;
  if (setup.isError) {
    return (
      <AuthFrame title="Can't reach the router">
        <p className="text-sm text-muted">{setup.error.message}</p>
      </AuthFrame>
    );
  }

  if (setup.data.setup_required) {
    if (!setup.data.local_client) {
      return (
        <AuthFrame title="Finish setup on the router's machine">
          <p className="text-sm text-muted">
            No management password is set yet. For safety, the first password can only be created from the
            computer running Cription Router. Open <code>http://localhost:&lt;port&gt;/ui/</code> there.
          </p>
        </AuthFrame>
      );
    }
    return (
      <SetupPage
        onDone={(password) => {
          signIn(password);
          void queryClient.invalidateQueries({ queryKey: ["setup"] });
        }}
      />
    );
  }

  if (!hasKey) return <LoginPage onSignIn={signIn} />;

  return <SessionContext.Provider value={{ signOut }}>{children}</SessionContext.Provider>;
}
