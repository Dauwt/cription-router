import { useState } from "react";
import { maskKey } from "../lib/settings";
import { maskSnippet, routerOrigin, toolSnippet, type ToolId } from "../lib/tools";
import { Button, Picker, Segmented, useToast } from "./ui";

const tools: Array<{ value: ToolId; label: string }> = [
  { value: "claude", label: "Claude Code" },
  { value: "codex", label: "Codex" },
  { value: "other", label: "Other tools" },
];

const onWindows = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);

/** Copy-paste settings that send a tool's requests through this router. */
export function ToolsSetup({ keys, onCreateKey, creating }: { keys: string[]; onCreateKey: () => void; creating: boolean }) {
  const toast = useToast();
  const [tool, setTool] = useState<ToolId>("claude");
  const [keyIndex, setKeyIndex] = useState(0);
  const key = keys[Math.min(keyIndex, keys.length - 1)] ?? "";
  const origin = routerOrigin(window.location);
  const snippet = toolSnippet(tool, origin, key);

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show(`${what} copied.`);
    } catch {
      toast.show("Couldn't copy; select the text and copy it manually.", "error");
    }
  };

  if (keys.length === 0) {
    return (
      <div className="rounded-lg bg-surface-1 px-4 py-4 text-sm">
        <p className="text-ink">Tools need a client key to use the router.</p>
        <p className="mt-1 text-muted">Create one and the settings for Claude Code, Codex and other tools appear here, ready to copy.</p>
        <Button className="mt-3" size="sm" onClick={onCreateKey} disabled={creating}>
          {creating ? "Creating…" : "Create a key"}
        </Button>
      </div>
    );
  }

  return (
    <div className="rounded-lg bg-surface-1 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Tool" value={tool} onChange={setTool} options={tools} />
        {keys.length > 1 && (
          <span className="text-xs text-muted">
            Key{" "}
            <Picker
              label="Client key"
              value={keyIndex}
              onChange={setKeyIndex}
              options={keys.map((k, i) => ({ value: i, label: maskKey(k) }))}
            />
          </span>
        )}
      </div>

      <p className="mt-4 text-sm text-muted">
        {snippet.file ? (
          <>
            Add this to <code className="rounded bg-surface-2 px-1.5 py-0.5 text-[12px] text-ink">{onWindows ? snippet.file.windows : snippet.file.unix}</code>{" "}
            (create the file if it doesn't exist):
          </>
        ) : (
          "Use these values in your tool's settings:"
        )}
      </p>
      <div className="relative mt-2">
        <pre className="overflow-x-auto rounded-md bg-canvas/60 px-4 py-3 pr-20 font-mono text-[12.5px] leading-relaxed text-ink">
          {maskSnippet(snippet.text, key)}
        </pre>
        <Button className="absolute top-2 right-2" size="sm" variant="secondary" onClick={() => copy(snippet.text, "Settings")}>
          Copy
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted">{snippet.after}</p>
      <p className="mt-1 text-[11px] text-dim">The key is shortened on screen; Copy includes the whole key.</p>
    </div>
  );
}
