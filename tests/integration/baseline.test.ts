import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync } from "node:fs";
import { loadSample } from "../../samples/index.ts";
import { fakeContext, fakeDetection, fakeReview } from "../../samples/fakes.ts";
import { packageKey, type Dependency, type Preset } from "../../src/lib/schemas/ports.ts";
import {
  AlertApproval, AlertPreview, AlertRequest, ApiError, DependencyRiskReport, InvestigationRequest,
  InvestigationResponse, PackageFinding, ScanRequest, ScanTranscript, SSEStreamEvent, TraceEvent,
} from "../../src/lib/schemas/scan.ts";

const names = ["complete", "incomplete", "replay", "mixed", "empty", "replay-suspicious"] as const;
test("all JSON samples have a loader and a paired transcript", () => {
  const expected = names.flatMap(n => ["events.json","report.json"].map(file =>
    n === "complete" ? file : n + "-" + file));
  assert.deepEqual(readdirSync("samples").filter(f => f.endsWith(".json")).sort(), expected.sort());
});
for (const name of names) {
  test(name + " sample validates, has a matching final report and closes after trace", () => {
    const { mode, report, events, exportEnabled, alertsEnabled } = loadSample(name);
    assert.equal(mode, "SAMPLE");
    assert.equal(exportEnabled || alertsEnabled, false);
    assert.deepEqual(events.at(-2), { type: "final_report", payload: report });
    assert.equal(events.at(-1)?.type, "trace_ready");
    assert.equal(report.isReplay, name.startsWith("replay"));
    assert.match(report.target.label, /SAMPLE/);
    assert.equal(events.some(e => e.type === "error"), name === "incomplete");
    assert.deepEqual(report.produckTelemetry.servicesDynamicallyUsed, []);
  });
}

const manifest = { inputType: "manifest_text", manifestContent: " {}", manifestFilename: "package.json" };
const repo = { inputType: "github_url", githubUrl: "https://github.com/lodash/lodash" };
test("GitHub presets preserve scan options and repository validation", () => {
  const preset = {
    inputType: "github_url", githubUrl: repo.githubUrl,
    options: { maxForensicPackages: 8, maxInvestigations: 0 },
  } satisfies Preset;
  assert.deepEqual(ScanRequest.parse(preset), preset);
  assert.equal(ScanRequest.safeParse({ ...preset, githubUrl: "https://example.invalid/a/b" }).success, false);
  assert.equal(ScanRequest.safeParse({ ...preset, options: { maxInvestigations: 6 } }).success, false);
});

test("valid discriminants, defaults and boundary limits", () => {
  for (const input of [manifest, repo, { inputType: "preset", presetId: "preset-live-repo" }]) {
    assert.deepEqual(ScanRequest.parse({ ...input, options: {} }).options,
      { maxForensicPackages: 150, maxInvestigations: 5 });
    ScanRequest.parse({ ...input, options: { maxForensicPackages: 150, maxInvestigations: 0 } });
  }
});
test("reject mixed inputs, unsafe URLs, missing fields and invalid limits", () => {
  for (const bad of [
    {}, { inputType: "preset", presetId: "missing" }, { ...manifest, githubUrl: repo.githubUrl },
    { ...manifest, manifestContent: " " }, { ...manifest, manifestFilename: "install.sh" },
    ...["http://github.com/a/b","https://github.com.evil.invalid/a/b","https://user@github.com/a/b",
      "https://github.com/a/b?key=value","https://github.com/a/b/tree/main"].map(githubUrl => ({ ...repo, githubUrl })),
    ...[{maxInvestigations:6},{maxInvestigations:-1},{maxForensicPackages:151},
      {maxForensicPackages:1.5}].map(options => ({ ...manifest, options })),
  ]) assert.equal(ScanRequest.safeParse(bad).success, false);
});

test("reject missing, duplicate, reordered, mismatched or post-terminal frames", () => {
  const { events } = loadSample("complete");
  const [first, second, report, trace] = events;
  const fatal = { type: "error", payload: { message: "Stopped", recoverable: false } };
  ScanTranscript.parse([first, fatal]);
  for (const stream of [
    [], events.slice(0,-1), events.slice(1), [...events, trace], [first, second, trace, report],
    [first, second, report, report, trace], [first, fatal, second], [first, fatal, report, trace],
    [second, first, report, trace], [first, second, report, loadSample("incomplete").events.at(-1)],
  ]) assert.equal(ScanTranscript.safeParse(stream).success, false);
});

