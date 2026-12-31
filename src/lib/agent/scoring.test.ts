import assert from "node:assert/strict";
import test from "node:test";
import type { Release, ReleaseEvidence } from "../schemas/ports.ts";
import { Signal } from "../schemas/scan.ts";
import { isSuspicious, scoreRelease } from "./scoring.ts";

type Id = Signal["signalId"];
const ids: Id[] = ["LOST_TRUSTED_PUBLISHING", "NEW_YOUNG_DEPENDENCY", "PUBLISHER_CHANGED",
  "NEW_INSTALL_SCRIPT", "NO_MATCHING_SOURCE", "DORMANT_AWAKENING", "PATCH_BURST"];
const HOUR = 3600000;
const DAY = 24 * HOUR;
const T = Date.parse("2026-03-01T12:00:00.000Z");
const before = (ms: number) => new Date(T - ms).toISOString();

const PERSON = "ana <ana@example.com>";
const BOT = "GitHub Actions <oidc@example.com>";

function release(version: string, age: number, changes: Partial<Release> = {}): Release {
  return {
    version, publishedAt: before(age), publisher: PERSON, trustedPublisher: false, provenance: false,
    gitHead: "abc123", matchingSource: true, dependencies: { old: "^1.0.0" },
    dependencyFirstPublishedAt: { old: before(900 * DAY) }, installHooks: [],
    dependenciesWithInstallHooks: [], ...changes,
  };
}
function evidence(current: Partial<Release> = {}, baseline?: Release[]): ReleaseEvidence {
  return {
    dependency: { ecosystem: "npm", name: "demo", version: "1.3.0", declaredRange: null,
      sourceFile: "package-lock.json", isDirect: true, versionSource: "lock" },
    release: release("1.3.0", 0, current),
    baseline: baseline ?? [release("1.2.0", 30 * DAY), release("1.1.0", 60 * DAY), release("1.0.0", 90 * DAY)],
    repoMetadata: { repoUrl: null, lastReleaseDate: null, dormancyGapDays: null, latestAuthor: null,
      isArchived: null, maintainerCount: null },
    couldNotCheck: [],
  };
}
// Baseline of three releases with the same change applied to the first `n`.
function history(n: number, changes: Partial<Release>, rest: Partial<Release> = {}) {
  return ["1.2.0", "1.1.0", "1.0.0"].map((v, i) =>
    release(v, (i + 1) * 30 * DAY, i < n ? changes : rest));
}
function outcome(e: ReleaseEvidence, id: Id) {
  const result = scoreRelease(e);
  const fired = result.signals.some(s => s.signalId === id);
  const missing = result.missingChecks.some(m => m.startsWith(id + ":"));
  assert.ok(!(fired && missing), id + " cannot both fire and be missing");
  return fired ? "fires" : missing ? "missing" : "clear";
}

type Case = [name: string, expected: "fires" | "clear" | "missing", evidence: ReleaseEvidence];
function rule(id: Id, weight: number, cases: Case[]) {
  for (const [name, expected, e] of cases) {
    test(`${id} ${expected}: ${name}`, () => {
      assert.equal(outcome(e, id), expected);
      if (expected === "fires")
        assert.equal(scoreRelease(e).signals.find(s => s.signalId === id)?.weight, weight);
    });
  }
}

test("an ordinary release has no signals, no score and no gaps", () => {
  assert.deepEqual(scoreRelease(evidence()), { signals: [], score: 0, missingChecks: [] });
});

