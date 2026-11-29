import { getProvider } from "../lib/providers";

/** Rounded tile with the provider's mark (or a monogram when no licensed mark is bundled). */
export function ProviderIcon({ provider, size = 20 }: { provider: string; size?: number }) {
  const meta = getProvider(provider);
  const glyph = Math.round(size * 0.58);
  return (
    <span
      title={meta.name}
      className="inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size, borderRadius: Math.max(4, size * 0.28), background: meta.tile, color: meta.glyph }}
    >
      {meta.icon ? (
        <svg viewBox="0 0 24 24" width={glyph} height={glyph} fill="currentColor" aria-hidden>
          <path d={meta.icon.path} />
        </svg>
      ) : (
        <span aria-hidden style={{ fontSize: Math.round(size * 0.5), fontWeight: 600, lineHeight: 1 }}>
          {meta.monogram}
        </span>
      )}
      <span className="sr-only">{meta.name}</span>
    </span>
  );
}
