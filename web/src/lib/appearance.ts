import catalog from "../../../internal/accountappearance/presets.json";
import { getProvider } from "./providers";
import claudeLogo from "../assets/accounts/claude-logo.svg?raw";
import chatgptLogo from "../assets/accounts/chatgpt-logo.svg?raw";
import orbit from "../assets/accounts/orbit.svg?raw";
import leaf from "../assets/accounts/leaf.svg?raw";
import bolt from "../assets/accounts/bolt.svg?raw";
import summit from "../assets/accounts/summit.svg?raw";

/** Persist preset IDs, never arbitrary CSS or SVG. Shared with the management API. */
export type AccountAppearance = {
  icon: string;
  accent: string;
  background: string;
  foreground: string;
};
export type AppearanceAccount = {
  id: string;
  provider: string;
  appearance?: AccountAppearance;
};
export type ColorPreset = { id: string; name: string; color?: string };
export const appearancePresets = catalog;
const iconSVG: Record<string, string> = {
  "claude-logo": claudeLogo,
  "chatgpt-logo": chatgptLogo,
  orbit,
  leaf,
  bolt,
  summit,
};

/** Independent of list order, traffic, range and other accounts being added/removed. */
export function defaultAppearance(
  account: Pick<AppearanceAccount, "id">,
): AccountAppearance {
  let hash = 2166136261;
  for (const char of account.id)
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return {
    icon: "provider",
    accent: catalog.accents[hash % catalog.accents.length]!.id,
    background: "provider",
    foreground: "provider",
  };
}

export function iconChoices(provider: string) {
  return catalog.icons.filter(
    (icon) =>
      icon.id === "provider" ||
      ("shared" in icon && icon.shared) ||
      ("providers" in icon && icon.providers?.includes(provider)),
  );
}

/** Resolve invalid/imported IDs safely. All consumers use this same fallback policy. */
export function appearanceOf(account: AppearanceAccount): AccountAppearance {
  const defaults = defaultAppearance(account);
  const saved = account.appearance;
  const has = (options: ColorPreset[], value?: string) =>
    options.some((o) => o.id === value);
  return {
    icon: iconChoices(account.provider).some((o) => o.id === saved?.icon)
      ? saved!.icon
      : defaults.icon,
    accent: has(catalog.accents, saved?.accent)
      ? saved!.accent
      : defaults.accent,
    background: has(catalog.backgrounds, saved?.background)
      ? saved!.background
      : defaults.background,
    foreground: has(catalog.foregrounds, saved?.foreground)
      ? saved!.foreground
      : defaults.foreground,
  };
}

export function resolveAppearance(account: AppearanceAccount) {
  const provider = getProvider(account.provider);
  const appearance = appearanceOf(account);
  return {
    ...appearance,
    svg:
      appearance.icon === "provider" ? provider.icon : iconSVG[appearance.icon],
    monogram: provider.monogram,
    color: catalog.accents.find((p) => p.id === appearance.accent)!.color,
    tile:
      (catalog.backgrounds as ColorPreset[]).find(
        (p) => p.id === appearance.background,
      )?.color ?? provider.tile,
    glyph:
      (catalog.foregrounds as ColorPreset[]).find(
        (p) => p.id === appearance.foreground,
      )?.color ?? provider.glyph,
  };
}

export function sameAppearance(a: AccountAppearance, b: AccountAppearance) {
  return (
    a.icon === b.icon &&
    a.accent === b.accent &&
    a.background === b.background &&
    a.foreground === b.foreground
  );
}
