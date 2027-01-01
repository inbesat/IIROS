import assert from "node:assert/strict";
import test from "node:test";
import { loadSample } from "../../samples/index.ts";
import {
  blockGrid, coverageLabel, groups, headline, modeLabel, safeLink, scoreLabel, topSignal, utc, verdictLabel, versionLabel, visibleText,
} from "../../src/components/findings/view.ts";
import { findings as f, report } from "./fixtures.ts";

test("zero, below threshold and incomplete read differently", () => {
  assert.equal(verdictLabel(f.clean), "No signals found");
  assert.equal(verdictLabel(f.below), "Below alert threshold");
  assert.equal(verdictLabel(f.range), "Incomplete");
  assert.equal(verdictLabel(f.advisory), "Known advisory");
  assert.equal(verdictLabel(f.threshold), "Suspicious release");
});

test("scores are never shown as zero or as a probability", () => {
  assert.equal(scoreLabel(f.clean), null);
  assert.equal(scoreLabel(f.advisory), null);
  assert.equal(scoreLabel(f.below), "Triage score 25 of 100");
  assert.equal(scoreLabel(f.suspicious), "Triage score 65 of 100");
  assert.equal(scoreLabel(f.partial), "Partial score 20 of 100");
  assert.equal(scoreLabel(f.range), "No score: checks incomplete");
});

test("coverage gaps stay visible for every verdict", () => {
  assert.equal(coverageLabel(f.clean), "Core checks completed");
  assert.equal(coverageLabel(f.pypi), "Partly checked, 2 gaps");
  assert.equal(coverageLabel(f.advisoryLimited), "Partly checked, 2 gaps");
  assert.equal(coverageLabel(f.failed), "Not checked, 2 gaps");
});

test("an unresolved range never looks like an installed version", () => {
  assert.equal(versionLabel(f.range), "^1.0.0 (range, no exact version)");
  assert.equal(versionLabel(f.clean), "1.0.0");
});

test("the largest signal leads and report data is not reordered", () => {
  const before = JSON.stringify(f.suspicious);
  assert.equal(topSignal(f.suspicious)?.signalId, "LOST_TRUSTED_PUBLISHING");
  assert.equal(topSignal(f.clean), undefined);
  assert.equal(JSON.stringify(f.suspicious), before);
});

test("groups keep every package once, most urgent first", () => {
  const all = Object.values(f);
  const result = groups(report(all).packages);
  assert.deepEqual(result.map(g => g.label), ["Needs review", "Incomplete", "Changes below threshold", "No signals in completed checks"]);
  assert.deepEqual(result[0].packages.map(p => p.name),
    ["advisory-limited", "advisory-full", "suspicious-65", "suspicious-40"]);
  assert.equal(result.flatMap(g => g.packages).length, all.length);
  assert.deepEqual(groups([]), []);
});

test("headlines do not turn missing checks into a clean result", () => {
  assert.equal(headline(loadSample("complete").report), "No signals found in completed checks");
  assert.equal(headline(loadSample("incomplete").report), "Insufficient evidence to assess this project");
  assert.equal(headline(loadSample("replay").report), "Partial results: some checks did not finish");
  assert.equal(headline(report([f.pypi])), "Partial results: some checks did not finish");
  assert.equal(headline(report([f.advisory])), "1 package needs review");
  assert.equal(headline(report([f.advisory, f.suspicious])), "2 packages need review");
  assert.equal(headline(report([])), "No dependencies found");
  assert.equal(headline(report([], 4, 4)), "Insufficient evidence to assess this project");
  assert.equal(headline(report([f.clean], 4, 3)), "Partial results: some dependencies could not be checked");
});

test("only http and https links without credentials are allowed", () => {
  assert.deepEqual(safeLink("https://example.com/a"), { href: "https://example.com/a", host: "example.com" });
  assert.equal(safeLink("http://example.com")?.host, "example.com");
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "//example.com", "/local",
    "https://user:pass@example.com", "not a url", "", null]) assert.equal(safeLink(bad), null, String(bad));
});

test("hidden and direction-changing characters become visible", () => {
  assert.equal(visibleText("safe\u202Egnp.exe"), "safe[U+202E]gnp.exe");
  assert.equal(visibleText("a\u200Bb\u0000c"), "a[U+200B]b[U+0000]c");
  assert.equal(visibleText("line one\n\tline two é 日本"), "line one\n\tline two é 日本");
});

test("dates are explicit UTC", () => {
  assert.equal(utc("2026-04-01T00:00:00Z"), "2026-04-01 00:00 UTC");
});

test("the drawer label covers sample, replay and live", () => {
  assert.equal(modeLabel(true, false), "SAMPLE");
  assert.equal(modeLabel(true, true), "SAMPLE, REPLAY");
  assert.equal(modeLabel(false, true), "REPLAY");
  assert.equal(modeLabel(false, false), "");
});

test("the block grid fits every package without spare layers", () => {
  assert.deepEqual(blockGrid(1), [1, 1, 1]);
  assert.deepEqual(blockGrid(27), [3, 3, 3]);
  for (let n = 1; n <= 27; n++) {
    const [w, h, d] = blockGrid(n);
    assert.ok(w * h * d >= n && w * (h - 1) * d < n, String(n));
  }
});

test("merged declarations retain the lock resolution and uncertainty stays visible", () => {
  const p = { ...f.clean, versionSource: "lock" as const, currentVersion: "1.2.0" };
  assert.equal(versionLabel({ ...p, declaration: "demo>=1" }), "1.2.0 (locked) · demo>=1");
  assert.equal(versionLabel({ ...p, declaredRange: "^1.0.0" }), "1.2.0 (locked) · ^1.0.0");
  assert.match(versionLabel({ ...f.range, declaration: "demo>=2" }), /demo>=2 .*no exact version/);
});
