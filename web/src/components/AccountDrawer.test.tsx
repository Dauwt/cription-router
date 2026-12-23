import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Credential } from "../lib/api";
import { ModelsList } from "./AccountDrawer";

afterEach(() => {
  cleanup();
  localStorage.clear();
});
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

it("groups models, searches by name or ID, and remembers the selected order across providers", () => {
  const claude: Credential = { id: "a", name: "a.json", provider: "claude", disabled: false, unavailable: false };
  const codex: Credential = { ...claude, id: "b", name: "b.json", provider: "codex" };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["credential-models", claude.id], { models: [
    { id: "claude-opus-5-6" },
    { id: "claude-sonnet-5-6" },
    { id: "claude-opus-5-10-20260101" },
  ] });
  client.setQueryData(["credential-models", codex.id], { models: [
    { id: "gpt-5.6-sol" },
    { id: "gpt-5.5" },
    { id: "gpt-5.6-luna" },
    { id: "codex-auto-review", display_name: "Auto Review" },
  ] });
  const openModels = (account: Credential) => {
    const view = render(<QueryClientProvider client={client}><ModelsList account={account} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: /Available models/ }));
    return view;
  };
  const rows = () => screen.getAllByRole("listitem").map((row) => row.textContent);
  const view = openModels(claude);
  expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Opus", "Sonnet"]);
  expect(rows()).toEqual(["Claude Opus 5.10", "Claude Opus 5.6", "Claude Sonnet 5.6"]);

  const search = screen.getByRole("searchbox", { name: "Search models" });
  fireEvent.change(search, { target: { value: "OPUS 5.6" } });
  expect(rows()).toEqual(["Claude Opus 5.6"]);
  fireEvent.change(search, { target: { value: "20260101" } });
  expect(rows()).toEqual(["Claude Opus 5.10"]);
  fireEvent.change(search, { target: { value: "no match" } });
  expect(screen.getByRole("status")).toHaveTextContent("No models match your search.");

  fireEvent.change(screen.getByRole("combobox", { name: "Organize models" }), { target: { value: "version" } });
  view.unmount();
  const nextView = openModels(codex);
  const order = screen.getByRole("combobox", { name: "Organize models" });
  expect(order).toHaveValue("version");
  expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Version 5.6", "Version 5.5", "Unversioned"]);
  expect(rows()).toEqual(["GPT-5.6 Luna", "GPT-5.6 Sol", "GPT-5.5", "Auto Review"]);

  fireEvent.change(order, { target: { value: "alphabetical" } });
  expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  expect(rows()).toEqual(["Auto Review", "GPT-5.5", "GPT-5.6 Luna", "GPT-5.6 Sol"]);
  nextView.unmount();
  client.clear();
});
