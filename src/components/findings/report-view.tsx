"use client";

import { type ReactNode, useSyncExternalStore } from "react";
import type { DependencyRiskReport, SSEStreamEvent } from "../../lib/schemas/scan.ts";
import { Activity, ServicesUsed } from "../scan/activity.tsx";
import { DiscoverySummary } from "../scan/discovery-summary.tsx";
import type { Reviews } from "../scan/review-store.ts";
import { FindingsTable } from "./findings-table.tsx";
import { PackageBlocks } from "./package-blocks.tsx";
import { Diff, Plain, ReportNotes } from "./parts.tsx";
import { Receipt } from "./receipt.tsx";
import { SimpleReport } from "./simple-report.tsx";
import { countsOf, outcomeNotes } from "../../lib/report/outcome.ts";
import { countsText, groups, headline, modeLabel, reasonText, summaryText, utc } from "./view.ts";

type View = "simple" | "developer";
type ReportProps = { report: DependencyRiskReport; sample: boolean; events: SSEStreamEvent[]; reviews?: Reviews | string; about?: ReactNode };

// The choice lasts while the page is open, so the next report opens the same way.
let chosen: View = "simple";
const listeners = new Set<() => void>();
function choose(view: View) {
  chosen = view;
  listeners.forEach(listener => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Both views show the same results. Switching reads nothing new. */
export function ReportView(props: ReportProps) {
  const view = useSyncExternalStore<View>(subscribe, () => chosen, () => "simple");
  return (
    <>
      <fieldset className="segments view-switch">
        <legend className="sr-only">Report view</legend>
        {(["simple", "developer"] as const).map(v => (
          <label key={v}>
            <input type="radio" name="report-view" value={v} checked={view === v} onChange={() => choose(v)} />
            {v === "simple" ? "Simple" : "Developer"}
          </label>
        ))}
      </fieldset>
      {view === "simple" ? <SimpleReport {...props} /> : <DeveloperReport {...props} />}
    </>
  );
}

export function DeveloperReport({ report: r, sample, events, reviews = "Off for sample reports.", about }: ReportProps) {
  const total = r.target.totalDependenciesScanned;
  const c = countsOf(r);
  const counts: [string, number, string?][] = [
    ["Known advisory", r.summary.knownAdvisoryPackages, "RED_KNOWN_ADVISORY"],
    ["Suspicious release", r.summary.suspiciousReleases, "ORANGE_SUSPICIOUS_RELEASE"],
    ["Incomplete", r.summary.incompletePackages],
    ["Below threshold", c.changedEntries],
    ["No signals", c.quietEntries],
  ];
  return (
    <article aria-labelledby="report-title">
      <div className="hero">
        <header className="report-header">
          <p className="text-muted"><Plain>{r.target.label}</Plain>, {utc(r.scannedAt)}</p>
          <h1 id="report-title">{headline(r)}</h1>
          <ReportNotes notes={outcomeNotes(r)} />
          <p className="mt-5 max-w-xl text-lg"><Plain>{summaryText(r)}</Plain></p>
        </header>
        <div className="hero-side">
          <Receipt report={r} />
          <PackageBlocks verdicts={groups(r.packages).flatMap(g => g.packages).map(p => p.verdict)} />
        </div>
      </div>
      {about}
      <DiscoverySummary discovery={r.target.discovery} />

      <div className="report-grid">
        <div className="min-w-0">
          <dl className="counts" aria-label="Dependency entries by verdict">
            {counts.map(([label, count, verdict]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className={count ? "verdict" : "text-muted"} data-verdict={count ? verdict : undefined}>{count}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-sm text-muted">Each dependency entry counts once, by its verdict. An entry with an alert can also have unfinished checks.</p>
          <section id="findings" tabIndex={-1} aria-labelledby="findings-title" className="mt-8">
            <h2 id="findings-title" className="text-xl font-semibold">Findings</h2>
            <p className="mb-3 text-muted">
              Showing {r.packages.length} of {total} dependency {total === 1 ? "entry" : "entries"}
              {r.packages.length > 0 && <>. {countsText(r)}</>}
            </p>
            {r.packages.length > 0 ? <FindingsTable packages={r.packages} mode={modeLabel(sample, r.isReplay)} reviews={reviews} />
              : <p>{total ? "The report lists no package details." : "The manifest has no entries to review."}</p>}
          </section>
          {r.combinedPatchDiff && (
            <section className="mt-8">
              <h2 className="mb-3 text-xl font-semibold">Illustrative changes for review</h2>
              <Diff label="Illustrative changes · review before editing">{r.combinedPatchDiff}</Diff>
            </section>
          )}
        </div>

        <aside className="coverage" aria-labelledby="coverage-title">
          <h2 id="coverage-title" className="text-xl font-semibold">What was covered</h2>
          <dl className="context-list mt-3">
            <div><dt>Dependency entries</dt><dd>{total}</dd></div>
            {r.target.coverage && Object.entries({
              Discovered: r.target.coverage.discovered, Parsed: r.target.coverage.parsed,
              "Exact versions": r.target.coverage.exact, "Checked for advisories": r.target.coverage.advisoryCompleted,
              "Partly checked": r.target.coverage.partial, "Not checked": r.target.coverage.failed,
              Unsupported: r.target.coverage.unsupported, Invalid: r.target.coverage.invalid,
              "Over entry limit": r.target.coverage.truncated,
            }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            <div><dt>Release history compared</dt><dd>{r.target.deepInspectedCount}</dd></div>
            <div><dt>Release history not compared</dt><dd>{r.target.notChecked}</dd></div>
            <div><dt>Unique packages with unfinished checks</dt><dd>{c.coreGapPackages}</dd></div>
            {c.supplementaryGapPackages > 0 && <div><dt>Unique packages missing extra evidence</dt><dd>{c.supplementaryGapPackages}</dd></div>}
          </dl>
          {r.target.notes?.map(note => <p key={note} className="mt-3 text-muted"><Plain>{note}</Plain></p>)}
          {r.incompleteReasons.length > 0 && (
            <>
              <h3 className="mt-5 font-semibold">Why this is incomplete</h3>
              <ul className="list-disc pl-5">{r.incompleteReasons.map((reason, i) => <li key={i}><Plain>{reasonText(reason)}</Plain></li>)}</ul>
            </>
          )}
          <p className="mt-5 text-muted">Release metadata gives clues, not proof. A result without alerts does not establish that a package is trustworthy.</p>
          <ServicesUsed telemetry={r.produckTelemetry} />
          <Activity events={events} />
        </aside>
      </div>
    </article>
  );
}
