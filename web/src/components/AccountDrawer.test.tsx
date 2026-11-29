import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Credential } from "../lib/api";
import { ModelsList } from "./AccountDrawer";

afterEach(cleanup);
it("shows readable names with the full dated ID in the native hover tooltip", () => {
  const account: Credential = { id: "a", name: "a.json", provider: "claude", disabled: false, unavailable: false };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["credential-models", "a"], { models: [
    { id: "claude-opus-4-5-20251101", display_name: "Claude Opus 4.5" },
    { id: "gpt-5.1-codex-max" },
  ] });
  render(<QueryClientProvider client={client}><ModelsList account={account} /></QueryClientProvider>);
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Available models/ }));
  expect(screen.getByText("Claude Opus 4.5")).toHaveAttribute("title", "claude-opus-4-5-20251101");
  expect(screen.getByText("GPT-5.1 Codex Max")).toHaveAttribute("title", "gpt-5.1-codex-max");
  expect(screen.queryByText("claude-opus-4-5-20251101")).not.toBeInTheDocument();
  client.clear();
});
