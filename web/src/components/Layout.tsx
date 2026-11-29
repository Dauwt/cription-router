import { NavLink, Outlet, useLocation, useMatches } from "react-router";
import { formatDuration } from "../lib/format";
import { needsAttention, useCredentials, useServerInfo } from "../lib/queries";
import { useSession } from "../lib/session";
import { ConnectProvider } from "../lib/connect";
import { ConnectModal } from "./ConnectModal";
import { Logo } from "./Logo";
import { cx } from "./ui";

// Navigation follows the main workflow: overview → accounts → routing → quota → activity.
const nav = [
  { to: "/overview", label: "Overview" },
  { to: "/accounts", label: "Accounts", badge: "attention" as const },
  { to: "/routing", label: "Routing" },
  { to: "/quota", label: "Quota" },
  { to: "/activity", label: "Activity" },
  { to: "/settings", label: "Settings" },
];

/** Routes can set `handle: { wide: true }` to use the full width (e.g. the quota calendar). */
function useWideLayout(): boolean {
  return useMatches().some((match) => (match.handle as { wide?: boolean } | undefined)?.wide === true);
}

export function Layout() {
  const location = useLocation();
  const wide = useWideLayout();
  return (
    <ConnectProvider>
      <div className="grid min-h-screen grid-cols-[220px_1fr]">
        <Sidebar />
        <main className="min-w-0 px-12 py-10">
          {/* Keyed on the path so each page fades in briefly on navigation. */}
          <div key={location.pathname} className={cx("mx-auto animate-fade-in", wide ? "max-w-[1600px]" : "max-w-[1080px]")}>
            <Outlet />
          </div>
        </main>
      </div>
      <ConnectModal />
    </ConnectProvider>
  );
}

function Sidebar() {
  const { signOut } = useSession();
  const credentials = useCredentials();
  const attention = credentials.data?.files.filter(needsAttention).length ?? 0;

  return (
    <aside className="sticky top-0 flex h-screen flex-col px-3 py-5">
      <div className="mb-7 flex items-center gap-2.5 px-2.5 font-serif text-[17px]">
        <Logo size={24} />
        Cription
      </div>
      <nav aria-label="Main" className="flex flex-col gap-0.5">
        {nav.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              cx(
                "flex items-center justify-between rounded-lg px-3 py-2 font-serif text-[16px] transition-colors duration-150",
                isActive ? "bg-surface-1 text-ink" : "text-muted hover:bg-surface-1/60 hover:text-ink",
              )
            }
          >
            {item.label}
            {item.badge === "attention" && attention > 0 && (
              <span
                className="min-w-[18px] animate-fade-in rounded-full bg-accent px-1.5 text-center font-sans text-[10px] leading-[16px] font-semibold text-on-accent"
                aria-label={`${attention} need attention`}
              >
                {attention}
              </span>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto space-y-3 px-3">
        <ServerFooter />
        <button type="button" onClick={signOut} className="text-xs text-dim transition-colors hover:text-ink">
          Sign out
        </button>
      </div>
    </aside>
  );
}

function ServerFooter() {
  const info = useServerInfo();
  if (!info.data) return null;
  const { version, port, started_at } = info.data;
  const started = new Date(started_at);
  return (
    <div className="text-[11px] leading-relaxed text-dim">
      <div>
        Router {version === "dev" ? "dev build" : version} · :{port}
      </div>
      <div title={`Started ${started.toLocaleString()}`}>Up {formatDuration(Date.now() - started.getTime())}</div>
    </div>
  );
}