test("trace allows ordered sanitized metadata and rejects false recovery", () => {
  const common = { id: "sample", durationMs: 1, status: "failed" };
  const direct = { type: "direct_call", payload: { ...common, via: "direct", service: "PyPI", purpose: "sample" } };
  const search = { type: "mcp_search", payload: { ...common, goal: "sample", discoveredServices: [],
    routesFound: 0, quirksSurfaced: [], selectedService: null } };
  const execute = { type: "mcp_execute", payload: { ...common, via: "produck", purpose: "sample",
    servicesCalled: [], rawPayloadBytes: null, compactPayloadBytes: null, estimatedTokensSaved: null } };
  for (const e of [direct, search, execute]) TraceEvent.parse(e);
  const [start, end, report, trace] = loadSample("complete").events;
  assert.ok(trace.type === "trace_ready");
  const frames = [start, search, direct, execute, end];
  const final = { ...trace, payload: { ...trace.payload, events: frames } };
  ScanTranscript.parse([...frames, report, final]);
  assert.equal(ScanTranscript.safeParse([start, direct, search, execute, end, report, final]).success, false);
  assert.equal(TraceEvent.safeParse({ type: "quirk_healed", payload: { id: "1", provider: "sample",
    httpStatus: 400, originalError: "invalid", appliedFix: "changed", retrySucceeded: false,
    timestamp: "2026-01-01T00:00:00Z" } }).success, false);
  assert.equal(SSEStreamEvent.safeParse({ ...direct, payload: { ...direct.payload, headers: {} } }).success, false);
});

test("reject impossible coverage, scores, summary and replay telemetry", () => {
  const { report } = loadSample("incomplete");
  const p = report.packages[0];
  for (const change of [{ verdict: "GREEN_NO_SIGNALS" }, { takeoverRiskScore: 101 },
    { couldNotCheck: [] }, { remediation: { ...p.remediation, action: "REVIEW_PREVIOUS" } }])
    assert.equal(PackageFinding.safeParse({ ...p, ...change }).success, false);
  assert.equal(DependencyRiskReport.safeParse({ ...report, packages: [] }).success, false);
  const replay = loadSample("replay").report;
  assert.equal(DependencyRiskReport.safeParse({ ...replay, replayCutoff: null }).success, false);
  assert.equal(DependencyRiskReport.safeParse({ ...replay, produckTelemetry:
    { ...replay.produckTelemetry, totalExecuteCalls: 1 } }).success, false);
});

test("threshold and known-advisory priority preserve visible coverage gaps", () => {
  const p = loadSample("complete").report.packages[0];
  PackageFinding.parse({ ...p, takeoverRiskScore: 39 });
  assert.equal(PackageFinding.safeParse({ ...p, takeoverRiskScore: 40 }).success, false);
  PackageFinding.parse({ ...p, takeoverRiskScore: 40, verdict: "ORANGE_SUSPICIOUS_RELEASE" });
  const known = { ...p, verdict: "RED_KNOWN_ADVISORY", checkCoverage: "limited",
    couldNotCheck: ["Source unavailable"], vulnerabilities: [{
      id: "SAMPLE", aliases: [], severity: "UNKNOWN", summary: "Test only",
      fixedVersion: null, referenceUrl: "https://example.invalid/",
    }] };
  PackageFinding.parse(known);
  assert.equal(PackageFinding.safeParse({ ...known, verdict: "GREY_INCOMPLETE" }).success, false);
  assert.equal(PackageFinding.safeParse({ ...known, vulnerabilities: [] }).success, false);
});

test("fakes preserve multiple versions, fail closed and respect cancellation", async () => {
  const controller = new AbortController();
  const ctx = fakeContext(controller.signal);
  const request = ScanRequest.parse(fakeDetection.loadPreset("preset-vulnerable-stack"));
  const { dependencies: [d] } = await fakeDetection.parseInput(request, ctx);
  const other = { ...d, versionSource: "exact" as const, version: "1.0.0" };
  const checks = await fakeDetection.checkAdvisories([d, other], ctx);
  assert.notEqual(packageKey(d), packageKey(other));
  assert.equal(Object.keys(checks).length, 2);
  assert.equal(checks[packageKey(d)].coverage, "failed");
  const evidence = await fakeDetection.inspectRelease(d, ctx);
  assert.ok(fakeDetection.scoreRelease(evidence).missingChecks.length);
  assert.equal(fakeDetection.suggestFix(d, evidence, []).recommendedVersion, null);
  assert.equal((await ctx.readMetadata({source:"PyPI",name:d.name})).ok, false);
  assert.equal((await ctx.callDiscovered({goal:"advisories",dependency:d})).ok, false);
  controller.abort();
  await assert.rejects(fakeDetection.parseInput(request, ctx), { name: "AbortError" });
});