const proven = { provenance: true };
rule("LOST_TRUSTED_PUBLISHING", 40, [
  ["two proven baselines, release has neither", "fires", evidence({}, history(2, proven))],
  ["one by trusted publisher, one by provenance", "fires",
    evidence({}, [release("1.2.0", 30 * DAY, { trustedPublisher: true }), release("1.1.0", 60 * DAY, proven)])],
  ["two proven baselines outweigh an unknown one", "fires", evidence({}, history(2, proven, { provenance: null }))],
  ["only one proven baseline", "clear", evidence({}, history(1, proven))],
  ["a person moves to a trusted publisher", "clear", evidence({ trustedPublisher: true, publisher: BOT })],
  ["provenance without a trusted publisher", "clear", evidence(proven, history(3, { trustedPublisher: true }))],
  ["trusted publishing kept although provenance is unknown", "clear",
    evidence({ trustedPublisher: true, provenance: null }, history(3, proven))],
  ["release provenance unknown", "missing", evidence({ provenance: null }, history(3, proven))],
  ["release publisher type unknown", "missing", evidence({ trustedPublisher: null }, history(3, proven))],
  ["an unknown baseline could be the second", "missing",
    evidence({}, [release("1.2.0", 30 * DAY, proven), release("1.1.0", 60 * DAY, { provenance: null })])],
  ["only one earlier version", "missing", evidence({}, [release("1.2.0", 30 * DAY, proven)])],
]);

const added = (firstPublished: string | null | undefined): Partial<Release> => ({
  dependencies: { old: "^1.0.0", fresh: "^1.0.0" },
  dependencyFirstPublishedAt: firstPublished === undefined ? {} : { fresh: firstPublished },
});
rule("NEW_YOUNG_DEPENDENCY", 30, [
  ["one minute under seven days", "fires", evidence(added(before(7 * DAY - 60000)))],
  ["one young addition outweighs one of unknown age", "fires", evidence({
    dependencies: { old: "1", fresh: "1", other: "1" },
    dependencyFirstPublishedAt: { fresh: before(DAY), other: null } })],
  ["exactly seven days", "clear", evidence(added(before(7 * DAY)))],
  ["young dependency already in the previous version", "clear",
    evidence(added(before(DAY)), history(3, { dependencies: { old: "1", fresh: "1" } }))],
  ["no dependencies, even without history", "clear", evidence({ dependencies: {} }, [])],
  ["first-published date is null", "missing", evidence(added(null))],
  ["first-published date was never read", "missing", evidence(added(undefined))],
  ["first published after the release that uses it", "missing", evidence(added(before(-DAY)))],
  ["release dependencies unknown", "missing", evidence({ dependencies: null })],
  ["previous dependencies unknown", "missing", evidence(added(before(DAY)), history(1, { dependencies: null }))],
  ["release date unknown", "missing", evidence({ ...added(before(DAY)), publishedAt: null })],
  ["no previous version", "missing", evidence(added(before(DAY)), [])],
]);
test("a dependency named like an Object member is still new", () => {
  assert.equal(outcome(evidence({ dependencies: { constructor: "1" },
    dependencyFirstPublishedAt: { constructor: before(DAY) } }), "NEW_YOUNG_DEPENDENCY"), "fires");
  assert.equal(outcome(evidence({ dependencies: { constructor: "1" },
    dependencyFirstPublishedAt: {} }), "NEW_YOUNG_DEPENDENCY"), "missing");
});

rule("PUBLISHER_CHANGED", 25, [
  ["new name", "fires", evidence({ publisher: "eve <eve@example.com>" })],
  ["known name with a new email", "fires", evidence({ publisher: "ana <ana@evil.example>" })],
  ["known email with a new name", "fires", evidence({ publisher: "eve <ana@example.com>" })],
  ["known name and email", "clear", evidence()],
  ["letter case differs", "clear", evidence({ publisher: "Ana <ANA@example.com>" })],
  ["publisher seen in an older baseline version", "clear", evidence({}, history(2, { publisher: BOT }))],
  ["known publisher outweighs an unknown baseline", "clear", evidence({}, history(1, { publisher: null }))],
  ["new trusted publisher", "clear", evidence({ publisher: BOT, trustedPublisher: true })],
  ["release publisher unknown", "missing", evidence({ publisher: null })],
  ["release email not recorded", "missing", evidence({ publisher: "ana" })],
  ["new publisher but trust is unknown", "missing", evidence({ publisher: BOT, trustedPublisher: null })],
  ["no baseline publisher known", "missing", evidence({}, history(3, { publisher: null }))],
  ["an unknown baseline could match", "missing",
    evidence({ publisher: "eve <eve@example.com>" }, history(1, { publisher: null }))],
  ["no baseline", "missing", evidence({}, [])],
]);

