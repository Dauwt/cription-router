import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { AccountActivity } from "./AccountActivity";
import { AccountsPanel } from "../pages/OverviewPage";
import type { Credential } from "../lib/api";

afterEach(cleanup);

describe("account activity", () => {
  it("only shows activity while requests are in progress", () => {
    const { rerender, container } = render(<AccountActivity />);
    expect(container).toBeEmptyDOMElement();
    rerender(<AccountActivity count={1} />);
    expect(screen.getByLabelText("In use: 1 request in progress")).toHaveTextContent("In use");
    rerender(<AccountActivity count={3} />);
    expect(screen.getByLabelText("In use: 3 requests in progress")).toHaveTextContent("In use · 3");
    rerender(<AccountActivity count={0} />);
    expect(screen.getByLabelText(/In use: Recently handled/)).toHaveTextContent("In use");
    expect(container).not.toHaveTextContent("0 requests");
    rerender(<AccountActivity />);
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps readiness visible and attributes activity to the matching account", () => {
    const accounts: Credential[] = [
      { id: "a", name: "a.json", provider: "codex", disabled: false, unavailable: false },
      { id: "b", name: "b.json", provider: "codex", disabled: true, unavailable: false },
    ];
    render(<MemoryRouter><AccountsPanel accounts={accounts} quotas={new Map()} shares={new Map()} activity={{ b: 2 }} /></MemoryRouter>);
    const links = screen.getAllByRole("link");
    expect(links[0]).not.toHaveTextContent("In use");
    expect(links[0]).toHaveTextContent("Ready");
    // Switching an account off stops new requests, but existing streams can finish.
    expect(links[1]).toHaveTextContent("In use · 2");
    expect(links[1]).toHaveTextContent("Off");
  });
});
