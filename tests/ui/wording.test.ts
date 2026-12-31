import assert from "node:assert/strict";
import test from "node:test";
import { loadSample } from "../../samples/index.ts";
import { gapList, groups, headline, mainGap, reasonText, summaryText } from "../../src/components/findings/view.ts";
import { DependencyRiskReport, PackageFinding } from "../../src/lib/schemas/scan.ts";
import { findings as f, report } from "./fixtures.ts";

const npmGaps = ["LOST_TRUSTED_PUBLISHING: release metadata unavailable", "PATCH_BURST: release metadata unavailable", "Deep review limit reached"];
const make = (name: string, changes: Partial<PackageFinding>) => PackageFinding.parse({ ...f.range, name, currentVersion: "1.0.0",
  declaredRange: null, versionSource: "lock", verdict: "GREY_INCOMPLETE", checkCoverage: "limited", ...changes });
const advisoriesOnly = make("npm-advisories-only", { checksRun: ["Advisories"], couldNotCheck: npmGaps });
const python = make("python", { ecosystem: "PyPI", checksRun: ["Advisories", "Release comparison"],
  couldNotCheck: ["LOST_TRUSTED_PUBLISHING: trusted publishing or provenance unknown for 10 earlier release(s)",
    "PyPI does not show who uploaded a release or its source commit"] });
const unchecked = make("unchecked", { checkCoverage: "failed", checksRun: [],
  couldNotCheck: [...npmGaps, "Advisory lookup unavailable (budget)"] });
function live(packages: PackageFinding[], deep: number) {
  const base = report(packages, packages.length, packages.length - deep);
  const advised = packages.filter(p => p.checksRun.includes("Advisories")).length;
  return DependencyRiskReport.parse({ ...base, target: { ...base.target, deepInspectedCount: deep, notChecked: packages.length - deep,
    coverage: { discovered: packages.length, parsed: packages.length, exact: packages.length, advisoryCompleted: advised,
      partial: packages.filter(p => p.checkCoverage === "limited").length,
      failed: packages.filter(p => p.checkCoverage === "failed").length, unsupported: 0, invalid: 0, truncated: 0 } } });
}

test("internal signal codes never reach the reader", () => {
  for (const p of [advisoriesOnly, python, unchecked])
    for (const text of [mainGap(p), ...gapList(p)]) assert.doesNotMatch(text, /[A-Z]+_[A-Z]+|\(budget\)/, text);
});
test("a missing release record is one gap with its reason, not one for each check", () => {
  assert.deepEqual(gapList(advisoriesOnly), ["Release history not compared. This scan had reached its limit for comparisons."]);
});
test("the main gap says what happened", () => {
  assert.match(mainGap(python), /^PyPI does not show who uploaded/);
  assert.match(mainGap(unchecked), /^Known advisories not checked/);
  assert.match(mainGap(advisoriesOnly), /^Release history not compared/);
});
test("packages cleared of known advisories are separate from unchecked ones", () => {
  assert.deepEqual(groups([advisoriesOnly, unchecked]).map(g => [g.label, g.packages.map(p => p.name)]), [
    ["Incomplete", ["unchecked"]], ["No known advisories, release check incomplete", ["npm-advisories-only"]]]);
});
test("a partly failed advisory lookup is not listed as cleared", () => {
  const partial = make("partial", { checksRun: ["Advisories"], couldNotCheck: ["Advisory lookup unavailable (timeout) after page 1"] });
  assert.equal(groups([partial])[0].label, "Incomplete");
});
test("the headline claims only what was checked", () => {
  assert.equal(headline(live([python], 1)), "No advisories found in the releases checked");
  assert.equal(headline(live([python, unchecked], 1)), "Partial results: some dependencies could not be checked");
  assert.equal(headline(live([python, f.advisory], 1)), "1 package needs review");
  for (const skipped of ["truncated", "invalid"] as const) {
    const report = live([python], 1);
    report.target.coverage![skipped] = 10;
    assert.equal(headline(report), "Partial results: some dependencies could not be checked");
  }
});
test("the summary gives plain numbers", () => {
  assert.equal(summaryText(live([python], 1)), "1 of 1 resolved release checked for known advisories. Release history compared for 1. " +
    "1 package has no final verdict because some checks did not finish.");
  assert.equal(summaryText(live([advisoriesOnly, unchecked], 0)), "1 of 2 resolved releases checked for known advisories. " +
    "Release history compared for 0. 2 packages have no final verdict because some checks did not finish.");
});
test("replays and samples keep their own summary", () => {
  const replay = loadSample("replay").report;
  assert.equal(summaryText(replay), replay.summary.brief);
});
test("report reasons are sentences", () => {
  assert.equal(reasonText("Entries without deep review: 106"), "Release history not compared for 106 entries");
  assert.equal(reasonText("Missing essential checks: 1"), "No final verdict for 1 entry");
  assert.equal(reasonText("Attempt budget exhausted"), "The scan reached its call limit");
  assert.equal(reasonText("unsupported entries: 2"), "2 entries do not come from a public registry");
  assert.equal(reasonText("package-lock.json could not be read"), "package-lock.json could not be read");
});