const hookedDependency = { ...added(before(900 * DAY)), dependenciesWithInstallHooks: ["fresh"] };
rule("NEW_INSTALL_SCRIPT", 25, [
  ["new postinstall", "fires", evidence({ installHooks: ["postinstall"] })],
  ["a second hook beside a known one", "fires",
    evidence({ installHooks: ["install", "preinstall"] }, history(3, { installHooks: ["install"] }))],
  ["hook in a newly added dependency", "fires", evidence(hookedDependency)],
  ["new hook although dependency hooks are unknown", "fires",
    evidence({ installHooks: ["postinstall"], dependenciesWithInstallHooks: null })],
  ["same hook in the previous version", "clear",
    evidence({ installHooks: ["postinstall"] }, history(3, { installHooks: ["postinstall"] }))],
  ["hook in an existing dependency", "clear", evidence({ dependenciesWithInstallHooks: ["old"] })],
  ["harmless dependency added beside an old one with a hook", "clear",
    evidence({ ...added(before(900 * DAY)), dependenciesWithInstallHooks: ["old"] })],
  ["a script that does not run on install", "clear", evidence({ installHooks: ["prepare"] })],
  ["dependency hooks unread but nothing was added", "clear", evidence({ dependenciesWithInstallHooks: null })],
  ["release hooks unknown", "missing", evidence({ installHooks: null })],
  ["Python relies on a source build as much as before", "clear",
    evidence({ installHooks: null, buildFromSource: "some_systems" }, history(3, { installHooks: null, buildFromSource: "some_systems" }))],
  ["Python relies on a source build more than before", "missing",
    evidence({ installHooks: null, buildFromSource: "required" }, history(3, { installHooks: null, buildFromSource: "not_needed" }))],
  ["Python files unknown for the previous version", "missing",
    evidence({ installHooks: null, buildFromSource: "not_needed" }, history(3, { installHooks: null, buildFromSource: null }))],
  ["previous hooks unknown", "missing",
    evidence({ installHooks: ["postinstall"] }, history(1, { installHooks: null }))],
  ["new dependency hooks unknown", "missing",
    evidence({ ...added(before(900 * DAY)), dependenciesWithInstallHooks: null })],
  ["previous dependencies unknown", "missing", evidence(hookedDependency, history(1, { dependencies: null }))],
  ["no previous version", "missing", evidence({ installHooks: ["postinstall"] }, [])],
]);
test("own hook and dependency hook together score once", () => {
  const result = scoreRelease(evidence({ ...hookedDependency, installHooks: ["postinstall"] }));
  assert.deepEqual(result.signals.map(s => s.signalId), ["NEW_INSTALL_SCRIPT"]);
  assert.equal(result.score, 25);
});

const unsourced = { gitHead: null, matchingSource: false };
rule("NO_MATCHING_SOURCE", 20, [
  ["sourced baselines, release has neither", "fires", evidence(unsourced)],
  ["gitHead only", "clear", evidence({ gitHead: "def456", matchingSource: false })],
  ["tag only", "clear", evidence({ gitHead: null, matchingSource: true })],
  ["only one sourced baseline", "clear", evidence(unsourced, history(1, {}, unsourced))],
  ["no gitHead and the tag lookup was unavailable", "missing", evidence({ gitHead: null, matchingSource: null })],
  ["an unknown baseline could be the second", "missing",
    evidence(unsourced, history(1, {}, { gitHead: null, matchingSource: null }))],
  ["only one earlier version", "missing", evidence(unsourced, [release("1.2.0", 30 * DAY)])],
]);

rule("DORMANT_AWAKENING", 15, [
  ["365 days plus 1 ms", "fires", evidence({}, [release("1.2.0", 365 * DAY + 1)])],
  ["exactly 365 days", "clear", evidence({}, [release("1.2.0", 365 * DAY)])],
  ["an older line was patched recently", "clear",
    evidence({}, [release("1.2.0", 400 * DAY), release("1.1.9", 10 * DAY)])],
  ["a recent release outweighs an unknown date", "clear", evidence({}, history(1, { publishedAt: null }))],
  ["release date unknown", "missing", evidence({ publishedAt: null })],
  ["an unknown date could be recent", "missing",
    evidence({}, [release("1.2.0", 0, { publishedAt: null }), release("1.1.0", 400 * DAY)])],
  ["unreadable date", "missing", evidence({}, [release("1.2.0", 0, { publishedAt: "soon" })])],
  ["no previous version", "missing", evidence({}, [])],
]);

