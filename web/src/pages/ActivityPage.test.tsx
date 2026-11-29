import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UsageCounts, UsageHistory } from "../lib/api";
import { ActivityPage } from "./ActivityPage";

const state = vi.hoisted(() => ({ history: undefined as UsageHistory | undefined }));
vi.mock("../lib/queries", () => ({
  useCredentials: () => ({ data: { files: [] } }),
  useUsageHistory: () => ({ data: state.history, isError: false }),
}));
// Inspect chart input without depending on browser-only SVG layout APIs.
vi.mock("../components/StackedBarChart", () => ({
  StackedBarChart: ({ values }: { values: number[][] }) => <div data-testid="chart">{JSON.stringify(values)}</div>,
}));
afterEach(cleanup);

const counts: UsageCounts = { r: 1, f: 0, i: 101003, o: 100, c: 100000, w: 1000, t: 101103, u: 0, p: 0 };
function history(total = counts): UsageHistory {
  return { range: "24h", start: 1795906800, buckets: [1795906800], bucket_seconds: 3600,
    persisted: true, accounting_since: 1795906800,
    accounts: [{ auth_id: "a", buckets: [total], total }] };
}

describe("Activity accounting", () => {
  it("shows full cached usage in the headline, table and token chart", () => {
    state.history = history();
    render(<ActivityPage />);
    expect(screen.getByText(/1 requests · 101K tokens/)).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(within(table).getByRole("columnheader", { name: "Cache write" })).toBeInTheDocument();
    expect(within(table).getAllByText("101K")).toHaveLength(2); // Total and input, rounded independently.
    fireEvent.click(screen.getByRole("radio", { name: /^Tokens$/ }));
    expect(screen.getByTestId("chart")).toHaveTextContent("[[101103]]");
    expect(screen.getByText(/including retries and failures/)).toBeInTheDocument();
  });
  it("labels legacy totals as incomplete and explains calendar boundaries", () => {
    state.history = history({ ...counts, p: 1 });
    render(<ActivityPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Older totals are minimum known usage");
    expect(screen.getByText(/7 calendar days, including the current day/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "24 h" }));
    expect(screen.getByText(/24 hourly buckets, including the current hour/)).toBeInTheDocument();
  });
});
