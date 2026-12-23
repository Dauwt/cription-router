import type { ModelList } from "./api";

const snapshotSuffix = /-(?:20\d{2}[01]\d[0-3]\d|20\d{2}-[01]\d-[0-3]\d)$/;
const claudeId = /^claude-(?:(opus|sonnet|haiku|fable)-(\d+)(?:[.-](\d+))?|(\d+)(?:[.-](\d+))?-(opus|sonnet|haiku|fable))(.*)$/i;

/** Only known naming schemes are rewritten; unknown IDs remain intact. */
export function modelName(id: string, displayName?: string): string {
  // Snapshot suffixes are metadata, not model versions. Keep the original ID in the tooltip.
  const base = id.replace(snapshotSuffix, "");
  const claude = claudeId.exec(base);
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

export type ModelOrder = "family" | "version" | "alphabetical";
type Model = ModelList["models"][number];
type ModelRow = { id: string; name: string };
type ModelGroup = { label: string; models: ModelRow[] };

const alphabet = new Intl.Collator("en", { sensitivity: "base" });
const numericVersion = new Intl.Collator("en", { numeric: true });

function modelDetails(id: string): { family: string; version: string } {
  const base = (id.split("/").pop() ?? id).toLowerCase().replace(snapshotSuffix, "");
  const claude = claudeId.exec(base);
  if (claude) {
    const version = [claude[2] ?? claude[4], claude[3] ?? claude[5]].filter(Boolean).join(".");
    return { family: titleWords(claude[1] ?? claude[6]!), version };
  }

  const match = /(?:^o(?=\d)|^|[-_ ])(?:v|k)?(\d+(?:\.\d+)*)o?(?=$|[-_ ])/.exec(base);
  const version = match?.[1] ?? "";
  const familyRoot = (match && base.slice(0, match.index)) || base.split(/[-_ ]/)[0]!;
  const gptVariant = /^gpt-(?:\d+(?:\.\d+)*o?-)?(codex|astra|luna|sol|terra|oss)\b/.exec(base)?.[1];
  const geminiVariant = /^gemini-(?:\d+(?:\.\d+)*-)?(flash-lite|flash|pro|argon|carbon|hydrogen|neon)\b/.exec(base)?.[1];
  if (gptVariant === "codex" || familyRoot === "codex") return { family: "Codex", version };
  if (gptVariant === "oss") return { family: "GPT OSS", version };
  if (gptVariant) return { family: `GPT ${titleWords(gptVariant)}`, version };
  if (geminiVariant) return { family: `Gemini ${titleWords(geminiVariant.replaceAll("-", " "))}`, version };
  if (/^o\d/.test(base)) return { family: "OpenAI o-series", version };
  if (familyRoot === "gpt") return { family: "GPT", version };
  return { family: titleWords(familyRoot.replace(/[-_]/g, " ")) || "Other models", version };
}

function searchKey(value: string): string {
  return value.toLowerCase().replace(/[\s._/-]+/g, " ").trim();
}

export function organizeModels(models: Model[], order: ModelOrder, query: string): ModelGroup[] {
  const search = searchKey(query);
  const rows = models
    .map(({ id, display_name }) => ({
      id,
      name: modelName(id, display_name),
      displayName: display_name ?? "",
    }))
    .filter(({ id, name, displayName }) => [id, name, displayName].some((value) => searchKey(value).includes(search)))
    .map((row) => ({ ...row, ...modelDetails(row.id) }));

  rows.sort((a, b) => {
    if (order === "family") {
      const familyOrder = alphabet.compare(a.family, b.family);
      if (familyOrder) return familyOrder;
    }
    if (order !== "alphabetical") {
      const versionOrder = numericVersion.compare(b.version, a.version);
      if (versionOrder) return versionOrder;
    }
    return alphabet.compare(a.name, b.name) || alphabet.compare(a.id, b.id);
  });

  const groups = new Map<string, ModelRow[]>();
  for (const { id, name, family, version } of rows) {
    const label = order === "family" ? family : order === "version" ? (version ? `Version ${version}` : "Unversioned") : "";
    const row = { id, name };
    const group = groups.get(label);
    if (group) group.push(row);
    else groups.set(label, [row]);
  }
  return Array.from(groups, ([label, models]) => ({ label, models }));
}