const burst = (first: number) => [release("1.2.0", HOUR), release("1.1.0", first), release("1.0.0", 90 * DAY)];
rule("PATCH_BURST", 10, [
  ["third release at exactly 24 hours", "fires", evidence({}, burst(DAY))],
  ["third release at 24 hours plus 1 ms", "clear", evidence({}, burst(DAY + 1))],
  ["the baseline already had a burst", "clear", evidence({}, [...burst(DAY),
    release("1.0.1", 80 * DAY), release("1.0.2", 80 * DAY - HOUR),
    release("1.0.3", 80 * DAY - 2 * HOUR)])],
  ["one unknown date cannot complete a burst", "clear", evidence({}, history(1, { publishedAt: null }))],
  ["an unknown date could complete it", "missing",
    evidence({}, [release("1.2.0", HOUR), release("1.1.0", 0, { publishedAt: null })])],
  ["an unknown date could reveal an earlier burst", "missing",
    evidence({}, [...burst(DAY), release("1.0.1", 0, { publishedAt: null })])],
  ["release date unknown", "missing", evidence({ publishedAt: null })],
  ["no previous version", "missing", evidence({}, [])],
]);

const everything: Partial<Release> = { ...added(before(DAY)), ...unsourced,
  publisher: "eve <eve@example.com>", installHooks: ["postinstall"] };
const oldProven = [release("1.2.0", 400 * DAY, proven), release("1.1.0", 500 * DAY, proven)];

test("signals totalling 155 are capped at 100", () => {
  const result = scoreRelease(evidence(everything, oldProven));
  assert.deepEqual(result.signals.map(s => s.signalId), ids.slice(0, 6));
  assert.equal(result.signals.reduce((sum, s) => sum + s.weight, 0), 155);
  assert.equal(result.score, 100);
});
test("the alert threshold separates 39 from 40", () => {
  assert.equal(isSuspicious(39), false);
  assert.equal(isSuspicious(40), true);
});
test("weights add up across the threshold", () => {
  const publisher = { publisher: "eve <eve@example.com>" };
  assert.equal(scoreRelease(evidence(publisher, burst(DAY))).score, 35);
  assert.equal(scoreRelease(evidence(publisher, [release("1.2.0", 366 * DAY)])).score, 40);
});
test("every signal matches the shared schema and explains itself", () => {
  const { signals } = scoreRelease(evidence(everything, oldProven));
  assert.equal(signals.length, 6);
  for (const signal of signals) {
    Signal.parse(signal);
    assert.ok(signal.before && signal.after);
    assert.equal(signal.sourceUrl, null);
  }
});
test("evidence reports the email change privately and names the new dependency", () => {
  const { signals } = scoreRelease(evidence({ ...added(before(DAY)), publisher: "ana <ana@evil.example>" }));
  assert.doesNotMatch(JSON.stringify(signals), /@/);
  assert.match(signals.find(s => s.signalId === "PUBLISHER_CHANGED")!.evidence, /email changed/);
  assert.match(signals.find(s => s.signalId === "NEW_YOUNG_DEPENDENCY")!.evidence, /fresh/);
});

test("input order does not change the result", () => {
  const two: Partial<Release> = { ...everything,
    dependencies: { a: "1", b: "1" }, installHooks: ["install", "postinstall"],
    dependencyFirstPublishedAt: { a: before(DAY), b: before(2 * DAY) }, dependenciesWithInstallHooks: ["a", "b"] };
  const flipped: Partial<Release> = { ...two,
    dependencies: { b: "1", a: "1" }, installHooks: ["postinstall", "install"],
    dependencyFirstPublishedAt: { b: before(2 * DAY), a: before(DAY) }, dependenciesWithInstallHooks: ["b", "a"] };
  const result = scoreRelease(evidence(two, oldProven));
  assert.equal(result.score, 100);
  assert.deepEqual(scoreRelease(evidence(flipped, oldProven.toReversed())), result);
});

