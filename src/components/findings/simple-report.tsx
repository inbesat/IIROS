"use client";

import type { ReactNode } from "react";
import { packageKey } from "../../lib/schemas/ports.ts";
import type { DependencyRiskReport, PackageFinding } from "../../lib/schemas/scan.ts";
import type { Reviews } from "../scan/review-store.ts";
import { DiscoverySummary } from "../scan/discovery-summary.tsx";
import { type OpenEvidence, useEvidenceDrawer } from "./evidence-drawer.tsx";
import { PackageBlocks } from "./package-blocks.tsx";
import { countsOf, uniquePackages } from "../../lib/report/outcome.ts";
import { Plain, ReportNotes } from "./parts.tsx";
import { Receipt } from "./receipt.tsx";
import { simpleCard, simpleGap, simpleGroups, simpleHeadline, simpleLabel, simpleNotes } from "./simple.ts";
import { contradicted, groups, modeLabel, plural, reasonText, utc, visibleText } from "./view.ts";

const keyOf = (p: PackageFinding) => packageKey({ ...p, version: p.currentVersion });
const version = (p: PackageFinding) => (p.currentVersion ?? "no exact version") + (contradicted(p) ? " (asked for, but another version is locked)" : "");

function Card({ finding: p, open }: { finding: PackageFinding; open: OpenEvidence }) {
  const { found, why, action } = simpleCard(p);
  return (
    <li className="simple-item">
      <p className="verdict" data-verdict={p.verdict}>{simpleLabel(p)}</p>
      <h3 className="text-xl font-semibold"><Plain>{p.name}</Plain> <span className="font-normal text-muted"><Plain>{version(p)}</Plain></span></h3>
      <dl className="simple-parts">
        <div><dt>What we found</dt><dd className="space-y-2">{found.map(text => <p key={text}>{text}</p>)}</dd></div>
        <div><dt>Why it matters</dt><dd>{why}</dd></div>
        <div><dt>What to do</dt><dd><Plain>{action}</Plain></dd></div>
      </dl>
      {p.checkCoverage !== "full" && p.verdict !== "GREY_INCOMPLETE" && <p className="mb-3 text-muted">Some other checks of this package did not finish.</p>}
      <button type="button" className="button" aria-haspopup="dialog"
        aria-label={visibleText(`See technical details for ${p.name} ${version(p)}`)} onClick={event => open(p, event.currentTarget)}>
        See technical details
      </button>
    </li>
  );
}

function PackageList({ label, packages, note }: { label: string; packages: PackageFinding[]; note?: (p: PackageFinding) => string }) {
  if (!packages.length) return null;
  return (
    <details className="simple-list">
      <summary>{label}</summary>
      <ul>
        {packages.map(p => (
          <li key={keyOf(p)}>
            <strong><Plain>{p.name}</Plain></strong> <span className="text-muted"><Plain>{version(p)}</Plain></span>
            {note && <p>{note(p)}</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}

// The report counts these packages itself, in plainer words.
const counted = /^(?:Entries without deep review|Missing essential checks): \d+$/;

export function SimpleReport({ report: r, sample, reviews = "Off for sample reports.", about }: {
  report: DependencyRiskReport; sample: boolean; reviews?: Reviews | string; about?: ReactNode;
}) {
  const { open, drawer } = useEvidenceDrawer(modeLabel(sample, r.isReplay), reviews);
  const { cards, unfinished, small, quiet } = simpleGroups(r.packages);
  const gaps = uniquePackages(quiet.filter(p => p.checkCoverage !== "full"));
  const counts = countsOf(r);
  const incomplete = counts.incompletePackages;
  const missing = r.target.totalDependenciesScanned - r.packages.length;
  const reasons = r.incompleteReasons.filter(reason => !counted.test(reason));
  return (
    <article aria-labelledby="report-title">
      <div className="hero">
        <header className="report-header">
          <p className="text-muted"><Plain>{r.target.label}</Plain>, {utc(r.scannedAt)}</p>
          <h1 id="report-title">{simpleHeadline(r)}</h1>
          <ReportNotes notes={simpleNotes(r)} />
          {r.packages.length > 0 && (
            <p className="mt-5 max-w-xl text-lg">
              We looked at {plural(counts.uniquePackages, "package")} this project uses
              {counts.resolvedReleases > counts.uniquePackages && <>, in {counts.resolvedReleases} different versions</>}.
            </p>
          )}
        </header>
        <div className="hero-side">
          <Receipt report={r} simple />
          <PackageBlocks verdicts={groups(r.packages).flatMap(g => g.packages).map(p => p.verdict)} />
        </div>
      </div>
      {about}
      <DiscoverySummary discovery={r.target.discovery} />
      <section id="findings" tabIndex={-1} aria-label="Findings" className="mt-8 max-w-6xl">
        {cards.length > 0 && (
          <>
            <h2 className="mb-3 text-xl font-semibold">What needs attention</h2>
            <ul>{cards.map(p => <Card key={keyOf(p)} finding={p} open={open} />)}</ul>
          </>
        )}
        {(incomplete > 0 || missing > 0 || reasons.length > 0) && (
          <section className="simple-item" aria-labelledby="unfinished-title">
            <h2 id="unfinished-title" className="text-xl font-semibold">
              {incomplete ? `We could not reach a result for ${plural(incomplete, "package")}` : "What this scan left out"}
            </h2>
            {incomplete > 0 && <p className="mt-1">That does not mean something is wrong. It means we cannot tell.</p>}
            {missing > 0 && <p className="mt-1">{missing} more {missing === 1 ? "package is" : "packages are"} not listed in this report.</p>}
            {reasons.length > 0 && <ul className="mt-2 list-disc pl-5">{reasons.map(reason => <li key={reason}><Plain>{reasonText(reason)}</Plain></li>)}</ul>}
            <PackageList label="Show these packages" packages={unfinished} note={simpleGap} />
          </section>
        )}
        {small.length > 0 && (
          <section className="simple-item" aria-labelledby="small-title">
            <h2 id="small-title" className="text-xl font-semibold">We noticed small changes in {plural(uniquePackages(small), "package")}</h2>
            <p className="mt-1">They did not reach our alert level. Changes like these are often normal, but look at them before you update.</p>
            <PackageList label="Show these packages" packages={small} note={p => simpleCard(p).found.join(" ")} />
          </section>
        )}
        {quiet.length > 0 && (
          <section className="simple-item" aria-labelledby="quiet-title">
            <h2 id="quiet-title" className="text-xl font-semibold">No warning signs in the checks we finished for {plural(uniquePackages(quiet), "package")}. This is not a guarantee.</h2>
            {gaps > 0 && <p className="mt-1">{gaps} of them had gaps in smaller checks.</p>}
            <PackageList label="Show these packages" packages={quiet} />
          </section>
        )}
        {!r.packages.length && !reasons.length && <p>The file lists no packages.</p>}
        {r.target.notes?.map(note => <p key={note} className="simple-item text-muted"><Plain>{note}</Plain></p>)}
        <p className="simple-item text-muted">Choose Developer at the top to see every check, source and service call.</p>
      </section>
      {drawer}
    </article>
  );
}
