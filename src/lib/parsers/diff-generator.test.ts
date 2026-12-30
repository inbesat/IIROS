import assert from "node:assert/strict";
import test from "node:test";
import { dependency } from "../../../fixtures/fake-reads.ts";
import { loadPreset } from "../agent/presets.ts";
import type { ReleaseEvidence } from "../schemas/ports.ts";
import { Remediation, type Advisory } from "../schemas/scan.ts";
import { suggestFix } from "./diff-generator.ts";

const preset = loadPreset("preset-axios-replay");
assert.ok(preset.inputType === "replay");
const [complete, partial] = preset.cases.map(c => c.evidence);
const quiet: ReleaseEvidence = { ...complete, release: { ...complete.baseline[0], version: "1.14.1",
  publishedAt: "2026-03-30T00:00:00.000Z", dependenciesWithInstallHooks: [] } };
const advisory = (id: string, fixedVersion: string | null): Advisory => ({ id, aliases: [], severity: "HIGH",
  summary: "s", fixedVersion, referenceUrl: "https://example.com/" });
const pinned = dependency("demo", "1.2.3", { sourceFile: "package.json", declaredRange: "1.2.3", versionSource: "exact" });
const fix = (...args: Parameters<typeof suggestFix>) => Remediation.parse(suggestFix(...args));

test("the suggested version covers every advisory", () => {
  const result = fix(pinned, quiet, [advisory("A", "1.2.10"), advisory("B", "1.2.9")]);
  assert.equal(result.action, "UPGRADE");
  assert.equal(result.recommendedVersion, "1.2.10");
  assert.match(result.rationale, /A, B/);
  assert.match(result.rationale, /not been checked/);
  assert.equal(result.patchDiff, '--- a/package.json\n+++ b/package.json\n@@ @@\n-"demo": "1.2.3"\n+"demo": "1.2.10"\n');
});
test("an advisory without a fix means no version is suggested", () => {
  for (const list of [[advisory("A", null)], [advisory("A", "1.2.4"), advisory("B", null)], [advisory("A", "1.0.0")]]) {
    const result = fix(pinned, quiet, list);
    assert.deepEqual([result.action, result.recommendedVersion, result.patchDiff], ["AUDIT_BEFORE_MERGE", null, ""]);
  }
});
test("a new major version is pointed out", () => {
  assert.match(fix(pinned, quiet, [advisory("A", "2.0.0")]).rationale, /major version/);
});
test("requirements pins get a diff, lockfiles and transitive packages never do", () => {
  const advisories = [advisory("A", "2.32.4")];
  const python = dependency("requests", "2.32.3", { ecosystem: "PyPI", sourceFile: "requirements.txt",
    declaredRange: "==2.32.3", versionSource: "exact" });
  assert.match(fix(python, quiet, advisories).patchDiff, /\n-requests==2\.32\.3\n\+requests==2\.32\.4\n$/);
  for (const d of [dependency("demo", "1.2.3"), { ...pinned, isDirect: false }]) {
    const result = fix(d, quiet, advisories);
    assert.equal(result.action, "UPGRADE");
    assert.equal(result.patchDiff, "");
  }
});
test("a suspicious release with complete checks suggests reviewing the previous one", () => {
  const result = fix(complete.dependency, complete, []);
  assert.deepEqual([result.action, result.recommendedVersion, result.patchDiff], ["REVIEW_PREVIOUS", "1.14.0", ""]);
});
test("no rollback is suggested when checks are incomplete", () => {
  const result = fix(partial.dependency, partial, []);
  assert.deepEqual([result.action, result.recommendedVersion], ["AUDIT_BEFORE_MERGE", null]);
});
test("an unknown version or release needs an audit", () => {
  const range = dependency("demo", null, { declaredRange: "^1.0.0" });
  assert.equal(fix(range, { ...quiet, release: null }, []).action, "AUDIT_BEFORE_MERGE");
  assert.equal(fix(pinned, { ...quiet, release: null }, []).action, "AUDIT_BEFORE_MERGE");
  assert.equal(fix(range, { ...quiet, release: null }, [advisory("A", "2.0.0")]).recommendedVersion, null);
});
test("no action is not described as safe", () => {
  const result = fix(pinned, quiet, []);
  assert.equal(result.action, "NO_ACTION");
  assert.doesNotMatch(result.rationale, /\bsafe\b/);
});
