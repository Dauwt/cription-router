import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DistributionControls } from "./RoutingDistribution";
import { draftFromServer } from "../lib/routing";

afterEach(cleanup);

it("selects quota distribution as a draft and exposes accessible window controls", () => {
  const draft = draftFromServer({ strategy: "round-robin", session_affinity: true }, []);
  const onChange = vi.fn();
  const { rerender } = render(<DistributionControls draft={draft} onChange={onChange} />);
  expect(screen.queryByRole("button", { name: /^Quota window:/ })).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "Follow remaining quota" }));
  const next = onChange.mock.calls[0]![0];
  expect(next.quotaWeightWindow).toBe("weekly");
  expect(next.sessionAffinity).toBe(true);
  expect(draft.quotaWeightWindow).toBe("");
  rerender(<DistributionControls draft={next} onChange={onChange} loading />);
  expect(screen.getByRole("radio", { name: "Follow remaining quota" })).toBeChecked();
  expect(screen.getByRole("status")).toHaveTextContent("Checking current quota inputs");
  fireEvent.click(screen.getByRole("button", { name: "Quota window: Weekly quota" }));
  expect(screen.getByRole("listbox", { name: "Quota window" })).toBeVisible();
  fireEvent.click(screen.getByRole("option", { name: "Both windows" }));
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(screen.getByRole("button", { name: "Quota window: Weekly quota" })).toHaveFocus();
  expect(onChange.mock.lastCall![0].quotaWeightWindow).toBe("both");
  rerender(<DistributionControls draft={next} onChange={onChange} error="Unavailable" />);
  expect(screen.getByText("Couldn't read quota inputs: Unavailable")).toBeInTheDocument();
});