test("versions are compared as numbers, not text", () => {
  // 1.10.0 is the previous version. Text order would pick 1.9.0.
  const e = evidence({ installHooks: ["postinstall"] }, [
    release("1.9.0", 60 * DAY, { installHooks: ["postinstall"] }), release("1.10.0", 30 * DAY)]);
  e.release!.version = "1.11.0";
  assert.equal(outcome(e, "NEW_INSTALL_SCRIPT"), "fires");
});
for (const [name, extra] of [
  ["another major version", [release("0.9.0", 5 * DAY, proven), release("0.8.0", 6 * DAY, proven)]],
  ["a higher version", [release("1.4.0", 5 * DAY, proven), release("1.5.0", 4 * DAY, proven)]],
  ["a version published later", [release("1.2.1", -DAY, proven), release("1.2.2", -DAY, proven)]],
  ["a prerelease", [release("1.2.1-beta.1", 5 * DAY, proven), release("1.2.1rc1", 6 * DAY, proven)]],
  ["a repeated version", [release("1.2.0", 30 * DAY, proven), release("1.2.0", 30 * DAY, proven)]],
] as const) {
  test("baseline ignores " + name, () => {
    const base = evidence();
    const e = { ...base, baseline: [...base.baseline, ...extra] };
    assert.deepEqual(scoreRelease(e), { signals: [], score: 0, missingChecks: [] });
  });
}
test("baseline stops at the ten nearest versions", () => {
  const recent = Array.from({ length: 10 }, (_, i) => release("1.2." + (i + 10), (20 - i) * DAY));
  const old = [release("1.2.1", 50 * DAY, proven), release("1.2.2", 49 * DAY, proven)];
  assert.equal(outcome(evidence({}, [...old, ...recent]), "LOST_TRUSTED_PUBLISHING"), "clear");
  assert.equal(outcome(evidence({}, [...old, ...recent.slice(2)]), "LOST_TRUSTED_PUBLISHING"), "fires");
});
test("two-part and post-release PyPI versions can form a baseline", () => {
  const e = evidence({ installHooks: ["postinstall"] }, [
    release("2.1", 60 * DAY, { installHooks: ["postinstall"] }), release("2.1.post1", 30 * DAY)]);
  e.release!.version = "2.2";
  assert.equal(outcome(e, "NEW_INSTALL_SCRIPT"), "fires");
});

test("repository context never changes the result", () => {
  const plain = evidence(everything, oldProven);
  const noisy = { ...plain, repoMetadata: { repoUrl: "https://github.com/moved/demo", isArchived: true,
    maintainerCount: 1, latestAuthor: "eve", dormancyGapDays: 9999, lastReleaseDate: before(0) } };
  assert.deepEqual(scoreRelease(noisy), scoreRelease(plain));
  assert.equal(scoreRelease({ ...evidence(), repoMetadata: noisy.repoMetadata }).score, 0);
});
test("a missing release scores 0 with every check listed", () => {
  const result = scoreRelease({ ...evidence(), release: null });
  assert.equal(result.score, 0);
  assert.deepEqual(result.signals, []);
  assert.deepEqual(result.missingChecks.map(m => m.split(":")[0]), ids);
});
test("an unreadable version leaves history unchecked", () => {
  const e = evidence();
  e.release!.version = "latest";
  assert.equal(outcome(e, "DORMANT_AWAKENING"), "missing");
});
test("gaps reported by the reader are kept once", () => {
  const e = { ...evidence(), couldNotCheck: ["Tag lookup unavailable", "Tag lookup unavailable"] };
  assert.deepEqual(scoreRelease(e).missingChecks, ["Tag lookup unavailable"]);
});
test("scoring is repeatable and leaves its input unchanged", () => {
  const e = evidence(everything, oldProven.toReversed());
  const copy = structuredClone(e);
  const first = scoreRelease(e);
  assert.equal(first.score, 100);
  assert.deepEqual(scoreRelease(e), first);
  assert.deepEqual(e, copy);
});
