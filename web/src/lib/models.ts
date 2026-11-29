/** Only known naming schemes are rewritten; unknown IDs remain intact. */
export function modelName(id: string, displayName?: string): string {
  // Snapshot suffixes are metadata, not model versions. Keep the original ID in the tooltip.
  const base = id.replace(/-(?:20\d{2}[01]\d[0-3]\d|20\d{2}-[01]\d-[0-3]\d)$/, "");
  const claude = /^claude-(?:(opus|sonnet|haiku)-(\d+)(?:-(\d+))?|(\d+)(?:-(\d+))?-(opus|sonnet|haiku))(.*)$/i.exec(base);
  if (claude) {
    const family = claude[1] ?? claude[6]!;
    const major = claude[2] ?? claude[4];
    const minor = claude[3] ?? claude[5];
    return `Claude ${titleWords(family)} ${major}${minor ? `.${minor}` : ""}${variant(claude[7]!)}`;
  }
  const gpt = /^gpt-(\d+(?:\.\d+)*[a-z]?)(.*)$/i.exec(base);
  if (gpt) return `GPT-${gpt[1]}${variant(gpt[2]!)}`;
  const reasoning = /^(o\d+(?:-mini)?)(.*)$/i.exec(base);
  if (reasoning) return `${reasoning[1]}${variant(reasoning[2]!)}`;
  const gemini = /^gemini-(\d+(?:\.\d+)*)(.*)$/i.exec(base);
  if (gemini) return `Gemini ${gemini[1]}${variant(gemini[2]!)}`;
  const grok = /^grok-(\d+(?:\.\d+)*)(.*)$/i.exec(base);
  if (grok) return `Grok ${grok[1]}${variant(grok[2]!)}`;
  return displayName?.trim() || id;
}

function titleWords(value: string): string {
  return value.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function variant(suffix: string): string {
  return suffix ? ` ${titleWords(suffix.replace(/^-/, "").replaceAll("-", " "))}` : "";
}
