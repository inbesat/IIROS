"use client";

import { useRef, useState, useSyncExternalStore } from "react";

const never = () => () => {};
const messages = { idle: "", copied: "Copied", refused: "Copying was refused. The text is selected. Press Ctrl+C, or Command+C on a Mac." };

/** The address comes from the browser, so the text is right on any host and port. */
export function CopyCommand({ label, name, before = "" }: { label: string; name: string; before?: string }) {
  const origin = useSyncExternalStore(never, () => location.origin, () => "");
  const code = useRef<HTMLElement>(null);
  const [state, setState] = useState<keyof typeof messages>("idle");
  const text = before + origin + "/api/mcp";

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      // Browsers refuse the clipboard on plain http and when permission is denied.
      if (code.current) getSelection()?.selectAllChildren(code.current);
      setState("refused");
    }
  }

  return (
    <div className="copy">
      <p className="font-semibold">{label}</p>
      <div className="copy-box">
        <code ref={code}>{text}</code>
        <button type="button" className="button" disabled={!origin} onClick={copy}>Copy <span className="sr-only">{name}</span></button>
      </div>
      <p role="status" className="copy-status">{messages[state]}</p>
    </div>
  );
}