test("approval is separate from preview and investigation, with no live sender", async () => {
  const { report } = loadSample("complete");
  const selection = InvestigationRequest.parse({ scanId: report.scanId, packageKey: "sample" });
  const preview = { action: "preview" as const, ...selection };
  const approve = { action: "approve" as const, previewId: "sample" };
  AlertRequest.parse(preview);
  AlertRequest.parse(approve);
  assert.equal(AlertRequest.safeParse({ ...approve, ...selection }).success, false);
  assert.equal(AlertRequest.safeParse({ ...preview, destination: "other" }).success, false);
  AlertPreview.parse({ previewId: "sample", message: "SAMPLE", expiresAt: report.scannedAt });
  AlertApproval.parse({ status: "disabled", via: "sample" });
  ApiError.parse({ message: "Expired" });
  InvestigationResponse.parse({ investigation: { innocentExplanation: null, evidenceFor: [],
    evidenceAgainst: [], notFound: [] }, events: [] });
  const ctx = fakeContext();
  assert.equal((await fakeReview.preview(preview, ctx)).ok, false);
  assert.equal((await fakeReview.approve(approve, ctx)).ok, false);
  assert.equal((await fakeReview.investigate(selection, ctx)).ok, false);
});

test("mixed sample covers every verdict and the display cases P3 listed", () => {
  const { packages, target, combinedPatchDiff } = loadSample("mixed").report;
  assert.deepEqual([target.totalDependenciesScanned, target.deepInspectedCount, target.notChecked, packages.length],
    [42, 8, 34, 10]);
  assert.deepEqual(packages.map(p => [p.verdict, p.takeoverRiskScore, p.checkCoverage]), [
    ["RED_KNOWN_ADVISORY", 0, "full"], ["RED_KNOWN_ADVISORY", 10, "limited"],
    ["ORANGE_SUSPICIOUS_RELEASE", 65, "full"], ["ORANGE_SUSPICIOUS_RELEASE", 40, "limited"],
    ["GREEN_NO_SIGNALS", 25, "full"], ["GREEN_NO_SIGNALS", 0, "full"], ["GREEN_NO_SIGNALS", 0, "limited"],
    ["GREY_INCOMPLETE", 20, "limited"], ["GREY_INCOMPLETE", 0, "failed"], ["GREY_INCOMPLETE", 0, "limited"],
  ]);
  const [known, unfixed, suspicious, threshold, below, clean, python, , failed, range] = packages;
  assert.equal(known.remediation.action, "UPGRADE");
  assert.ok(known.vulnerabilities[0].fixedVersion && known.remediation.patchDiff);
  assert.equal(combinedPatchDiff, known.remediation.patchDiff);
  assert.equal(unfixed.vulnerabilities[0].fixedVersion, null);
  assert.match(unfixed.vulnerabilities[0].summary, /<img /);
  assert.ok(suspicious.behavioralSignals.some(s => s.before === ""));
  assert.ok(suspicious.behavioralSignals.some(s => s.sourceUrl === null));
  assert.ok(suspicious.investigation!.evidenceFor.length && suspicious.investigation!.notFound.length);
  assert.notEqual(threshold.remediation.action, "REVIEW_PREVIOUS");
  assert.equal(below.name, clean.name);
  assert.notEqual(below.currentVersion, clean.currentVersion);
  assert.equal(python.ecosystem, "PyPI");
  assert.equal(failed.name.length, 214);
  assert.ok(failed.couldNotCheck.length > 1);
  assert.deepEqual([range.currentVersion, range.declaredRange], [null, "^3.0.0"]);
  for (const p of packages)
    assert.equal(p.takeoverRiskScore, p.behavioralSignals.reduce((sum, s) => sum + s.weight, 0), p.name);
});

test("empty sample is complete and the suspicious replay has its advisory check disabled", () => {
  const empty = loadSample("empty").report;
  assert.deepEqual([empty.packages, empty.incompleteReasons, empty.target.totalDependenciesScanned], [[], [], 0]);
  const [p] = loadSample("replay-suspicious").report.packages;
  assert.equal(p.verdict, "ORANGE_SUSPICIOUS_RELEASE");
  assert.ok(p.checksRun.includes("Advisory checks disabled"));
  assert.ok(!p.couldNotCheck.some(g => /advisor/i.test(g)));
});

test("a finding gives the same package key as its dependency, for exact versions and ranges", () => {
  const { packages } = loadSample("mixed").report;
  const keys = packages.map(p => packageKey({ ...p, version: p.currentVersion }));
  assert.equal(new Set(keys).size, packages.length);
  for (const p of [packages[4], packages[9]]) {
    // Listing only the four fields is the type check. The full dependency must agree.
    const fields = { ecosystem: p.ecosystem, name: p.name, version: p.currentVersion, declaredRange: p.declaredRange };
    const dependency: Dependency = { ...fields, sourceFile: "package.json", isDirect: true, versionSource: p.versionSource };
    assert.equal(packageKey(fields), packageKey(dependency));
  }
  assert.equal(keys[4], '["npm","sample-two-versions","2.0.0"]');
  assert.equal(keys[9], '["npm","sample-range-only","^3.0.0"]');
});
