import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { AccountQuota, Credential } from "../lib/api";
import { AccountsPanel } from "../pages/OverviewPage";
import { AccountStatus } from "./AccountStatus";
import { QuotaMiniBars } from "./QuotaWindows";

const accounts: Credential[] = ["a", "b", "c"].map((id) => ({
  id, name: `${id}.json`, provider: "codex", nickname: id,
  disabled: false, unavailable: false, id_token: { plan_type: "pro" },
}));
function quota(id: string, values: Array<number | null>): AccountQuota {
  return {
    auth_id: id, name: `${id}.json`, provider: "codex", supported: true,
    observed_at: new Date().toISOString(), plan: "Pro",
    windows: values.map((used_percent, i) => ({
      id: i === 0 ? "five-hour" : i === 1 ? "weekly" : `extra-${i}`,
      label: i === 0 ? "5-hour" : i === 1 ? "Weekly" : `Extra window ${i}`,
      kind: "other", used_percent, resets_at: null, window_seconds: 0,
    })),
  };
}
afterEach(cleanup);

describe("account list layout", () => {
  it("reserves status and plan on every Overview row and shares columns with the headings", () => {
    const quotas = new Map([
      ["a", quota("a", [39, 72])], ["b", quota("b", [0, 100])], ["c", quota("c", [45, null])],
    ]);
    render(<MemoryRouter><AccountsPanel accounts={accounts} quotas={quotas} shares={new Map()} /></MemoryRouter>);
    expect(screen.getAllByText("Ready")).toHaveLength(2);
    expect(screen.getByText("Out of weekly quota")).toBeInTheDocument();
    expect(screen.getAllByText("· Pro")).toHaveLength(3);
    const rows = screen.getAllByRole("link");
    const header = screen.getByText("Quota left").parentElement!;
    rows.forEach((row) => {
      expect(row.style.height).toBe("72px");
      expect(row.style.gridTemplateColumns).toBe(header.style.gridTemplateColumns);
    });
  });
  it("grows every row together for extra limits, including accounts still loading quota", () => {
    render(<MemoryRouter><AccountsPanel accounts={accounts} quotas={new Map([["a", quota("a", [0, 20, 30, 40])]])} shares={new Map()} /></MemoryRouter>);
    const heights = screen.getAllByRole("link").map((row) => row.style.height);
    expect(new Set(heights).size).toBe(1);
    expect(Number.parseInt(heights[0]!)).toBeGreaterThan(72);
  });
  it("keeps quota geometry identical for integers, decimals, missing values and loading", () => {
    const { container } = render(<>
      <QuotaMiniBars quota={quota("a", [0, 39])} />
      <QuotaMiniBars quota={quota("b", [32.5, null])} />
      <QuotaMiniBars quota={undefined} />
      <QuotaMiniBars quota={quota("c", [])} />
    </>);
    const blocks = [...container.children] as HTMLElement[];
    expect(new Set(blocks.map((block) => block.style.width)).size).toBe(1);
    expect(blocks[0]!.style.gridTemplateColumns).toBe(blocks[1]!.style.gridTemplateColumns);
  });
  it("reports an unknown plan honestly and exposes diagnostics without adding a line", () => {
    const account = { ...accounts[0]!, id_token: undefined, status: "error", status_message: "Provider unavailable" };
    render(<AccountStatus account={account} />);
    expect(screen.getByText("· Plan not reported")).toBeInTheDocument();
    expect(screen.getByTitle(/Provider unavailable/)).toBeInTheDocument();
  });
});
