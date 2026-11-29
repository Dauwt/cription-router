import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { AccountTable } from "./RoutingPage";
import { diffRouting, ordered, type RoutingDraft, type Strategy } from "../lib/routing";

const draft = (strategy: Strategy = "fill-first"): RoutingDraft => ({
  strategy, sessionAffinity: true, rules: [],
  accounts: ["a", "b", "c"].map((id, index) => ({
    id, file: `${id}.json`, provider: "codex", label: id, rank: index + 1,
    weight: index + 1, enabled: true, priority: 3 - index,
  })),
});
const transfer = () => ({ effectAllowed: "", dropEffect: "", setData: vi.fn(), setDragImage: vi.fn() });
function drag(element: Element, type: string, dataTransfer: ReturnType<typeof transfer>, clientY = 0) {
  fireEvent(element, Object.assign(new Event(type, { bubbles: true, cancelable: true }), { clientY, dataTransfer }));
}
function mount(value = draft()) {
  const onChange = vi.fn();
  const { container } = render(<AccountTable draft={value} shares={new Map()} statusById={new Map()} onChange={onChange} />);
  const rows = [...container.querySelectorAll<HTMLElement>("[data-row]")];
  rows.forEach((row, index) => {
    row.getBoundingClientRect = () => ({ top: 20 + index * 60, bottom: 70 + index * 60, height: 50 }) as DOMRect;
  });
  container.querySelectorAll<HTMLElement>("[data-rank]").forEach((section, index) => {
    section.getBoundingClientRect = () => ({ top: index * 60, bottom: 60 + index * 60, height: 60 }) as DOMRect;
  });
  const dataTransfer = transfer();
  const start = (index: number) => drag(rows[index]!.querySelector("[draggable]")!, "dragstart", dataTransfer);
  return { container, rows, start, dataTransfer, onChange };
}
afterEach(cleanup);

describe("routing account dragging", () => {
  it("drops below a row and sends priorities that preserve the new order", () => {
    const { rows, start, dataTransfer, onChange } = mount();
    start(0);
    drag(rows[1]!, "dragover", dataTransfer, 120);
    expect(rows[2]!.className).toContain("inset_0_2px");
    drag(rows[1]!, "drop", dataTransfer, 120);
    const result = onChange.mock.calls[0]![0] as RoutingDraft;
    expect(ordered(result.accounts).map((a) => a.id)).toEqual(["b", "a", "c"]);
    expect(diffRouting(draft(), result)?.accounts).toEqual([
      { name: "b.json", priority: 3 }, { name: "a.json", priority: 2 },
    ]);
    expect(rows[0]).not.toHaveClass("opacity-40");
  });
  it("moves upward over a row's controls and accepts gaps between rows", () => {
    const { rows, start, dataTransfer, onChange } = mount();
    start(2);
    drag(rows[0]!.querySelector("button")!, "drop", dataTransfer, 30);
    expect(ordered(onChange.mock.calls[0]![0].accounts).map((a) => a.id)).toEqual(["c", "a", "b"]);

    start(2);
    drag(rows[0]!.parentElement!, "drop", dataTransfer, 75);
    expect(ordered(onChange.mock.calls[1]![0].accounts).map((a) => a.id)).toEqual(["a", "c", "b"]);
  });
  it("supports the lower half of the last row and the existing final drop target", () => {
    const { container, rows, start, dataTransfer, onChange } = mount();
    start(0);
    drag(rows[2]!, "dragover", dataTransfer, 185);
    expect(rows[2]!.className).toContain("inset_0_-2px");
    drag(rows[2]!, "drop", dataTransfer, 185);
    expect(ordered(onChange.mock.calls[0]![0].accounts).map((a) => a.id)).toEqual(["b", "c", "a"]);
    start(0);
    drag(container.querySelector("[data-drop-end]")!, "drop", dataTransfer);
    expect(ordered(onChange.mock.calls[1]![0].accounts).map((a) => a.id)).toEqual(["b", "c", "a"]);
  });
  it.each(["round-robin", "weighted-round-robin"] as const)("accepts priority group gaps in %s without changing weights", (strategy) => {
    const value = draft(strategy);
    const { rows, start, dataTransfer, onChange } = mount(value);
    start(2);
    drag(rows[0]!.parentElement!, "drop", dataTransfer, 30);
    const result = onChange.mock.calls[0]![0] as RoutingDraft;
    expect(result.accounts.find((a) => a.id === "c")?.rank).toBe(1);
    expect(result.accounts.map((a) => a.weight)).toEqual([1, 2, 3]);
    expect(result.strategy).toBe(strategy);
  });
  it("creates a new lower tier in spread mode", () => {
    const { container, start, dataTransfer, onChange } = mount(draft("round-robin"));
    start(0);
    drag(container.querySelector("[data-drop-end]")!, "drop", dataTransfer);
    expect(ordered(onChange.mock.calls[0]![0].accounts).map((a) => a.id)).toEqual(["b", "c", "a"]);
  });
  it("cleans up cancellation and ignores external drops", () => {
    const { container, rows, start, dataTransfer, onChange } = mount();
    drag(rows[0]!, "drop", dataTransfer, 30);
    expect(onChange).not.toHaveBeenCalled();
    start(0);
    expect(dataTransfer.setData).toHaveBeenCalledWith("text/plain", "a");
    drag(rows[0]!.querySelector("[draggable]")!, "dragend", dataTransfer);
    expect(container.querySelector("[data-drop-end]")).toBeNull();
    expect(rows[0]).not.toHaveClass("opacity-40");
    drag(rows[2]!, "drop", dataTransfer, 185);
    expect(onChange).not.toHaveBeenCalled();
  });
});
