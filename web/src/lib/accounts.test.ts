import { describe, expect, it } from "vitest";
import type { Credential } from "./api";
import { accountName, groupByProvider, readiness } from "./accounts";

const base = (over: Partial<Credential>): Credential => ({
  id: "id",
  name: "file.json",
  provider: "claude",
  disabled: false,
  unavailable: false,
  ...over,
});

describe("accountName", () => {
  const a = base({ id: "a", name: "claude-me@example.com.json", created_at: "2026-01-01T00:00:00Z" });
  const b = base({ id: "b", name: "claude-work@example.com.json", created_at: "2026-02-01T00:00:00Z", label: "Work" });
  const c = base({ id: "c", provider: "codex", name: "codex-x.json", email: "x@example.com" });

  it("prefers the nickname", () => {
    expect(accountName(b, [a, b, c])).toBe("Work");
  });
  it("numbers accounts without a nickname per provider, never using the email or file name", () => {
    expect(accountName(a, [a, b, c])).toBe("Claude Code 1");
    expect(accountName(c, [a, b, c])).toBe("Codex 1");
  });
  it("ignores labels that look like an email", () => {
    expect(accountName(base({ id: "d", label: "me@example.com" }), [base({ id: "d" })])).toBe("Claude Code 1");
  });
});

describe("readiness", () => {
  it("treats a persistent auth failure as needing a reconnect, not a cooldown", () => {
    expect(readiness(base({ status: "error", unavailable: true })).label).toBe("Needs reconnecting");
  });
  it("covers off, cooling down and ready", () => {
    expect(readiness(base({ disabled: true, status: "error" })).label).toBe("Off");
    expect(readiness(base({ unavailable: true })).label).toBe("Cooling down");
    expect(readiness(base({ status: "active" })).label).toBe("Ready");
  });
});

describe("groupByProvider", () => {
  it("groups and sorts by provider display name", () => {
    const groups = groupByProvider([base({ id: "1", provider: "codex" }), base({ id: "2" }), base({ id: "3", provider: "codex" })]);
    expect(groups.map(([provider, list]) => [provider, list.length])).toEqual([
      ["claude", 1],
      ["codex", 2],
    ]);
  });
});
