"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ProduckTraceExport, SSEStreamEvent } from "../../lib/schemas/scan.ts";
import { Brand } from "../brand/logo.tsx";
import { GlassHeader } from "../findings/glass-header.tsx";
import { ModeBanner } from "../findings/mode-banner.tsx";
import { CrowdHero } from "../hero/crowd-hero.tsx";
import { Plain } from "../findings/parts.tsx";
import { ReportView } from "../findings/report-view.tsx";
import { About, useAbout } from "./about.tsx";
import { problemFrom, resetAtFrom } from "../../lib/report/repository-problem.ts";
import { ProgressiveFluxLoader } from "../ui/progressive-flux-loader.tsx";
import { SandboxStatus } from "./sandbox-status.tsx";
import { Activity } from "./activity.tsx";
import { progressOf, scanPhases } from "./progress.ts";
import { inputLabel, isReplay, type Fields, type InputMode } from "./request.ts";
import { RepositoryHelp } from "./repository-help.tsx";
import { ScanForm, type ScanFormHandle } from "./scan-form.tsx";
import { createScanner, idle, isActive, type ScanState } from "./scanner-store.ts";
import { statusText, traceFilename } from "./status.ts";

function download(trace: ProduckTraceExport, replay: boolean) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(trace, null, 2)], { type: "application/json" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: traceFilename(trace, replay) });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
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

export function Scanner({ children, below }: { children: ReactNode; below?: ReactNode }) {
  const [scanner] = useState(() => createScanner());
  const state = useSyncExternalStore(scanner.subscribe, scanner.getState, () => idle);
  const [replayChosen, setReplayChosen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const form = useRef<ScanFormHandle>(null);
  const started = state.status !== "idle" && state.status !== "rejected";
  useEffect(() => scanner.stop, [scanner]);
  const githubUrl = started && state.input?.inputType === "github_url" ? state.input.githubUrl : null;
  const aboutState = useAbout(githubUrl, state.run);
  const about = githubUrl && <About state={aboutState} />;

  function reset() {
    scanner.reset();
    // Wait until the form is visible again before moving focus into it.
    requestAnimationFrame(() => main.current?.querySelector<HTMLElement>(".segments input:checked")?.focus());
  }

  function leaveFor(mode: InputMode, patch?: Partial<Fields>) {
    scanner.reset();
    requestAnimationFrame(() => form.current?.show(mode, patch));
  }
  const problem = state.status === "fatal" ? problemFrom(state.message) : undefined;

  return (
    <>
      <ModeBanner sample={false} replay={started ? isReplay(state.input) : replayChosen} cutoff={state.report?.replayCutoff} />
      {/* The landing is the hero alone; the bar returns once a scan starts. */}
      {started && (
        <GlassHeader>
          <Brand />
          <Link href="/?sample=mixed" className="header-link">Sample reports</Link>
        </GlassHeader>
      )}
      <main ref={main} className="page-width pb-16">
        <div hidden={started} className="landing">
          <CrowdHero paused={started} composer={
            <ScanForm ref={form} rejection={state.status === "rejected" ? state.message || "The scanner refused this input." : ""}
              onScan={scanner.start} onReplay={setReplayChosen} />
          }>
            {children}
          </CrowdHero>
          {below}
        </div>
        {started && (
          <>
            <ScanBar state={state} onStop={scanner.stop} onReset={reset} onRetry={() => scanner.start(state.input!)} />
            {state.report ? <ReportView key={state.run} sample={false} report={state.report} events={state.events} reviews={state.reviews} about={about} /> : (
              <>
                {problem && <RepositoryHelp problem={problem} resetAt={resetAtFrom(state.message)} onChoose={leaveFor}
                  preset={!(state.input?.inputType === "preset" && state.input.presetId === "preset-live-repo")} />}
                {about}
                <div className="progress">
                  {isActive(state) && (
                    <ProgressiveFluxLoader value={progressOf(state)} phases={scanPhases} ariaLabel="Scan progress"
                      className="scan-loader max-w-none!" textClassName="text-xl sm:text-2xl" />
                  )}
                  <Provisional events={state.events} />
                  <Activity events={state.events} ended={!isActive(state)} />
                </div>
              </>
            )}
          </>
        )}
      </main>
    </>
  );
}
