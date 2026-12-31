import type { DependencyRiskReport, SSEStreamEvent } from "../../lib/schemas/scan.ts";
import { Activity, ServicesUsed } from "../scan/activity.tsx";
import type { Reviews } from "../scan/review-store.ts";
import { FindingsTable } from "./findings-table.tsx";
import { PackageBlocks } from "./package-blocks.tsx";
import { Diff, Plain } from "./parts.tsx";
import { Receipt } from "./receipt.tsx";
import { groups, headline, modeLabel, utc } from "./view.ts";

export function ReportView({ report: r, sample, events, reviews = "Off for sample reports." }: {
  report: DependencyRiskReport; sample: boolean; events: SSEStreamEvent[]; reviews?: Reviews | string;
}) {
  const total = r.target.totalDependenciesScanned;
  const counts: [string, number, string?][] = [
    ["Known advisory", r.summary.knownAdvisoryPackages, "RED_KNOWN_ADVISORY"],
    ["Suspicious release", r.summary.suspiciousReleases, "ORANGE_SUSPICIOUS_RELEASE"],
    ["Incomplete", r.summary.incompletePackages],
    ["Below threshold", r.summary.noSignalPackages],
  ];
  return (
    <article aria-labelledby="report-title">
      <div className="hero">
        <header className="report-header">
          <p className="text-muted"><Plain>{r.target.label}</Plain>, {utc(r.scannedAt)}</p>
          <h1 id="report-title">{headline(r)}</h1>
          <p className="mt-5 max-w-xl text-lg"><Plain>{r.summary.brief}</Plain></p>
        </header>
        <div className="hero-side">
          <Receipt report={r} />
          <PackageBlocks verdicts={groups(r.packages).flatMap(g => g.packages).map(p => p.verdict)} />
        </div>
      </div>

      <div className="report-grid">
        <div className="min-w-0">
          <dl className="counts" aria-label="Packages by verdict">
            {counts.map(([label, count, verdict]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className={count ? "verdict" : "text-muted"} data-verdict={count ? verdict : undefined}>{count}</dd>
              </div>
            ))}
          </dl>
          <section id="findings" tabIndex={-1} aria-labelledby="findings-title" className="mt-8">
            <h2 id="findings-title" className="text-xl font-semibold">Findings</h2>
            <p className="mb-3 text-muted">Showing {r.packages.length} of {total} {total === 1 ? "dependency" : "dependencies"}</p>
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
            <div><dt>Dependencies scanned</dt><dd>{total}</dd></div>
            {r.target.coverage && Object.entries({
              Discovered: r.target.coverage.discovered, Parsed: r.target.coverage.parsed,
              "Exact versions": r.target.coverage.exact, "Advisories completed": r.target.coverage.advisoryCompleted,
              "Partial checks": r.target.coverage.partial, "Checks unavailable": r.target.coverage.failed,
              Unsupported: r.target.coverage.unsupported, Invalid: r.target.coverage.invalid,
              "Over entry limit": r.target.coverage.truncated,
            }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            <div><dt>Deep-checked</dt><dd>{r.target.deepInspectedCount}</dd></div>
            <div><dt>Not deep-checked</dt><dd>{r.target.notChecked}</dd></div>
          </dl>
          {r.incompleteReasons.length > 0 && (
            <>
              <h3 className="mt-5 font-semibold">Why this is incomplete</h3>
              <ul className="list-disc pl-5">{r.incompleteReasons.map((reason, i) => <li key={i}><Plain>{reason}</Plain></li>)}</ul>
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
