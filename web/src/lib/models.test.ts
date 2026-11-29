import { describe, expect, it } from "vitest";
import { modelName } from "./models";

describe("modelName", () => {
  it.each([
    ["claude-opus-5-5", "Claude Opus 5.5"],
    ["claude-opus-4-5-20251101", "Claude Opus 4.5"],
    ["claude-3-5-sonnet-20241022", "Claude Sonnet 3.5"],
    ["claude-3-opus-20240229", "Claude Opus 3"],
    ["claude-sonnet-4-5-thinking", "Claude Sonnet 4.5 Thinking"],
    ["gpt-5.1-codex-max", "GPT-5.1 Codex Max"],
    ["gpt-4o-mini-2024-07-18", "GPT-4o Mini"],
    ["o3-mini-2025-01-31", "o3-mini"],
    ["gemini-2.5-pro-preview", "Gemini 2.5 Pro Preview"],
    ["grok-4-fast-reasoning", "Grok 4 Fast Reasoning"],
  ])("formats %s", (id, expected) => expect(modelName(id)).toBe(expected));

  it("keeps unknown naming schemes intact or uses the provider's display name", () => {
    expect(modelName("custom/Model-V2-20251101")).toBe("custom/Model-V2-20251101");
    expect(modelName("custom-id", "Custom Model")).toBe("Custom Model");
    expect(modelName("custom-id", "  ")).toBe("custom-id");
  });
});
