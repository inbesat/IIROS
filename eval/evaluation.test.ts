import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { detection } from "../src/lib/agent/detection.ts";
import { axiosReplay } from "../fixtures/axios-replay.ts";
import { npmCandidates, pypiCandidates, selectVersion } from "./versions.ts";
import { maskEmails, outcomeOf, recheck, rescore, summarize, type CaseResult } from "./summary.ts";

const CUTOFF = "2026-12-30T00:00:00Z";
const entry = (version: string, publishedAt: string | null, skip: string | null = null) => ({ version, publishedAt, skip });

test("selection takes the highest stable version, not the newest upload", () => {
  const picked = selectVersion([
    entry("2.0.0", "2026-01-01T00:00:00Z"), entry("1.9.9", "2026-12-01T00:00:00Z"), entry("2.0.0-rc.1", "2025-12-01T00:00:00Z"),
  ], CUTOFF);
  assert.equal(picked?.version, "2.0.0");
});

test("a version published exactly at the cutoff counts, one millisecond later does not", () => {
  const picked = selectVersion([
    entry("1.0.0", "2026-12-30T00:00:00.000Z"), entry("1.0.1", "2026-12-30T00:00:00.001Z"),
  ], CUTOFF);
  assert.equal(picked?.version, "1.0.0");
  assert.deepEqual(picked?.skippedHigher, [{ version: "1.0.1", reason: "published after the cutoff" }]);
});

test("prereleases, deprecated, yanked and undated versions are skipped with a reason", () => {
  const picked = selectVersion([
    entry("1.0.0", "2026-01-01T00:00:00Z"), entry("1.1.0", "2026-01-02T00:00:00Z", "deprecated"),
    entry("1.2.0", null), entry("2.0.0-beta.1", "2026-01-03T00:00:00Z"),
  ], CUTOFF);
  assert.equal(picked?.version, "1.0.0");
  assert.deepEqual(picked?.skippedHigher.map(s => s.reason), ["prerelease", "publish time unknown", "deprecated"]);
  assert.equal(selectVersion([entry("1.0.0-rc.1", "2026-01-01T00:00:00Z")], CUTOFF), null);
});

test("registry records give candidates with their skip reasons", () => {
  assert.deepEqual(npmCandidates({
    time: { created: "2020-01-01T00:00:00Z", "1.0.0": "2020-01-01T00:00:00Z", "1.0.1": "2020-01-02T00:00:00Z" },
    versions: { "1.0.0": {}, "1.0.1": { deprecated: "broken" } },
  }), [entry("1.0.0", "2020-01-01T00:00:00Z"), entry("1.0.1", "2020-01-02T00:00:00Z", "deprecated")]);
  assert.deepEqual(pypiCandidates({ releases: {
    "1.0": [{ upload_time_iso_8601: "2020-01-02T00:00:00Z", yanked: false }, { upload_time_iso_8601: "2020-01-01T00:00:00Z", yanked: true }],
    "1.1": [{ upload_time_iso_8601: "2020-02-01T00:00:00Z", yanked: true }], "1.2": [],
  } }), [entry("1.0", "2020-01-01T00:00:00Z"), entry("1.1", "2020-02-01T00:00:00Z", "yanked")]);
});

const one = (name: string, outcome: CaseResult["outcome"], durationMs: number, extra: Partial<CaseResult> = {}) =>
  ({ name, outcome, durationMs, score: 0, knownMalware: false, ...extra });

test("E2: outcomes add up and incomplete cases never count as passes", () => {
  const s = summarize([
    one("a", "below threshold", 100), one("b", "flagged", 300), one("c", "known advisory", 200),
    one("d", "incomplete", 9000, { score: 40 }), one("e", "incomplete", 1),
  ], []);
  assert.equal(s.total, 5);
  assert.equal(s.completed + s.incomplete, s.total);
  assert.equal(s.knownAdvisory + s.flagged + s.belowThreshold + s.incomplete, s.total);
  assert.deepEqual(s.potentialFalseAlarms, { count: 1, completedNormal: 3, rate: 1 / 3, ofAllCases: "1 of 5", names: ["b"] });
  assert.deepEqual(s.incompleteAtOrAboveThreshold, ["d"]);
  assert.deepEqual(s.medianDurationMs, { value: 200, completedCases: 3 });
});

test("a flag is confirmed only by a recorded human review", () => {
  const cases = [one("b", "flagged", 1), one("m", "flagged", 1, { knownMalware: true })];
  assert.deepEqual(summarize(cases, []).confirmedFalseAlarms, []);
  assert.equal(summarize(cases, []).potentialFalseAlarms.count, 1);
  assert.deepEqual(summarize(cases, [{ name: "b", reviewer: "Sam", falseAlarm: true, reason: "maintainer change announced" }])
    .confirmedFalseAlarms, ["b"]);
  assert.deepEqual(summarize(cases, [{ name: "b", reviewer: "Sam", falseAlarm: false, reason: "real" }]).confirmedFalseAlarms, []);
});

test("with nothing completed, the rate and median are unavailable rather than zero", () => {
  const s = summarize([one("a", "incomplete", 5)], []);
  assert.equal(s.potentialFalseAlarms.rate, null);
  assert.equal(s.medianDurationMs.value, null);
});

test("the median of an even number of cases is the middle average", () => {
  assert.equal(summarize([one("a", "below threshold", 100), one("b", "below threshold", 301)], []).medianDurationMs.value, 201);
});

test("verdicts map to one outcome each", () => {
  assert.deepEqual((["RED_KNOWN_ADVISORY", "ORANGE_SUSPICIOUS_RELEASE", "GREEN_NO_SIGNALS", "GREY_INCOMPLETE"] as const).map(outcomeOf),
    ["known advisory", "flagged", "below threshold", "incomplete"]);
});

test("masked emails stay distinct, so scoring gives the same result without storing addresses", () => {
  const mask = maskEmails();
  const before = axiosReplay[0].evidence;
  const after = mask(before);
  assert.doesNotMatch(JSON.stringify(after), /[\w.+-]+@(?!email\.invalid)[\w-]+\.[a-z]+/i);
  assert.equal(mask("a <X@b.io>"), mask("a <x@b.io>"));
  assert.notEqual(mask("x@b.io"), mask("y@b.io"));
  const clean = (e: typeof before) => { const r = rescore(e, null, detection); return [r.score, r.signals.map(s => s.signalId), r.verdict]; };
  assert.deepEqual(clean(after), clean(before));
});

test("masking leaves package names and versions alone", () => {
  assert.equal(maskEmails()("@types/node@22.1.0 lodash@4.17.21"), "@types/node@22.1.0 lodash@4.17.21");
});

test("every saved run still scores the same, and a changed result is reported", () => {
  const { runs } = JSON.parse(readFileSync(new URL("results.json", import.meta.url), "utf8"));
  const evidence = JSON.parse(readFileSync(new URL("evidence.json", import.meta.url), "utf8"));
  assert.ok(runs.length >= 5);
  for (const run of runs) assert.deepEqual(recheck(run.cases, evidence[run.label], detection), [], run.label);
  const [first] = runs[0].cases;
  assert.deepEqual(recheck([{ ...first, score: first.score + 1 }], evidence[runs[0].label], detection), [first.name + ": score"]);
  assert.deepEqual(recheck([first], [], detection), [first.name + ": no saved evidence"]);
});
test("E1: repeated scoring over fixed metadata is identical", () => {
  for (const { evidence } of axiosReplay)
    assert.deepEqual(rescore(evidence, null, detection), rescore(structuredClone(evidence), null, detection));
});
