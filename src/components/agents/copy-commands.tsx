"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const never = () => () => {};
const SHOWN_MS = 2000;
const messages = { copied: "Copied", refused: "Copying was refused. The text is selected. Press Ctrl+C, or Command+C on a Mac." };
type Result = { name: string; message: keyof typeof messages };

/**
 * Commands that share one result, because the clipboard holds one text.
 * The address comes from the browser, so the text is right on any host and port.
 */
export function CopyCommands({ items }: { items: { label: string; name: string; before?: string }[] }) {
  const origin = useSyncExternalStore(never, () => location.origin, () => "");
  const [result, setResult] = useState<Result | null>(null);
  // The latest click. A slower, older copy must not report over it.
  const latest = useRef(0);
  useEffect(() => () => { latest.current = -1; }, []);
  useEffect(() => {
    if (result?.message !== "copied") return;
    const timer = setTimeout(() => setResult(null), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [result]);

  async function copy(name: string, text: string, code: Element | null | undefined) {
    const click = ++latest.current;
    setResult(null);
    let message: Result["message"] = "copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      message = "refused";
    }
    if (click !== latest.current) return;
    // Browsers refuse the clipboard on plain http and when permission is denied.
    if (message === "refused" && code) getSelection()?.selectAllChildren(code);
    setResult({ name, message });
  }

  return items.map(({ label, name, before = "" }) => {
    const text = before + origin + "/api/mcp";
    return (
      <div key={name} className="copy">
        <p className="font-semibold">{label}</p>
        <div className="copy-box">
          <code>{text}</code>
          <button type="button" className="button" disabled={!origin}
            onClick={event => copy(name, text, event.currentTarget.previousElementSibling)}>Copy <span className="sr-only">{name}</span></button>
        </div>
        <p role="status" className="copy-status">{result?.name === name ? messages[result.message] : ""}</p>
      </div>
    );
  });
}
