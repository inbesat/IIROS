import assert from "node:assert/strict";
import dns from "node:dns";
import net from "node:net";
import test from "node:test";
import { axiosReplay } from "../../../fixtures/axios-replay.ts";
import type { Release, ReplayCase } from "../schemas/ports.ts";
import { RepoMetadata, ScanRequest } from "../schemas/scan.ts";
import { LIVE_REPO_URL, loadPreset } from "./presets.ts";
import { isSuspicious, scoreRelease } from "./scoring.ts";

function replayCases(): ReplayCase[] {
  const preset = loadPreset("preset-axios-replay");
  assert.equal(preset.inputType, "replay");
  const cases = preset.inputType === "replay" ? preset.cases : [];
  assert.equal(cases.length, 2);
  return cases;
}
function replayCase(version: string) {
  const found = replayCases().find(c => c.evidence.release?.version === version);
  assert.ok(found, "no case for " + version);
  return found;
}
const signalIds = (c: ReplayCase) => scoreRelease(c.evidence).signals.map(s => s.signalId);
const missingIds = (c: ReplayCase) => scoreRelease(c.evidence).missingChecks.map(m => m.split(":")[0]);

test("the replay holds exactly the two reconstructed axios releases", () => {
  assert.deepEqual(replayCases().map(c => c.evidence.release?.version), ["1.14.1", "0.30.4"]);
  for (const { evidence } of replayCases()) {
    assert.equal(evidence.dependency.versionSource, "replay");
    assert.equal(evidence.dependency.version, evidence.release?.version);
    RepoMetadata.parse(evidence.repoMetadata);
  }
});

// The expected signals were written in eval/PLAN.md before any scoring code existed.
test("axios 1.14.1 shows the five predicted signals", () => {
  const c = replayCase("1.14.1");
  assert.deepEqual(signalIds(c), ["LOST_TRUSTED_PUBLISHING", "NEW_YOUNG_DEPENDENCY", "PUBLISHER_CHANGED",
    "NEW_INSTALL_SCRIPT", "NO_MATCHING_SOURCE"]);
  assert.deepEqual(missingIds(c), []);
  assert.equal(scoreRelease(c.evidence).score, 100);
});
test("axios 0.30.4 shows two signals and lists three checks it could not run", () => {
  const c = replayCase("0.30.4");
  assert.deepEqual(signalIds(c), ["NEW_YOUNG_DEPENDENCY", "NEW_INSTALL_SCRIPT"]);
  assert.deepEqual(missingIds(c), ["LOST_TRUSTED_PUBLISHING", "PUBLISHER_CHANGED", "NO_MATCHING_SOURCE"]);
  assert.equal(scoreRelease(c.evidence).score, 55);
  assert.equal(isSuspicious(55), true);
});

test("replay loads and scores with the network disabled", t => {
  const blocked = () => { throw new Error("network used"); };
  t.mock.method(globalThis, "fetch", blocked);
  t.mock.method(net.Socket.prototype, "connect", blocked);
  t.mock.method(dns, "lookup", blocked);
  assert.throws(() => net.connect(443, "registry.npmjs.org"), /network used/);
  assert.deepEqual(replayCases().map(c => scoreRelease(c.evidence).score), [100, 55]);
});

test("each case has ten earlier releases from its own major line, newest first", () => {
  for (const { evidence } of replayCases()) {
    const major = evidence.release!.version.split(".")[0];
    assert.equal(evidence.baseline.length, 10);
    assert.ok(evidence.baseline.every(r => r.version.split(".")[0] === major));
    const dates = evidence.baseline.map(r => r.publishedAt!);
    assert.deepEqual(dates, dates.toSorted().reverse());
  }
});

function datesIn(value: unknown): string[] {
  if (typeof value === "string") return /^\d{4}-\d\d-\d\d/.test(value) ? [value] : [];
  return value && typeof value === "object" ? Object.values(value).flatMap(datesIn) : [];
}
test("no evidence is dated after its cutoff", () => {
  for (const { cutoff, evidence, sources } of replayCases()) {
    assert.match(cutoff, /^2026-03-31T0[01]:\d\d:00Z$/);
    const dates = datesIn(evidence);
    assert.ok(dates.length > 10);
    for (const date of dates) assert.ok(Date.parse(date) <= Date.parse(cutoff), date);
    for (const s of sources) if (s.kind === "contemporary" && s.publishedAt)
      assert.ok(Date.parse(s.publishedAt) <= Date.parse(cutoff), s.url);
  }
});
test("later reports are labelled as reconstruction", () => {
  const kinds = { "registry.npmjs.org": "contemporary", "github.com": "reconstruction",
    "securitylabs.datadoghq.com": "reconstruction", "www.stepsecurity.io": "reconstruction" };
  for (const { sources } of replayCases()) {
    assert.equal(sources.length, 5);
    for (const s of sources)
      assert.equal(s.kind, kinds[new URL(s.url).hostname as keyof typeof kinds], s.url);
  }
});

test("every release field names its source, and only unknown fields are null", () => {
  assert.equal(axiosReplay.length, 2);
  for (const c of axiosReplay) {
    assert.equal(c.reconstructed, true);
    const urls = c.sources.map(s => s.url);
    const release = c.evidence.release!;
    assert.deepEqual(Object.keys(c.fields).sort(), Object.keys(release).sort());
    for (const [name, field] of [...Object.entries(c.fields), ["baseline", c.baselineSource] as const]) {
      assert.ok(field.note, name);
      assert.ok(field.sources.every(url => urls.includes(url)), name);
      if (field.status !== "unknown") assert.ok(field.sources.length, name + " needs a source");
      if (name === "baseline") continue;
      // An unknown gitHead stays null. A known absence is null too, and is then decided by matchingSource.
      const value = release[name as keyof Release];
      if (field.status === "unknown") assert.equal(value, null, name);
      else if (name !== "gitHead") assert.notEqual(value, null, name);
    }
  }
});
test("fixtures hold hook names only, with no code, archives or commands", () => {
  const text = JSON.stringify(axiosReplay);
  assert.ok(text.length > 1000);
  assert.doesNotMatch(text, /\.tgz|\.js\b|npm (i|install)\b|npx |curl |https?:\/\/[^"]*\/-\//i);
  for (const { evidence } of axiosReplay)
    for (const r of [evidence.release!, ...evidence.baseline])
      assert.ok(r.installHooks!.every(h => ["preinstall", "install", "postinstall"].includes(h)));
});
test("callers cannot change the stored replay", () => {
  const first = replayCase("1.14.1");
  first.evidence.release!.version = "9.9.9";
  first.evidence.baseline.length = 0;
  assert.equal(replayCase("1.14.1").evidence.baseline.length, 10);
});

test("the old stack is a valid request with exact versions only", () => {
  const preset = loadPreset("preset-vulnerable-stack");
  assert.equal(preset.inputType, "manifest_text");
  const request = ScanRequest.parse(preset);
  assert.ok(request.inputType === "manifest_text" && request.manifestFilename === "package.json");
  const manifest = JSON.parse(request.manifestContent);
  assert.equal(manifest.private, true);
  assert.equal(manifest.scripts, undefined);
  const versions = Object.values(manifest.dependencies);
  assert.ok(versions.length >= 3);
  for (const v of versions) assert.match(v as string, /^\d+\.\d+\.\d+$/);
});
test("the live repository is a valid scan request, but loadPreset refuses to disguise it", () => {
  ScanRequest.parse({ inputType: "github_url", githubUrl: LIVE_REPO_URL });
  assert.throws(() => loadPreset("preset-live-repo"), /LIVE_REPO_URL/);
});
