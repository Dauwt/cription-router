import { maskKey } from "./settings";

// "Use with your tools": the settings each tool needs to send requests through the router.
// Each snippet was checked against the real tool (Claude Code 2.1, Codex CLI 0.172) talking to a
// router: the request reached the router and was accepted with the key, refused without it.

export type ToolId = "claude" | "codex" | "other";

export type Snippet = {
  /** Where the text goes, per platform. */
  file?: { unix: string; windows: string };
  /** Language for the code block (only used as a label). */
  language: "json" | "toml" | "text";
  text: string;
  /** What to do after pasting. */
  after: string;
};

/** The router address as the browser sees it (the UI is served by the router itself). */
export function routerOrigin(location: { protocol: string; host: string }): string {
  return `${location.protocol}//${location.host}`;
}

export function toolSnippet(tool: ToolId, origin: string, key: string): Snippet {
  if (tool === "claude") {
    return {
      file: { unix: "~/.claude/settings.json", windows: "%USERPROFILE%\\.claude\\settings.json" },
      language: "json",
      text: `{
  "env": {
    "ANTHROPIC_BASE_URL": "${origin}",
    "ANTHROPIC_AUTH_TOKEN": "${key}",
    "CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY": "1"
  }
}`,
      after: 'Merge these entries into the existing "env" section, then restart Claude Code and open /model to see the router’s models.',
    };
  }
  if (tool === "codex") {
    return {
      file: { unix: "~/.codex/config.toml", windows: "%USERPROFILE%\\.codex\\config.toml" },
      language: "toml",
      text: `model_provider = "cription-router"

[model_providers.cription-router]
name = "Cription Router"
base_url = "${origin}/v1"
wire_api = "responses"
experimental_bearer_token = "${key}"`,
      after: 'Put the first line at the top of the file, above any [sections]. Then start Codex as usual. To use your own sign-in again, remove the model_provider line.',
    };
  }
  return {
    language: "text",
    text: `Base URL (OpenAI-compatible):    ${origin}/v1
Base URL (Anthropic-compatible): ${origin}
API key:                         ${key}`,
    after: "Most tools that let you set a custom OpenAI or Anthropic endpoint work with these two values.",
  };
}

/** Shows the snippet with the key masked; copying uses the full text. */
export function maskSnippet(text: string, key: string): string {
  return key ? text.split(key).join(maskKey(key)) : text;
}

// ---- Updates -------------------------------------------------------------------

function parts(version: string): number[] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  return match ? match.slice(1, 4).map(Number) : null;
}

/** True when latest is a newer release than current. Dev and unparseable versions never are. */
export function isNewer(latest: string | undefined, current: string | undefined): boolean {
  const a = latest ? parts(latest) : null;
  const b = current ? parts(current) : null;
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i]! !== b[i]!) return a[i]! > b[i]!;
  }
  return false;
}

export const updateCommands = {
  unix: "curl -fsSL https://raw.githubusercontent.com/Dauwt/cription-router/main/install.sh | sh",
  windows: "irm https://raw.githubusercontent.com/Dauwt/cription-router/main/install.ps1 | iex",
};
