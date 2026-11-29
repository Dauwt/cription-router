import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { Layout } from "./components/Layout";
import { AccountsPage } from "./pages/AccountsPage";
import { PlaceholderPage } from "./pages/Placeholder";
import { OverviewPage } from "./pages/OverviewPage";

const router = createBrowserRouter(
  [
    {
      path: "/",
      element: <Layout />,
      children: [
        { index: true, element: <Navigate to="/overview" replace /> },
        { path: "overview", element: <OverviewPage /> },
        { path: "accounts", element: <AccountsPage /> },
        {
          path: "routing",
          element: (
            <PlaceholderPage
              title="Routing"
              description="Choose how your subscriptions share traffic."
              planned={[
                "Presets: Primary + backup, Spread evenly, Custom split",
                "Priority tiers and per-account weights in one pooled table",
                "Keep conversations on one account",
                "Quota rules written as sentences",
              ]}
            />
          ),
        },
        {
          path: "quota",
          element: (
            <PlaceholderPage
              title="Quota"
              description="Every account's limits and when they reset."
              planned={["Reset calendar in 5-hour and weekly modes", "Both windows per account with exact reset times", "Refresh all"]}
            />
          ),
        },
        {
          path: "activity",
          element: (
            <PlaceholderPage
              title="Activity"
              description="Requests and tokens per account."
              planned={["Requests or tokens over 24 h, 7 d, 30 d and 90 d", "Per-account summary", "History that survives restarts"]}
            />
          ),
        },
        {
          path: "settings",
          element: (
            <PlaceholderPage
              title="Settings"
              description="Running the router."
              planned={["Client API keys for the router", "Management password and remote access", "Proxy, retries and logging"]}
              footer={
                <a href="/management.html" className="underline decoration-dim underline-offset-2 hover:text-muted">
                  Open the legacy panel
                </a>
              }
            />
          ),
        },
        { path: "*", element: <Navigate to="/overview" replace /> },
      ],
    },
  ],
  { basename: import.meta.env.BASE_URL.replace(/\/$/, "") },
);

export function App() {
  return <RouterProvider router={router} />;
}
