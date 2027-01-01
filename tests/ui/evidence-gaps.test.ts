import "./tsx.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { ReactElement } from "react";
import { coverageLabel, countsText, versionLabel } from "../../src/components/findings/view.ts";
import { countsOf, outcomeNotes, outcomeOf } from "../../src/lib/report/outcome.ts";
import { DependencyRiskReport, PackageFinding } from "../../src/lib/schemas/scan.ts";
import { findings as f, report } from "./fixtures.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { DeveloperReport } = await import("../../src/components/findings/report-view.tsx");
const { SimpleReport } = await import("../../src/components/findings/simple-report.tsx");
const { Receipt } = await import("../../src/components/findings/receipt.tsx");
const text = (element: ReactElement) => renderToStaticMarkup(element).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const views = (r: DependencyRiskReport) => ({
  developer: text(createElement(DeveloperReport, { sample: false, report: r, events: [] })),
  simple: text(createElement(SimpleReport, { sample: false, report: r })),
  receipt: text(createElement(Receipt, { report: r })), simpleReceipt: text(createElement(Receipt, { report: r, simple: true })),
});

const make = (from: PackageFinding, changes: Partial<PackageFinding> = {}) => PackageFinding.parse({ ...from,
  checksRun: ["Advisories", "Release comparison"], advisoryCoverage: "full", comparisonCoverage: from.checkCoverage === "full" ? "full" : "limited", ...changes });
const gap502 = "GitHub repository unavailable (provider error, HTTP 502).";
const without = (p: PackageFinding) => make(p, { repoMetadata: { ...p.repoMetadata, isArchived: null, repositoryGap: gap502 } });
const live = (packages: PackageFinding[]) => DependencyRiskReport.parse(report(packages));
const pick = (r: DependencyRiskReport) => {
  const c = countsOf(r);
  return { review: c.affectedPackages, undecided: c.undecidedPackages, core: c.coreGapPackages, extra: c.supplementaryGapPackages, done: c.coreCheckedPackages };
};
const noHistory = make(f.advisory, { name: "red-limited", checkCoverage: "limited", comparisonCoverage: "failed", checksRun: ["Advisories"],
  couldNotCheck: ["Release metadata unavailable"] });

