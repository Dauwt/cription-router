import { siClaude, siGithubcopilot, siGoogle, siGooglecloud, siGooglegemini, siKimi, siMeta } from "simple-icons";

/** An SVG path on a 24×24 grid (simple-icons format). */
type IconPath = { path: string };

export type Provider = {
  /** Provider id as reported by the backend (`credential.provider`). */
  id: string;
  name: string;
  /** Short hint shown under the name when connecting. */
  hint: string;
  /** Featured providers are shown first in the connect flow. */
  featured: boolean;
  /** How the router signs in to this provider; absent when it can't be connected from the UI. */
  connect?: "browser" | "device";
  /** Brand mark, if a licensed icon is available; otherwise a monogram is drawn. */
  icon?: IconPath;
  monogram: string;
  /** Tile background and foreground, tuned for the dark olive theme. */
  tile: string;
  glyph: string;
};

// To swap a monogram for an official mark, add `icon: { path: "<24×24 svg path>" }`.
const providers: Provider[] = [
  { id: "claude", connect: "browser", name: "Claude Code", hint: "Pro, Max, Team", featured: true, icon: siClaude, monogram: "C", tile: "#3a2a22", glyph: "#e8906f" },
  { id: "codex", connect: "browser", name: "Codex", hint: "ChatGPT plans", featured: true, monogram: "O", tile: "#24302a", glyph: "#cfe0c8" },
  { id: "xai", connect: "device", name: "xAI", hint: "Grok", featured: true, monogram: "X", tile: "#2a2a2a", glyph: "#ececec" },
  { id: "antigravity", connect: "browser", name: "Antigravity", hint: "Google", featured: true, icon: siGoogle, monogram: "A", tile: "#232b36", glyph: "#9fb6d6" },
  { id: "kimi", connect: "device", name: "Kimi", hint: "kimi.com", featured: false, icon: siKimi, monogram: "K", tile: "#2b2733", glyph: "#c9bde0" },
  { id: "kimi-ai", connect: "device", name: "Kimi (kimi.ai)", hint: "kimi.ai", featured: false, icon: siKimi, monogram: "K", tile: "#2b2733", glyph: "#c9bde0" },
  { id: "copilot", connect: "device", name: "GitHub Copilot", hint: "Copilot plans", featured: false, icon: siGithubcopilot, monogram: "G", tile: "#262a30", glyph: "#d0d7de" },
  { id: "devin", connect: "browser", name: "Devin", hint: "Cognition", featured: false, monogram: "D", tile: "#24302e", glyph: "#a9d3c6" },
  { id: "meta", connect: "device", name: "Meta", hint: "Muse", featured: false, icon: siMeta, monogram: "M", tile: "#1f2a36", glyph: "#8fb4e6" },
  { id: "gemini", name: "Gemini", hint: "Google AI", featured: false, icon: siGooglegemini, monogram: "G", tile: "#2a2636", glyph: "#b9a7e0" },
  { id: "gemini-cli", name: "Gemini CLI", hint: "Google AI", featured: false, icon: siGooglegemini, monogram: "G", tile: "#2a2636", glyph: "#b9a7e0" },
  { id: "vertex", name: "Vertex AI", hint: "Google Cloud", featured: false, icon: siGooglecloud, monogram: "V", tile: "#232b36", glyph: "#9fb6d6" },
];

const byId = new Map(providers.map((provider) => [provider.id, provider]));

export function getProvider(id: string): Provider {
  return (
    byId.get(id) ?? {
      id,
      name: id || "Unknown",
      hint: "",
      featured: false,
      monogram: (id[0] ?? "?").toUpperCase(),
      tile: "#272b24",
      glyph: "#a3a69a",
    }
  );
}

export const allProviders = providers;
export const featuredProviders = providers.filter((p) => p.featured && p.connect);
export const moreProviders = providers.filter((p) => !p.featured && p.connect);
