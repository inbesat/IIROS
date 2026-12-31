"use client";

import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type { ScanRequest } from "../../lib/schemas/scan.ts";
import { buildRequest, filenames, inputLabel, presets, type Fields, type InputMode } from "./request.ts";
import { SandboxStatus } from "./sandbox-status.tsx";

const modes: { id: InputMode; label: string }[] = [
  { id: "github_url", label: "Repository" }, { id: "manifest_text", label: "Paste a file" }, { id: "preset", label: "Preset" },
];

export function ScanForm({ rejection, onScan, onReplay }: {
  rejection: string; onScan: (input: ScanRequest) => void; onReplay: (replay: boolean) => void;
}) {
  const [mode, setMode] = useState<InputMode>("github_url");
  const [fields, setFields] = useState<Fields>({ url: "", filename: "package-lock.json", content: "", preset: "preset-axios-replay" });
  const [problem, setProblem] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  const error = problem || rejection;

  // The server can refuse input that looked valid here, after the form was hidden.
  useEffect(() => { if (rejection) form.current?.querySelector<HTMLElement>("[data-main]:not([type=radio]), [data-main]:checked")?.focus(); }, [rejection]);

  function update(patch: Partial<Fields>, next = mode) {
    const changed = { ...fields, ...patch };
    setFields(changed);
    setMode(next);
    setProblem("");
    onReplay(next === "preset" && changed.preset === "preset-axios-replay");
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = buildRequest(mode, fields);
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
            placeholder="https://github.com/owner/repo" value={fields.url} onChange={e => update({ url: e.target.value })} {...described} />
          {fields.url.trim() && <SandboxStatus repo={repo} stage="ready" />}
        </div>
      )}
      {mode === "manifest_text" && (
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
              value={fields.content} onChange={e => update({ content: e.target.value })} {...described} />
          </div>
        </div>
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
        Only scan projects you may review. Package names are looked up in public registries; nothing is installed or changed.
      </p>
    </form>
  );
}
