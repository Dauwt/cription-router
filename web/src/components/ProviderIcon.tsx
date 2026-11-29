import { getProvider } from "../lib/providers";

/** Rounded tile with the provider's mark (or a monogram for providers without one). */
export function ProviderIcon({ provider, size = 20 }: { provider: string; size?: number }) {
  const meta = getProvider(provider);
  return <IconTile size={size} title={meta.name} icon={meta.icon} monogram={meta.monogram} tile={meta.tile} glyph={meta.glyph} />;
}

/** Only bundled trusted SVGs reach this component. */
export function IconTile({ size, title, icon, monogram, tile, glyph: color }: { size: number; title: string; icon?: string; monogram: string; tile: string; glyph: string }) {
  const glyph = Math.round(size * 0.58);
  return (
    <span
      title={title}
      className="inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size, borderRadius: Math.max(4, size * 0.28), background: tile, color: color }}
    >
      {icon ? (
        // Bundled, trusted SVG files (src/assets/providers), not user input.
        <span aria-hidden className="block [&>svg]:size-full" style={{ width: glyph, height: glyph }} dangerouslySetInnerHTML={{ __html: icon }} />
      ) : (
        <span aria-hidden style={{ fontSize: Math.round(size * 0.5), fontWeight: 600, lineHeight: 1 }}>
          {monogram}
        </span>
      )}
      <span className="sr-only">{title}</span>
    </span>
  );
}
