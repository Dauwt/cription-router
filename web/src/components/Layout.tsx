import { NavLink, Outlet } from "react-router";
import { useSession } from "../lib/session";
import { Button, cx } from "./ui";

// Navigation follows the main workflow: connect accounts → check quota → choose routing.
const nav = [
  { to: "/accounts", label: "Accounts" },
  { to: "/quota", label: "Quota" },
  { to: "/routing", label: "Routing" },
  { to: "/settings", label: "Settings" },
];

export function Layout() {
  const { signOut } = useSession();
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="border-b border-zinc-200 bg-white md:w-56 md:border-r md:border-b-0 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between gap-2 p-4 md:block">
          <div className="flex items-center gap-2 font-semibold">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-6" />
            Cription Router
          </div>
          <nav className="flex gap-1 md:mt-6 md:flex-col" aria-label="Main">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cx(
                    "rounded-lg px-3 py-2 text-sm font-medium",
                    isActive
                      ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300"
                      : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800",
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="hidden p-4 md:block">
          <Button variant="ghost" className="w-full justify-start" onClick={signOut}>
            Sign out
          </Button>
        </div>
      </aside>
      <main className="flex-1 p-6 md:p-10">
        <div className="mx-auto max-w-5xl">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
