import "./tsx.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { ReactElement } from "react";
import { loadSample } from "../../samples/index.ts";
import { simpleHeadline, simpleNotes } from "../../src/components/findings/simple.ts";
import { headline } from "../../src/components/findings/view.ts";
import { countsOf, outcomeNotes, outcomeOf } from "../../src/lib/report/outcome.ts";
import { DependencyRiskReport, PackageFinding } from "../../src/lib/schemas/scan.ts";
import { findings as f, report } from "./fixtures.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { DeveloperReport } = await import("../../src/components/findings/report-view.tsx");
const { SimpleReport } = await import("../../src/components/findings/simple-report.tsx");
const { receiptOf } = await import("../../src/components/findings/receipt.tsx");
const text = (element: ReactElement) => renderToStaticMarkup(element).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const both = ["Advisories", "Release comparison"];
const make = (from: PackageFinding, changes: Partial<PackageFinding> = {}) =>
  PackageFinding.parse({ ...from, checksRun: both, advisoryCoverage: "full", ...changes });
/** A live report whose totals reconcile, as the pipeline builds it. */
function live(packages: PackageFinding[], extra: { unsupported?: number; invalid?: number; truncated?: number; reasons?: string[] } = {}) {
  const { unsupported = 0, invalid = 0, truncated = 0, reasons = [] } = extra;
  const base = report(packages);
  return DependencyRiskReport.parse({ ...base, incompleteReasons: reasons, target: { ...base.target, deepInspectedCount: packages.length, notChecked: 0,
    coverage: { discovered: packages.length + unsupported + invalid + truncated, parsed: packages.length + truncated,
      exact: packages.filter(p => p.currentVersion !== null).length,
      advisoryCompleted: packages.filter(p => p.advisoryCoverage === "full" && p.currentVersion !== null).length,
      partial: packages.filter(p => p.checkCoverage === "limited").length,
      failed: packages.filter(p => p.checkCoverage === "failed").length, unsupported, invalid, truncated } } });
}
function replay(packages: PackageFinding[]) {
  return DependencyRiskReport.parse({ ...report(packages.map(p => PackageFinding.parse({ ...p, advisoryCoverage: undefined,
    checksRun: ["REPLAY cutoff 2026-03-31T00:00:00Z", "Advisory checks disabled", "Offline comparison"] }))),
    isReplay: true, replayCutoff: "2026-03-31T00:00:00Z" });
}
const changed = make(f.below, { name: "changed", behavioralSignals: [{ ...f.below.behavioralSignals[0], signalId: "PUBLISHER_CHANGED" }] });
const quiet = make(f.clean, { name: "quiet" });

/** Everything a person can read about one report. */
const surfaces = (r: DependencyRiskReport) => [
  headline(r), simpleHeadline(r), receiptOf(r, true).stamp, receiptOf(r, false).stamp, receiptOf(r, true).message, receiptOf(r, false).message,
  text(createElement(SimpleReport, { sample: false, report: r })), text(createElement(DeveloperReport, { sample: false, report: r, events: [] })),
];

