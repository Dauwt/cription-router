import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { Layout } from "./components/Layout";
import { AccountsPage } from "./pages/AccountsPage";
import { PlaceholderPage } from "./pages/Placeholder";
import { OverviewPage } from "./pages/OverviewPage";
import { RoutingPage } from "./pages/RoutingPage";
import { QuotaPage } from "./pages/QuotaPage";
import { ActivityPage } from "./pages/ActivityPage";

const router = createBrowserRouter(
  [
    {
      path: "/",
      element: <Layout />,
      children: [
        { index: true, element: <Navigate to="/overview" replace /> },
        { path: "overview", element: <OverviewPage />, handle: { wide: true } },
        { path: "accounts", element: <AccountsPage /> },
        { path: "routing", element: <RoutingPage /> },
        { path: "quota", element: <QuotaPage />, handle: { wide: true } },
        { path: "activity", element: <ActivityPage />, handle: { wide: true } },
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
