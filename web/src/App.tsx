import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { Layout } from "./components/Layout";
import { AccountsPage } from "./pages/AccountsPage";
import { OverviewPage } from "./pages/OverviewPage";
import { RoutingPage } from "./pages/RoutingPage";
import { QuotaPage } from "./pages/QuotaPage";
import { ActivityPage } from "./pages/ActivityPage";
import { SettingsPage } from "./pages/SettingsPage";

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
        { path: "settings", element: <SettingsPage /> },
        { path: "*", element: <Navigate to="/overview" replace /> },
      ],
    },
  ],
  { basename: import.meta.env.BASE_URL.replace(/\/$/, "") },
);

export function App() {
  return <RouterProvider router={router} />;
}