test("a sub-threshold change beside an unreadable file is never reported as nothing found", () => {
  const r = live([changed], { unsupported: 1, reasons: ["unsupported entries: 1", "requirements.txt could not be read"] });
  assert.deepEqual([outcomeOf(r).state, outcomeOf(r).coverage], ["below_threshold", "partial"]);
  assert.equal(headline(r), "Changes observed below the alert threshold");
  assert.match(outcomeNotes(r).join(" "), /Partial results: some dependencies could not be checked/);
  assert.match(simpleHeadline(r), /changes?.*below our alert level/i);
  assert.match(simpleNotes(r).join(" "), /Partial results: some packages could not be checked/);
  for (const shown of surfaces(r)) assert.doesNotMatch(shown, /nothing found|no known (?:advisories|security problems)|no signals found/i);
  assert.notEqual(receiptOf(r, true).verdict, "clear");
});
test("each combination has one state, with findings and coverage kept apart", () => {
  const partial = { unsupported: 1, reasons: ["unsupported entries: 1"] };
  const cases: [string, DependencyRiskReport, string, string, RegExp][] = [
    ["advisory, complete", live([make(f.advisory)]), "known_advisories", "complete", /1 package needs review/],
    ["advisory, partial", live([make(f.advisory)], partial), "known_advisories", "partial", /1 package needs review/],
    ["suspicious, partial", live([make(f.suspicious)], partial), "suspicious_changes", "partial", /1 package needs review/],
    ["change, complete", live([changed, quiet]), "below_threshold", "complete", /below the alert threshold/],
    ["quiet, complete", live([quiet]), "no_signals", "complete", /^No signals found in completed checks$/],
    ["quiet, dependencies left out", live([quiet], partial), "partial", "partial", /^Partial results: some dependencies could not be checked$/],
    ["quiet, release gap only", live([make(f.pypi)]), "no_advisories", "partial", /^No advisories found in the releases checked$/],
    ["advisory lookup failed", live([quiet, make(f.pypi, { advisoryCoverage: "failed", checksRun: ["Release comparison"], couldNotCheck: ["Advisory lookup unavailable"] })]),
      "partial", "partial", /^Partial results: some checks did not finish$/],
    ["nothing completed", live([make(f.failed, { checksRun: [], advisoryCoverage: "failed" })]), "insufficient", "none", /^Insufficient evidence/],
    ["only ranges", live([make(f.range, { checksRun: [], advisoryCoverage: "failed" })]), "insufficient", "none", /^Insufficient evidence/],
    ["nothing readable", live([], { invalid: 2, reasons: ["invalid entries: 2"] }), "insufficient", "none", /^Insufficient evidence/],
    ["no dependencies", live([]), "empty", "complete", /^No dependencies found$/],
    ["replay, change", replay([f.below]), "below_threshold", "partial", /below the alert threshold/],
    ["replay, quiet", replay([f.clean]), "no_signals", "partial", /^No signals found in completed checks$/],
  ];
  for (const [name, r, state, coverage, title] of cases) {
    assert.deepEqual([outcomeOf(r).state, outcomeOf(r).coverage], [state, coverage], name);
    assert.match(headline(r), title, name);
  }
});
test("a finding never hides missing coverage, and missing coverage never hides a finding", () => {
  const r = live([make(f.advisory), changed], { truncated: 3, reasons: ["truncated entries: 3"] });
  const notes = outcomeNotes(r).join(" ");
  assert.match(notes, /Partial results/);
  assert.match(notes, /1 more package changed below the alert threshold/);
  for (const view of surfaces(r).slice(-2)) assert.match(view, /Partial results/);
  assert.match(receiptOf(r, false).message, /Partial results/);
});
test("a replay says that advisory checks were unavailable", () => {
  for (const r of [replay([f.clean]), replay([f.suspicious]), loadSample("replay-suspicious").report]) {
    assert.equal(outcomeOf(r).advisoryChecks, "disabled");
    assert.match(outcomeNotes(r).join(" "), /Advisory checks were unavailable in this reconstruction/);
    assert.match(simpleNotes(r).join(" "), /did not look up known security problems/);
    assert.notEqual(receiptOf(r, true).verdict, "clear");
  }
});
test("no state on any surface claims safety", () => {
  for (const r of [live([quiet]), live([changed]), live([make(f.pypi)]), live([]), replay([f.clean])])
    for (const shown of surfaces(r)) assert.doesNotMatch(shown, /\b(?:safe|verified safe|secure|risk-free|nothing found)\b/i);
});
test("counts separate packages, releases and entries", () => {
  const py = (name: string, declaration: string) => make(f.clean, { ecosystem: "PyPI", name, currentVersion: "1.0.0", declaration });
  const r = live([
    make(f.advisory, { name: "@scope/a", currentVersion: "1.0.0" }), make(f.advisory, { name: "@scope/a", currentVersion: "2.0.0" }),
    make(f.advisory, { name: "a", currentVersion: "1.0.0" }),
    py("demo-lib", 'demo-lib==1.0.0 ; python_version < "3.9"'), py("demo-lib", 'demo-lib==1.0.0 ; python_version >= "3.9"'), py("Demo_Lib", "Demo_Lib==1.0.0"),
    make(f.clean, { name: "demo-lib", currentVersion: "1.0.0" }), make(f.range, { name: "a", checksRun: [], advisoryCoverage: "failed" }),
  ], { unsupported: 2, reasons: ["unsupported entries: 2"] });
  assert.deepEqual(countsOf(r), { entries: 8, uniquePackages: 4, resolvedReleases: 5, unresolvedEntries: 1, unsupportedEntries: 2,
    checkedReleases: 5, comparedReleases: 5, affectedReleases: 3, affectedPackages: 2, incompletePackages: 1,
    undecidedPackages: 1, coreGapPackages: 1, affectedCoreGapPackages: 1, coreCheckedPackages: 3, supplementaryGapPackages: 0,
    disabledCheckPackages: 0, advisoryMatches: 3, changedEntries: 0, quietEntries: 4 });
  assert.equal(headline(r), "2 packages need review");
  assert.equal(simpleHeadline(r), "2 packages have known security problems");
});
