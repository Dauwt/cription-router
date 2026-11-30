import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { AccountQuota, QuotaWindow } from "../lib/api";
import { QuotaMiniBars, QuotaWindowRow } from "./QuotaWindows";

const window = (id: string, used_percent: number | null): QuotaWindow => ({
  id, label: id, kind: "other", used_percent, resets_at: null, window_seconds: 0,
});
const quota = (windows: QuotaWindow[]): AccountQuota => ({
  auth_id: "a", name: "a.json", provider: "claude", supported: true, observed_at: null, windows,
});
afterEach(cleanup);

describe("quota percentages", () => {
  it("shows all windows, including model-specific and otherwise unrecognised limits", () => {
    render(<QuotaMiniBars quota={quota([
      window("five-hour", 32.5), window("weekly", 18), window("weekly-opus", 93.25), window("custom", null),
    ])} />);
    expect(screen.getByText("67.5% left")).toBeInTheDocument();
    expect(screen.getByText("82% left")).toBeInTheDocument();
    expect(screen.getByText("6.75% left")).toHaveClass("text-warn");
    expect(screen.getByText("Not reported")).toBeInTheDocument();
    expect(screen.getAllByRole("meter")).toHaveLength(4);
    expect(screen.getByRole("meter", { name: "five-hour quota" })).toHaveAttribute("aria-valuenow", "67.5");
  });
  it("shows zero in both bars and details when weekly quota is exhausted", () => {
    const five = window("five-hour", 0);
    const account = quota([five, window("weekly", 100)]);
    const { unmount } = render(<QuotaMiniBars quota={account} />);
    expect(screen.getAllByText("0% left")).toHaveLength(2);
    expect(screen.getByRole("meter", { name: "five-hour quota" })).toHaveAttribute("aria-valuenow", "0");
    unmount();
    render(<QuotaWindowRow window={five} quota={account} now={0} />);
    expect(screen.getByText("0% left")).toBeInTheDocument();
    expect(screen.getByRole("meter", { name: "five-hour quota" })).toHaveAttribute("aria-valuenow", "0");
  });
  it("shows accounts with only extra windows", () => {
    render(<QuotaMiniBars quota={quota([window("daily", 10.1)])} />);
    expect(screen.getByText("89.9% left")).toBeInTheDocument();
  });
  it("uses the same precision in account details", () => {
    render(<QuotaWindowRow window={window("weekly", 99.9)} now={0} />);
    expect(screen.getByText("0.1% left")).toBeInTheDocument();
  });
  it("distinguishes loading and unavailable quota from zero quota", () => {
    const { rerender } = render(<QuotaMiniBars quota={undefined} />);
    expect(screen.getByText("Checking quota…")).toBeInTheDocument();
    rerender(<QuotaMiniBars quota={quota([])} />);
    expect(screen.getByText("No quota reported")).toBeInTheDocument();
    rerender(<QuotaMiniBars quota={quota([window("five-hour", 100), window("weekly", 0)])} />);
    expect(screen.getByText("0% left")).toBeInTheDocument();
    expect(screen.getByText("100% left")).toBeInTheDocument();
  });
});
