import "./tsx.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { ReactElement } from "react";
import { loadSample } from "../../samples/index.ts";
import { simpleCard, simpleGap, simpleGroups, simpleHeadline, simpleLabel } from "../../src/components/findings/simple.ts";
import { Signal, type PackageFinding } from "../../src/lib/schemas/scan.ts";
import { findings as f, report } from "./fixtures.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { ReportView } = await import("../../src/components/findings/report-view.tsx");
const { SimpleReport } = await import("../../src/components/findings/simple-report.tsx");

const html = (element: ReactElement) => renderToStaticMarkup(element);
const text = (element: ReactElement) => html(element).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const simple = (r: ReturnType<typeof report>) => createElement(SimpleReport, { sample: true, report: r, reviews: "Off." });
const all = Object.values(f);

test("a report opens on Simple, with the switch above it", () => {
  const page = html(createElement(ReportView, { sample: true, events: [], report: report(all) }));
  assert.match(page, /<input[^>]*type="radio"[^>]*checked=""[^>]*value="simple"|<input[^>]*value="simple"[^>]*checked=""/);
  assert.ok(page.indexOf('value="developer"') < page.indexOf("<h1"));
  assert.ok(!/<table|What was covered|triage score/i.test(page));
});
test("the headline says what a reader should know first", () => {
  assert.equal(simpleHeadline(report([f.advisory, f.clean])), "1 package has a known security problem");
  assert.equal(simpleHeadline(report([f.advisory, f.advisoryLimited, f.suspicious])), "2 packages have known security problems, and 1 more needs a closer look");
  assert.equal(simpleHeadline(report([f.suspicious, f.threshold])), "2 packages need a closer look");
  assert.equal(simpleHeadline(report([f.clean, f.failed])), "Partial results: some packages could not be checked");
  assert.equal(simpleHeadline(report([f.pypi])), "Partial results: some checks did not finish");
  assert.equal(simpleHeadline(report([f.clean], 5)), "Partial results: some packages could not be checked");
  assert.equal(simpleHeadline(report([f.clean])), "No warning signs in the checks we finished");
  assert.equal(simpleHeadline(report([])), "No packages found to check");
  assert.equal(simpleHeadline({ ...report([]), incompleteReasons: ["unsupported entries: 2"] }), "We could not check this project");
});
test("each verdict has a plain label", () => {
  assert.deepEqual([f.advisory, f.suspicious, f.failed, f.below, f.clean].map(simpleLabel),
    ["Known security problem", "Needs a closer look", "Not fully checked", "Small change noticed", "No warning signs in finished checks"]);
});
test("a card says what was found, why it matters and what to do", () => {
  const known = simpleCard(f.advisory);
  assert.deepEqual(known.found, ["This version has 1 publicly reported security problem, rated high."]);
  assert.match(known.action, /2\.0\.1/);
  assert.match(known.action, /did not check/);
  const changed = simpleCard(f.suspicious);
  assert.equal(changed.found.length, 2);
  assert.match(changed.why, /can be normal/);
  const malware: PackageFinding = structuredClone(f.advisory);
  malware.vulnerabilities[0].aliases = ["MAL-2026-1"];
  assert.match(simpleCard(malware).found[0], /reported as malicious/);
  assert.match(simpleCard(malware).action, /^Do not install/);
  malware.vulnerabilities[0].aliases = [];
  malware.vulnerabilities[0].severity = "UNKNOWN";
  assert.match(simpleCard(malware).found[0], /does not say how serious/);
  assert.match(simpleCard(f.partial).why, /not enough/i);
});
test("every change has its own sentence, without internal names or raw values", () => {
  const seen = new Set<string>();
  for (const signalId of Signal.shape.signalId.options) {
    const [sentence, ...rest] = simpleCard({ ...f.suspicious, behavioralSignals: [{ ...f.suspicious.behavioralSignals[0], signalId }] }).found;
    assert.equal(rest.length, 0);
    assert.doesNotMatch(sentence, /_|TEST|undefined/);
    seen.add(sentence);
  }
  assert.equal(seen.size, Signal.shape.signalId.options.length);
});
test("only packages with something to say get a card, and the rest are counted", () => {
  const { cards, unfinished, small, quiet } = simpleGroups(all);
  assert.deepEqual(new Set(cards), new Set([f.advisory, f.advisoryLimited, f.suspicious, f.threshold, f.partial]));
  assert.deepEqual(new Set(unfinished), new Set([f.failed, f.range]));
  assert.deepEqual(new Set(small), new Set([f.below]));
  assert.deepEqual(new Set(quiet), new Set([f.clean, f.pypi]));
  const page = text(simple(report(all, 42, 34)));
  assert.match(page, /We could not reach a result for 3 packages/);
  assert.match(page, /No warning signs in the checks we finished for 2 packages\. This is not a guarantee/);
  assert.match(page, /We noticed small changes in 1 package.*did not reach our alert level/);
  assert.match(page, /1 of them had gaps in smaller checks/);
  assert.match(page, /32 more packages are not listed/);
  for (const p of all) assert.ok(page.includes(p.name), p.name);
});
test("the reason a package was not fully checked is plain", () => {
  assert.match(simpleGap(f.range), /exact version/);
  const gap = (couldNotCheck: string[], checksRun: string[] = []) => simpleGap({ ...f.failed, couldNotCheck, checksRun });
  assert.match(gap(["Advisory lookup unavailable (budget)"]), /known security problems did not finish/);
  assert.match(gap(["LOST_TRUSTED_PUBLISHING: fewer than two earlier releases to compare"], ["Advisories"]), /^No known security problem\. .*too few earlier releases/);
  assert.match(gap(["TEST gap"]), /Some checks/);
});
test("nothing on the simple page claims safety, scores a package or uses internal words", () => {
  for (const name of ["mixed", "complete", "incomplete", "empty", "replay", "replay-suspicious"] as const) {
    const { report: r } = loadSample(name);
    const page = r.packages.reduce((t, p) => t.replaceAll(p.name, ""), text(simple(r)));
    assert.doesNotMatch(page, /\b(?:safe|secure|trustworthy|clean|triage|score|threshold|advisor(?:y|ies)|provenance|MCP)\b|[A-Z]+_[A-Z]+/, name);
  }
});
test("a replay says that known problems were not looked up", () => {
  assert.match(text(simple(loadSample("replay-suspicious").report)), /did not look up known security problems/);
  assert.doesNotMatch(text(simple(report(all))), /did not look up known security problems/);
});
test("package text stays text on the simple page", () => {
  const page = html(simple(report([{ ...f.advisory, name: "<img src=x>" }])));
  assert.ok(!page.includes("<img"));
  assert.match(page, /aria-label="See technical details for &lt;img src=x&gt; 2\.0\.0"/);
});
