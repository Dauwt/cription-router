import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { Layout } from "./components/Layout";
import { AccountsPage } from "./pages/AccountsPage";
import { PlaceholderPage } from "./pages/Placeholder";

const router = createBrowserRouter(
  [
    {
      path: "/",
      element: <Layout />,
      children: [
        { index: true, element: <Navigate to="/accounts" replace /> },
        { path: "accounts", element: <AccountsPage /> },
        {
          path: "quota",
          element: (
            <PlaceholderPage
              title="Quota"
              description="How much each account has left and when it resets."
              planned={[
                "Per-account quota windows and reset times",
                "A clear marker when a provider hasn't reported quota",
              ]}
            />
          ),
        },
        {
          path: "routing",
          element: (
            <PlaceholderPage
              title="Routing"
              description="Choose how your subscriptions share traffic."
              planned={[
                "Account priority and fallback order",
                "Load balancing strategy and per-account weights",
                "Quota reset rules",
                "A preview of which account the next request would use, and why",
              ]}
            />
          ),
        },
        {
          path: "settings",
          element: (
            <PlaceholderPage
              title="Settings"
              description="Running the router."
              planned={["Client API keys for the router", "Logging and request retry", "Management password"]}
            />
          ),
        },
        { path: "*", element: <Navigate to="/accounts" replace /> },
      ],
    },
  ],
  { basename: import.meta.env.BASE_URL.replace(/\/$/, "") },
);

export function App() {
  return <RouterProvider router={router} />;
}
