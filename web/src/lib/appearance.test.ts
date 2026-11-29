import { describe, expect, it } from "vitest";
import {
  appearanceOf,
  appearancePresets,
  defaultAppearance,
  iconChoices,
  resolveAppearance,
} from "./appearance";
import { allProviders } from "./providers";

const account = { id: "personal.json", provider: "claude" };
function luminance(hex: string) {
  const rgb = hex
    .slice(1)
    .match(/../g)!
    .map((c) => parseInt(c, 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return rgb[0]! * 0.2126 + rgb[1]! * 0.7152 + rgb[2]! * 0.0722;
}
function contrast(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("account identity", () => {
  it("preserves the existing provider tile until customized and assigns stable defaults", () => {
    expect(resolveAppearance(account)).toMatchObject({
      tile: "#3a2a22",
      glyph: "#e8906f",
    });
    expect(defaultAppearance(account)).toEqual(
      defaultAppearance({ ...account, id: "personal.json" }),
    );
    expect(appearanceOf(account)).toEqual(defaultAppearance(account));
  });
  it("restricts provider marks and offers shared vectors for every provider", () => {
    expect(iconChoices("claude").map((i) => i.id)).toContain("claude-logo");
    expect(iconChoices("claude").map((i) => i.id)).not.toContain(
      "chatgpt-logo",
    );
    expect(iconChoices("codex").map((i) => i.id)).toContain("chatgpt-logo");
    expect(iconChoices("codex").map((i) => i.id)).not.toContain("claude-logo");
    for (const provider of [...allProviders.map((p) => p.id), "unknown"]) {
      for (const icon of ["orbit", "leaf", "bolt", "summit"]) {
        expect(
          resolveAppearance({
            ...account,
            provider,
            appearance: { ...defaultAppearance(account), icon },
          }).svg,
        ).toContain('viewBox="0 0 24 24"');
      }
    }
  });
  it("ignores malformed preset IDs and provider-incompatible icons", () => {
    const appearance = {
      icon: "chatgpt-logo",
      accent: "#fff",
      background: "url(evil)",
      foreground: "bad",
    };
    expect(appearanceOf({ ...account, appearance })).toEqual(
      defaultAppearance(account),
    );
  });
  it("keeps every offered icon color/background pair legible, including provider defaults", () => {
    for (const provider of [...allProviders.map((p) => p.id), "unknown"]) {
      for (const background of appearancePresets.backgrounds) {
        for (const foreground of appearancePresets.foregrounds) {
          const resolved = resolveAppearance({
            ...account,
            provider,
            appearance: {
              ...defaultAppearance(account),
              background: background.id,
              foreground: foreground.id,
            },
          });
          expect(
            contrast(resolved.tile, resolved.glyph),
            `${provider}/${background.id}/${foreground.id}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
    }
    for (const accent of appearancePresets.accents)
      expect(contrast(accent.color, "#1e211c")).toBeGreaterThanOrEqual(3);
  });
});
