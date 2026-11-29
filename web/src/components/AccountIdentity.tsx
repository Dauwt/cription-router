import type { AppearanceAccount } from "../lib/appearance";
import { resolveAppearance } from "../lib/appearance";
import { getProvider } from "../lib/providers";
import { IconTile } from "./ProviderIcon";

/** Account identity is distinct from provider identity (e.g. in the connect picker). */
export function AccountIcon({
  account,
  size = 20,
}: {
  account: AppearanceAccount;
  size?: number;
}) {
  const appearance = resolveAppearance(account);
  return (
    <IconTile
      size={size}
      title={getProvider(account.provider).name}
      icon={appearance.svg}
      monogram={appearance.monogram}
      tile={appearance.tile}
      glyph={appearance.glyph}
    />
  );
}

export function AccountAccent({ account }: { account: AppearanceAccount }) {
  return (
    <span
      aria-hidden
      className="mr-1.5 inline-block size-[7px] shrink-0 rounded-[2px] align-middle"
      style={{ background: resolveAppearance(account).color }}
    />
  );
}
