import { useCredentials } from "../lib/queries";
import { Welcome } from "../components/Welcome";
import { PlaceholderPage } from "./Placeholder";

/** Interim Overview: shows the first-run welcome until an account exists. Built out in step 6. */
export function OverviewPage() {
  const credentials = useCredentials();
  if (credentials.data && credentials.data.files.length === 0) return <Welcome />;
  return (
    <PlaceholderPage
      title="Overview"
      description="Is everything OK, and what happens next?"
      planned={[
        "Health headline across all accounts",
        "Top accounts with quota left and share of traffic",
        "Needs attention, with a direct action for each",
        "Upcoming resets, tiled per account",
        "Traffic by account",
      ]}
    />
  );
}
