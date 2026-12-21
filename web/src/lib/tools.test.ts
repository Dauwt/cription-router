import { describe, expect, it } from "vitest";
import { maskKey } from "./settings";
import { isNewer, maskSnippet, routerOrigin, toolSnippet } from "./tools";

const key = "cr-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd";

describe("tool snippets", () => {
  it("fills in the router address and key", () => {
    const origin = routerOrigin({ protocol: "http:", host: "localhost:8319" });
    const claude = toolSnippet("claude", origin, key);
    expect(JSON.parse(claude.text)).toEqual({ env: {
      ANTHROPIC_BASE_URL: "http://localhost:8319",
      ANTHROPIC_AUTH_TOKEN: key,
      CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: "1",
    } });
    const codex = toolSnippet("codex", origin, key);
    expect(codex.text).toContain('base_url = "http://localhost:8319/v1"');
    expect(codex.text).toContain(`experimental_bearer_token = "${key}"`);
    expect(codex.text.startsWith('model_provider = "cription-router"')).toBe(true);
    expect(toolSnippet("other", origin, key).text).toContain("http://localhost:8319/v1");
  });

  it("masks the key for display only", () => {
    expect(maskKey(key)).toBe("cr-AbCd…abcd");
    const shown = maskSnippet(toolSnippet("claude", "http://x", key).text, key);
    expect(shown).not.toContain(key);
    expect(shown).toContain("cr-AbCd…abcd");
  });
});

describe("isNewer", () => {
  it("compares release versions and ignores dev builds", () => {
    expect(isNewer("v0.2.0", "0.1.9")).toBe(true);
    expect(isNewer("v0.1.0", "0.1.0")).toBe(false);
    expect(isNewer("v0.1.0", "0.10.0")).toBe(false);
    expect(isNewer("v1.0.0", "dev")).toBe(false);
    expect(isNewer(undefined, "0.1.0")).toBe(false);
  });
});
