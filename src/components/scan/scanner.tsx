"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ProduckTraceExport, SSEStreamEvent } from "../../lib/schemas/scan.ts";
import { GlassHeader } from "../findings/glass-header.tsx";
import { ModeBanner } from "../findings/mode-banner.tsx";
import { CrowdHero } from "../hero/crowd-hero.tsx";
import { Plain } from "../findings/parts.tsx";
import { ReportView } from "../findings/report-view.tsx";
import { type ProgressiveFluxPhase, ProgressiveFluxLoader } from "../ui/progressive-flux-loader.tsx";
import { SandboxStatus } from "./sandbox-status.tsx";
import { Activity } from "./activity.tsx";
import { inputLabel, isReplay } from "./request.ts";
import { ScanForm } from "./scan-form.tsx";
import { createScanner, idle, isActive, type ScanState } from "./scanner-store.ts";
import { statusText, traceFilename } from "./status.ts";

function download(trace: ProduckTraceExport, replay: boolean) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(trace, null, 2)], { type: "application/json" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: traceFilename(trace, replay) });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// The pipeline reports stages 0 to 5. A running stage counts as half done, so the bar always moves forward.
const SCAN_PHASES: ProgressiveFluxPhase[] = [
  { at: 0, label: "Starting" }, { at: 12, label: "Reading the manifest" }, { at: 28, label: "Finding sources" },
  { at: 45, label: "Checking versions" }, { at: 62, label: "Comparing releases" }, { at: 78, label: "Investigating" },
  { at: 95, label: "Writing the report" },
];

function progressOf(s: ScanState): number {
  if (s.report) return 100;
  let best = s.status === "connecting" ? 3 : 6;
  for (const e of s.events) {
    if (e.type !== "phase_update") continue;
    const { stage, status } = e.payload;
    best = Math.max(best, ((stage + (status === "running" ? 0.5 : 1)) / 6) * 100);
  }
  return Math.min(98, best);
}

function Provisional({ events }: { events: SSEStreamEvent[] }) {
  const flagged = events.flatMap(e => e.type === "package_flagged" ? [e.payload] : []);
  if (!flagged.length) return null;
  return (
    <section className="mb-8" aria-labelledby="provisional-title">
      <h2 id="provisional-title" className="text-xl font-semibold">Provisional findings</h2>
      <p className="text-muted">The report has not arrived, so these are not final.</p>
      <ul className="mt-3">
        {flagged.map((p, i) => (
          <li key={i} className="border-t border-line py-3">
            <p className="verdict" data-verdict={p.verdict}><Plain>{p.headline}</Plain></p>
            <p><Plain>{p.packageName}</Plain> <span className="text-muted">{p.ecosystem} <Plain>{p.version ?? "No exact version"}</Plain></span></p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ScanBar({ state: s, onStop, onRetry, onReset }: {
  state: ScanState; onStop: () => void; onRetry: () => void; onReset: () => void;
}) {
  const title = useRef<HTMLDivElement>(null);
  const active = isActive(s);
  // Starting a scan hides the form, and finishing one removes the Stop button.
  useEffect(() => {
    if (document.activeElement === document.body || !document.activeElement?.checkVisibility()) title.current?.focus();
  }, [s.run, active]);
  const replay = isReplay(s.input);
  return (
    <section className="scan-bar" aria-label="Scan status">
      <div className="min-w-0">
        <div ref={title} tabIndex={-1} role="heading" aria-level={s.report ? 2 : 1} className="scan-title">
          {replay ? "Replay" : active ? "Scanning" : "Scan"}: <Plain>{inputLabel(s.input!)}</Plain>
        </div>
        <p role="status"><Plain>{statusText(s)}</Plain></p>
        {s.input?.inputType === "github_url" && <SandboxStatus repo={inputLabel(s.input)} stage={active ? "scanning" : "done"} />}
      </div>
      <div className="flex flex-wrap gap-3">
        {active && <button type="button" className="button" onClick={onStop}>Stop</button>}
        {s.report && (
          <button type="button" className="button" disabled={!s.trace} onClick={() => s.trace && download(s.trace, replay)}>
            {s.trace ? "Download trace" : active ? "Preparing trace" : "No trace available"}
          </button>
        )}
        {!active && s.status !== "complete" && <button type="button" className="button" onClick={onRetry}>Try again</button>}
        {!active && <button type="button" className="button" onClick={onReset}>New scan</button>}
      </div>
    </section>
  );
}

export function Scanner({ children }: { children: ReactNode }) {
  const [scanner] = useState(() => createScanner());
  const state = useSyncExternalStore(scanner.subscribe, scanner.getState, () => idle);
  const [replayChosen, setReplayChosen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const started = state.status !== "idle" && state.status !== "rejected";
  useEffect(() => scanner.stop, [scanner]);

  function reset() {
    scanner.reset();
    // Wait until the form is visible again before moving focus into it.
    requestAnimationFrame(() => main.current?.querySelector<HTMLElement>(".segments input:checked")?.focus());
  }

  return (
    <>
      <ModeBanner sample={false} replay={started ? isReplay(state.input) : replayChosen} cutoff={state.report?.replayCutoff} />
      {/* The landing is the hero alone; the bar returns once a scan starts. */}
      {started && (
        <GlassHeader>
          <p className="text-lg font-semibold" title="Is It Really Opensource?">IISOR</p>
          <Link href="/?sample=mixed" className="header-link">Sample reports</Link>
        </GlassHeader>
      )}
      <main ref={main} className="page-width pb-16">
        <div hidden={started} className="landing">
          <CrowdHero paused={started} composer={
            <ScanForm rejection={state.status === "rejected" ? state.message || "The scanner refused this input." : ""}
              onScan={scanner.start} onReplay={setReplayChosen} />
          }>
            {children}
          </CrowdHero>
        </div>
        {started && (
          <>
            <ScanBar state={state} onStop={scanner.stop} onReset={reset} onRetry={() => scanner.start(state.input!)} />
            {state.report ? <ReportView key={state.run} sample={false} report={state.report} events={state.events} reviews={state.reviews} /> : (
              <div className="progress">
                {isActive(state) && (
                  <ProgressiveFluxLoader value={progressOf(state)} phases={SCAN_PHASES} ariaLabel="Scan progress"
                    className="scan-loader" textClassName="text-xl sm:text-2xl" />
                )}
                <Provisional events={state.events} />
                <Activity events={state.events} />
              </div>
            )}
          </>
        )}
      </main>
    </>
  );
}
