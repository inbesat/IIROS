"use client";

import { type FormEvent, type Ref, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ScanRequest } from "../../lib/schemas/scan.ts";
import { names, readManifest } from "./upload.ts";
import { buildRequest, filenames, inputLabel, presets, type Fields, type InputMode } from "./request.ts";
import { SandboxStatus } from "./sandbox-status.tsx";
import { SupportedFiles } from "./repository-help.tsx";

const modes: { id: InputMode; label: string }[] = [
  { id: "github_url", label: "Repository" }, { id: "manifest_text", label: "Upload a file" }, { id: "preset", label: "Preset" },
];

const MAIN = "[data-main]:not([type=radio]), [data-main]:checked";

/** Shows one way to start a scan and puts the focus on its control. What was typed elsewhere stays. */
export type ScanFormHandle = { show: (mode: InputMode, patch?: Partial<Fields>) => void };

export function ScanForm({ ref, rejection, onScan, onReplay }: {
  ref?: Ref<ScanFormHandle>; rejection: string; onScan: (input: ScanRequest) => void; onReplay: (replay: boolean) => void;
}) {
  const [mode, setMode] = useState<InputMode>("github_url");
  const [fields, setFields] = useState<Fields>({ url: "", filename: "package-lock.json", content: "", preset: "preset-axios-replay" });
  const [problem, setProblem] = useState("");
  const [pasting, setPasting] = useState(false);
  // The file that fields.content came from. Empty after the text is edited by hand.
  const [uploaded, setUploaded] = useState("");
  const reading = useRef(0);
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  const error = problem || rejection;

  // The server can refuse input that looked valid here, after the form was hidden.
  useEffect(() => { if (rejection) form.current?.querySelector<HTMLElement>(MAIN)?.focus(); }, [rejection]);

  function update(patch: Partial<Fields>, next = mode) {
    const changed = { ...fields, ...patch };
    setFields(changed);
    setMode(next);
    setProblem("");
    onReplay(next === "preset" && changed.preset === "preset-axios-replay");
  }
  useImperativeHandle(ref, () => ({ show(next, patch = {}) {
    // The control has to exist before it can take the focus.
    flushSync(() => { if (next === "manifest_text") setPasting(false); update(patch, next); });
    form.current?.querySelector<HTMLElement>(MAIN)?.focus();
  } }));
  async function upload(file: File) {
    const turn = ++reading.current;
    const result = await readManifest(file);
    // A newer choice, or a switch to pasting, replaces this one.
    if (turn !== reading.current) return;
    setUploaded("error" in result ? "" : file.name);
    if ("error" in result) setProblem(result.error);
    else update(result);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = buildRequest(mode, pasting || uploaded ? fields : { ...fields, content: "" });
    if ("input" in result) return onScan(result.input);
    setProblem(result.error);
    event.currentTarget.querySelector<HTMLElement>("[data-main]")?.focus();
  }
  const typed = mode === "github_url" ? buildRequest(mode, fields) : null;
  const repo = typed && "input" in typed ? inputLabel(typed.input) : null;
  const described = { "aria-invalid": error ? true : undefined, "aria-describedby": error ? id + "error" : undefined, "data-main": "" };

  return (
    <form ref={form} className="scan-form" onSubmit={submit} noValidate>
      <fieldset>
        <legend className="mb-2 font-semibold">What should be reviewed?</legend>
        <div className="segments">
          {modes.map(m => (
            <label key={m.id}>
              <input type="radio" name="mode" checked={mode === m.id} onChange={() => update({}, m.id)} />
              <span>{m.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {mode === "github_url" && (
        <div className="mt-5">
          <label htmlFor={id + "url"} className="field-label">Repository address</label>
          <input id={id + "url"} type="url" inputMode="url" autoComplete="off" spellCheck={false} className="field"
            placeholder="https://github.com/owner/repo" value={fields.url} onChange={e => update({ url: e.target.value })} {...described}
            aria-describedby={[error && id + "error", id + "supported"].filter(Boolean).join(" ")} />
          {fields.url.trim() && <SandboxStatus repo={repo} stage="ready" />}
        </div>
      )}
      {mode === "github_url" && (
        <div className="supported-hint">
          <p id={id + "supported"} className="text-sm text-muted max-sm:sr-only">
            Supports JavaScript, TypeScript and Python projects using npm, Yarn, pnpm, pip, Poetry, uv or Pipenv.
          </p>
          <SupportedFiles label="Supported files" />
          <span aria-hidden="true" className="text-sm text-muted sm:hidden">JS, TS, Python</span>
        </div>
      )}
      {mode === "manifest_text" && !pasting && (
        <div className="mt-5">
          <label htmlFor={id + "file"} className="field-label">File</label>
          <div className="upload">
            <p className="font-semibold">{uploaded || "Choose a file or drop it here"}</p>
            <p id={id + "file-note"} className="text-sm text-muted">
              {uploaded ? `Will be read as ${fields.filename}. Choose or drop another file to replace it.` : `A ${names} file.`}
            </p>
            {/* Covers the box, so the browser handles clicks, the keyboard and dropped files itself. */}
            <input id={id + "file"} type="file" accept=".json,.txt,.lock,.yaml,.yml" {...described}
              aria-describedby={[error && id + "error", id + "file-note"].filter(Boolean).join(" ")}
              onChange={e => {
                const file = e.target.files?.[0];
                // Without this, choosing the same file again after changing it would do nothing.
                e.target.value = "";
                if (file) void upload(file);
              }} />
          </div>
        </div>
      )}
      {mode === "manifest_text" && pasting && (
        <div className="mt-5 grid gap-4">
          <div>
            <label htmlFor={id + "name"} className="field-label">File type</label>
            <select id={id + "name"} className="field" value={fields.filename}
              onChange={e => update({ filename: e.target.value as Fields["filename"] })}>
              {filenames.map(name => <option key={name}>{name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={id + "content"} className="field-label">File contents</label>
            <textarea id={id + "content"} rows={8} spellCheck={false} className="field font-mono text-sm"
              value={fields.content} onChange={e => { setUploaded(""); update({ content: e.target.value }); }} {...described} />
          </div>
        </div>
      )}
      {mode === "manifest_text" && (
        <button type="button" className="button mt-3" onClick={() => { reading.current++; setProblem(""); setPasting(!pasting); }}>
          {pasting ? "Upload a file instead" : "Paste text instead"}
        </button>
      )}
      {mode === "preset" && (
        <fieldset className="mt-5">
          <legend className="field-label">Preset</legend>
          {presets.map(p => (
            <label key={p.id} className="preset">
              <input type="radio" name="preset" checked={fields.preset === p.id} onChange={() => update({ preset: p.id })}
                aria-describedby={id + p.id} {...(fields.preset === p.id ? { "data-main": "" } : {})} />
              <span>
                <span className="font-semibold">{p.label}</span>
                <span id={id + p.id} className="block text-sm text-muted">{p.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      <p id={id + "error"} role="alert" className="field-error">{error}</p>
      <button type="submit" className="primary">{mode === "preset" && fields.preset === "preset-axios-replay" ? "Start replay" : "Start scan"}</button>
      <p className="mt-4 text-sm text-muted">
        Scan only with permission. Live scans check package names in public registries and advisory databases, and search the web for flagged packages or repo names. Nothing is installed.
      </p>
    </form>
  );
}
