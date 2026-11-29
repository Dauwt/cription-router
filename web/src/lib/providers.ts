// Single-colour provider marks (LobeHub Icons, MIT). See src/assets/providers/README.md.
import antigravitySvg from "../assets/providers/antigravity.svg?raw";
import claudeSvg from "../assets/providers/claude.svg?raw";
import codexSvg from "../assets/providers/codex.svg?raw";
import copilotSvg from "../assets/providers/copilot.svg?raw";
import devinSvg from "../assets/providers/devin.svg?raw";
import geminiCliSvg from "../assets/providers/gemini-cli.svg?raw";
import geminiSvg from "../assets/providers/gemini.svg?raw";
import kimiSvg from "../assets/providers/kimi.svg?raw";
import metaSvg from "../assets/providers/meta.svg?raw";
import vertexSvg from "../assets/providers/vertex.svg?raw";
import xaiSvg from "../assets/providers/xai.svg?raw";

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
  /** Single-colour 24×24 SVG markup drawn in currentColor; a monogram is used when absent. */
  icon?: string;
  monogram: string;
  /** Tile background and foreground, tuned for the dark olive theme. */
  tile: string;
  glyph: string;
  /** Series colour for charts and calendar bars (distinct per provider). */
  color: string;
};

const providers: Provider[] = [
  { id: "claude", connect: "browser", name: "Claude Code", hint: "Pro, Max, Team", featured: true, icon: claudeSvg, monogram: "C", tile: "#3a2a22", glyph: "#e8906f", color: "#cf7b58" },
  { id: "codex", connect: "browser", name: "Codex", hint: "ChatGPT plans", featured: true, icon: codexSvg, monogram: "O", tile: "#24302a", glyph: "#cfe0c8", color: "#8f8bc4" },
  { id: "xai", connect: "device", name: "xAI", hint: "Grok", featured: true, icon: xaiSvg, monogram: "X", tile: "#2a2a2a", glyph: "#ececec", color: "#b9b9b4" },
  { id: "antigravity", connect: "browser", name: "Antigravity", hint: "Google", featured: true, icon: antigravitySvg, monogram: "A", tile: "#232b36", glyph: "#9fb6d6", color: "#7fa2d1" },
  { id: "kimi", connect: "device", name: "Kimi", hint: "kimi.com", featured: false, icon: kimiSvg, monogram: "K", tile: "#2b2733", glyph: "#c9bde0", color: "#a99bd0" },
  { id: "kimi-ai", connect: "device", name: "Kimi (kimi.ai)", hint: "kimi.ai", featured: false, icon: kimiSvg, monogram: "K", tile: "#2b2733", glyph: "#c9bde0", color: "#a99bd0" },
  { id: "copilot", connect: "device", name: "GitHub Copilot", hint: "Copilot plans", featured: false, icon: copilotSvg, monogram: "G", tile: "#262a30", glyph: "#d0d7de", color: "#9aa7b5" },
  { id: "devin", connect: "browser", name: "Devin", hint: "Cognition", featured: false, icon: devinSvg, monogram: "D", tile: "#24302e", glyph: "#a9d3c6", color: "#7fbfae" },
  { id: "meta", connect: "device", name: "Meta", hint: "Muse", featured: false, icon: metaSvg, monogram: "M", tile: "#1f2a36", glyph: "#8fb4e6", color: "#6f9fe0" },
  { id: "gemini", name: "Gemini", hint: "Google AI", featured: false, icon: geminiSvg, monogram: "G", tile: "#2a2636", glyph: "#b9a7e0", color: "#b29ad8" },
  { id: "gemini-cli", name: "Gemini CLI", hint: "Google AI", featured: false, icon: geminiCliSvg, monogram: "G", tile: "#2a2636", glyph: "#b9a7e0", color: "#b29ad8" },
  { id: "vertex", name: "Vertex AI", hint: "Google Cloud", featured: false, icon: vertexSvg, monogram: "V", tile: "#232b36", glyph: "#9fb6d6", color: "#7fa2d1" },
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
      color: "#a3a69a",
    }
  );
}

export const allProviders = providers;
export const featuredProviders = providers.filter((p) => p.featured && p.connect);
export const moreProviders = providers.filter((p) => !p.featured && p.connect);