test("review, verdict, core checks and extra evidence are counted apart", () => {
  const noAdvisories = make(f.partial, { name: "grey", advisoryCoverage: "failed", comparisonCoverage: "full", checksRun: ["Release comparison"],
    couldNotCheck: ["Advisory lookup unavailable"] });
  const cases: [string, PackageFinding[], ReturnType<typeof pick>][] = [
    ["advisory without a release comparison", [noHistory], { review: 1, undecided: 0, core: 1, extra: 0, done: 0 }],
    ["suspicious release, extra evidence missing", [without(f.suspicious)], { review: 1, undecided: 0, core: 0, extra: 1, done: 1 }],
    ["quiet release, extra evidence missing", [without(f.clean)], { review: 0, undecided: 0, core: 0, extra: 1, done: 1 }],
    ["comparison without an advisory lookup", [noAdvisories], { review: 0, undecided: 1, core: 1, extra: 0, done: 0 }],
    ["advisory found, GitHub down", [without(f.advisory)], { review: 1, undecided: 0, core: 0, extra: 1, done: 1 }],
    ["everything completed", [make(f.clean)], { review: 0, undecided: 0, core: 0, extra: 0, done: 1 }],
    ["nothing completed", [make(f.failed, { checksRun: [], advisoryCoverage: "failed", comparisonCoverage: "failed" })], { review: 0, undecided: 1, core: 1, extra: 0, done: 0 }],
    // One package counts once, and one unfinished release is enough.
    ["two releases of one package", [make(f.advisory, { currentVersion: "1.0.0" }), make(noHistory, { name: "advisory-full" })],
      { review: 1, undecided: 0, core: 1, extra: 0, done: 0 }],
  ];
  for (const [name, packages, expected] of cases) assert.deepEqual(pick(live(packages)), expected, name);
  assert.equal(countsOf(live([noHistory])).incompletePackages, 0, "the older field keeps its meaning");
});
test("a package that needs review never hides its unfinished checks", () => {
  const r = live([noHistory]);
  assert.match(outcomeNotes(r).join(" "), /1 package that needs review also has unfinished checks/);
  const v = views(r);
  assert.match(v.receipt, /Unfinished checks 1/);
  assert.match(v.simpleReceipt, /Not fully checked 1/);
  assert.match(v.developer, /needs review also has unfinished checks/);
  assert.match(v.simple, /Some other checks of this package did not finish/);
});
test("a failed extra lookup is visible, scoped to its package, and changes no result", () => {
  const r = live([without(f.advisory), make(f.clean)]);
  assert.equal(outcomeOf(r).coverage, "complete");
  assert.match(outcomeNotes(r).join(" "), /Extra evidence could not be retrieved for 1 package\. This does not change any verdict\./);
  assert.equal(coverageLabel(r.packages[0]), "Core checks completed");
  const v = views(r);
  assert.match(v.developer, /provider error, HTTP 502/);
  assert.equal(v.developer.match(/provider error, HTTP 502/g)!.length, 1, "only on the package it affects");
  assert.match(v.receipt, /Extra evidence missing 1/);
  assert.match(v.simple, /Extra details could not be fetched for 1 package/);
  assert.doesNotMatch(v.developer, /[^e] Checks completed/);
  assert.doesNotMatch(views(live([make(f.clean)])).receipt, /Extra evidence/);
});
test("a check that a replay leaves out is not a failure", () => {
  const p = make(f.clean, { advisoryCoverage: undefined, checksRun: ["REPLAY cutoff 2026-03-31T00:00:00Z", "Advisory checks disabled", "Offline comparison"] });
  const r = DependencyRiskReport.parse({ ...report([p]), isReplay: true, replayCutoff: "2026-03-31T00:00:00Z" });
  assert.deepEqual(pick(r), { review: 0, undecided: 0, core: 0, extra: 0, done: 1 });
  assert.equal(countsOf(r).disabledCheckPackages, 1);
  assert.equal(coverageLabel(r.packages[0]), "Release checks completed");
});
test("no change and a small change are counted apart, in entries", () => {
  const small = make(f.below, { name: "small", behavioralSignals: [{ ...f.below.behavioralSignals[0], signalId: "PUBLISHER_CHANGED" }] });
  const r = live([make(f.clean, { name: "quiet" }), small, make(f.clean, { name: "small", currentVersion: "1.0.0" }), make(f.advisory)]);
  assert.deepEqual([countsOf(r).changedEntries, countsOf(r).quietEntries], [1, 2]);
  assert.match(views(r).developer, /Known advisory 1 Suspicious release 0 Incomplete 0 Below threshold 1 No signals 2 /);
  const py = (declaration: string) => make(f.clean, { ecosystem: "PyPI", name: "lib", currentVersion: "1.0.0", declaration });
  const conditional = live([py('lib==1.0.0; python_version < "3.9"'), py('lib==1.0.0; python_version >= "3.9"')]);
  assert.deepEqual([countsOf(conditional).quietEntries, countsOf(conditional).uniquePackages], [2, 1]);
});
test("advisory matches count once for each release", () => {
  const twice = make(f.advisory, { vulnerabilities: [f.advisory.vulnerabilities[0], { ...f.advisory.vulnerabilities[0], id: "TEST-2026-9" }] });
  const r = live([make(twice, { currentVersion: "1.0.0" }), make(twice, { currentVersion: "2.0.0" }), make(twice, { currentVersion: "2.0.0", declaration: "same release" })]);
  assert.equal(countsOf(r).advisoryMatches, 4);
  assert.match(countsText(r), /4 advisory matches/);
  assert.doesNotMatch(countsText(live([make(f.clean)])), /advisory/);
});
test("a declared version that the lockfile contradicts is labelled as declared only", () => {
  const p = make(f.clean, { name: "demo", currentVersion: "1.0.0", checkCoverage: "limited",
    couldNotCheck: ["Version conflict between declaration and lockfile. The declared version is listed, but the lockfile does not install it. Review both files."] });
  assert.match(versionLabel(p), /\(declared, not in the lockfile\)$/);
  assert.match(views(live([p])).simple, /1\.0\.0 \(asked for, but another version is locked\)/);
  assert.doesNotMatch(versionLabel(make(f.clean)), /declared/);
});
test("a skipped lookup is one short line in the table", () => {
  const p = make(f.clean, { repoMetadata: { ...f.clean.repoMetadata, isArchived: null,
    repositoryGap: "GitHub repository not checked, because earlier repository lookups in this scan failed." } });
  const { developer } = views(live([p]));
  assert.match(developer, /GitHub repository not checked\./);
  assert.doesNotMatch(developer, /because earlier/);
});
test("the evidence panel gives the full reason once, beside coverage", async () => {
  const { Evidence } = await import("../../src/components/findings/evidence.tsx");
  const page = text(createElement(Evidence, { finding: without(f.advisory), titleId: "t" }));
  assert.match(page, /Extra evidence not retrieved This does not change the verdict or score\. GitHub repository unavailable \(provider error, HTTP 502\)\./);
  assert.equal(page.match(/HTTP 502/g)!.length, 1);
});
