import assert from "node:assert/strict";
import test from "node:test";
import { dependency, fail, fakeReads, npmPackage, ok } from "../../../fixtures/fake-reads.ts";
import { scoreRelease } from "../agent/scoring.ts";
import { RepoMetadata } from "../schemas/scan.ts";
import { inspectRelease } from "./index.ts";
import { resolveRange } from "./versions.ts";

const day = (n: number) => new Date(Date.UTC(2026, 0, n)).toISOString();
const history: Parameters<typeof npmPackage>[1] = [
  ["0.9.0", day(1)], ["1.0.0", day(2)], ["1.1.0", day(12)], ["1.2.0-beta.1", day(15)], ["1.2.0", day(22)]];
const demo = (changes: Record<string, unknown> | null = {}, extra: typeof history = []) =>
  npmPackage("demo", [...history, ["1.2.1", day(32), changes], ...extra]);
const inspect = (metadata: Record<string, unknown>, discovered = {}, version: string | null = "1.2.1") => {
  const reads = fakeReads(metadata, discovered);
  return inspectRelease(dependency("demo", version), reads.ctx).then(evidence => ({ evidence, ...reads }));
};
const tags = (...names: string[]) => () => ok(names.map(name => ({ name })));

test("a full npm record becomes a release with its earlier baseline", async () => {
  const { evidence, calls } = await inspect({ "npm registry:demo": demo({}, [["1.3.0", day(40)], ["2.0.0", day(41)]]) },
    { repository: () => ok({ full_name: "acme/demo", archived: true }) });
  assert.deepEqual(evidence.release, { version: "1.2.1", publishedAt: day(32), publisher: "ana <ana@example.com>",
    trustedPublisher: false, provenance: false, gitHead: "a".repeat(40), matchingSource: null,
    dependencies: { old: "^1.0.0" }, dependencyFirstPublishedAt: {}, installHooks: [], dependenciesWithInstallHooks: [] });
  assert.deepEqual(evidence.baseline.map(r => r.version), ["1.2.0", "1.1.0", "1.0.0"]);
  assert.deepEqual(evidence.repoMetadata, { repoUrl: "https://github.com/acme/demo", lastReleaseDate: day(22),
    dormancyGapDays: 10, latestAuthor: "ana", isArchived: null, maintainerCount: 2 });
  assert.deepEqual(calls, [], "the scan looks up archived status later, with spare calls");
  assert.deepEqual(evidence.couldNotCheck, []);
  assert.deepEqual(scoreRelease(evidence), { signals: [], score: 0, missingChecks: [] });
});
test("trusted publishing, provenance and install hooks are read, without script bodies", async () => {
  const { evidence } = await inspect({ "npm registry:demo": demo({
    _npmUser: { name: "GitHub Actions", email: "ci@example.com", trustedPublisher: { id: "github" } },
    dist: { tarball: "x", integrity: "y", attestations: { url: "z" } },
    scripts: { postinstall: "node evil.js", test: "x", preinstall: "true" } }) });
  assert.equal(evidence.release?.trustedPublisher, true);
  assert.equal(evidence.release?.provenance, true);
  assert.deepEqual(evidence.release?.installHooks, ["preinstall", "postinstall"]);
  assert.ok(!JSON.stringify(evidence).includes("evil"));
});
test("missing publisher and dist fields are unknown, not absent", async () => {
  const { evidence } = await inspect({ "npm registry:demo": demo({ _npmUser: undefined, dist: undefined }) });
  const r = evidence.release!;
  assert.deepEqual([r.publisher, r.trustedPublisher, r.provenance, r.installHooks, r.dependencies],
    [null, null, null, null, null]);
});
test("publisher text cannot forge an email or carry control characters", async () => {
  const { evidence } = await inspect({ "npm registry:demo": demo({
    _npmUser: { name: "eve <ana@example.com>\n", email: "eve@example.com" } }) });
  assert.equal(evidence.release?.publisher, "eve ana@example.com <eve@example.com>");
});

test("a removed version is reported as removed", async () => {
  const { evidence } = await inspect({ "npm registry:demo": demo(null) });
  assert.equal(evidence.release, null);
  assert.match(evidence.couldNotCheck.join(), /removed from the registry/);
  assert.equal(scoreRelease(evidence).missingChecks.length, 8);
});
test("a version the registry never listed is reported", async () => {
  const { evidence } = await inspect({ "npm registry:demo": demo() }, {}, "7.7.7");
  assert.equal(evidence.release, null);
  assert.match(evidence.couldNotCheck.join(), /not listed/);
});
test("failed, denied and malformed reads leave the release unknown", async () => {
  for (const answer of [fail("unavailable"), fail("denied"), fail("budget"), fail("timeout"), { name: "demo" },
    { ...demo(), name: "other" }, { ...demo(), versions: [] }]) {
    const { evidence } = await inspect({ "npm registry:demo": answer });
    assert.equal(evidence.release, null);
    assert.ok(evidence.couldNotCheck.length);
    RepoMetadata.parse(evidence.repoMetadata);
  }
});
test("an unresolved range makes no requests", async () => {
  const { evidence, reads, calls } = await inspect({}, {}, null);
  assert.equal(evidence.release, null);
  assert.match(evidence.couldNotCheck.join(), /Exact version unknown/);
  assert.equal(reads.length + calls.length, 0);
});
test("cancellation is not turned into a gap", async () => {
  const { ctx } = fakeReads({}, {}, AbortSignal.abort());
  await assert.rejects(inspectRelease(dependency("demo", "1.2.1"), ctx), { name: "AbortError" });
});

const fresh = (range = "^4.2.0") => demo({ dependencies: { old: "^1.0.0", fresh: range } });
const hook = { scripts: { postinstall: "x" } };
test("a new dependency gets its first publish date from versions, never from created", async () => {
  const added = npmPackage("fresh", [["4.2.0", day(30)], ["4.2.1", day(31), hook], ["4.2.2", day(35)]]);
  added.time.created = day(50);
  const { evidence } = await inspect({ "npm registry:demo": fresh(), "npm registry:fresh": added });
  assert.deepEqual(evidence.release?.dependencyFirstPublishedAt, { fresh: day(30) });
  assert.deepEqual(evidence.release?.dependenciesWithInstallHooks, ["fresh"]);
  assert.deepEqual(scoreRelease(evidence).signals.map(s => s.signalId), ["NEW_YOUNG_DEPENDENCY", "NEW_INSTALL_SCRIPT"]);
});
test("hooks are read from the version that would have been installed", async () => {
  const added = npmPackage("fresh", [["4.2.0", day(30), hook], ["4.2.1", day(31)], ["5.0.0", day(31), hook]]);
  const { evidence } = await inspect({ "npm registry:demo": fresh(), "npm registry:fresh": added });
  assert.deepEqual(evidence.release?.dependenciesWithInstallHooks, []);
});
test("unknown dependency details stay unknown", async () => {
  const removed = npmPackage("fresh", [["4.2.0", day(30)], ["4.2.1", day(31), null]]);
  const plain = npmPackage("fresh", [["4.2.1", day(31)]]);
  for (const [range, answer] of [["^4.2.0", fail("unavailable")], ["^4.2.0", removed], [">=4 || 3", plain]] as const) {
    const { evidence } = await inspect({ "npm registry:demo": fresh(range), "npm registry:fresh": answer });
    assert.equal(evidence.release?.dependenciesWithInstallHooks, null, range);
    assert.ok(evidence.couldNotCheck.some(c => c.includes("fresh")));
  }
});
test("a dependency from git or a URL is never looked up by name", async () => {
  for (const range of ["git+https://x.example/fresh.git", "user/repo", "npm:other@1.0.0"]) {
    const { evidence, reads } = await inspect({ "npm registry:demo": fresh(range) });
    assert.deepEqual(reads, ["npm registry:demo"]);
    assert.equal(evidence.release?.dependencyFirstPublishedAt.fresh, null);
    assert.equal(evidence.release?.dependenciesWithInstallHooks, null);
  }
});
test("lookups for new dependencies are bounded", async () => {
  const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => ["n" + i, "1.0.0"]));
  const { evidence, reads } = await inspect({ "npm registry:demo": demo({ dependencies: many }) });
  assert.equal(reads.length, 6);
  assert.equal(evidence.release?.dependenciesWithInstallHooks, null);
});

test("tags decide the source check only when gitHead is missing", async () => {
  const noHead = { "npm registry:demo": demo({ gitHead: undefined }) };
  const source = async (discovered: object) => (await inspect(noHead, discovered)).evidence.release?.matchingSource;
  assert.equal(await source({ tags: tags("v1.2.1", "v1.2.0") }), true);
  assert.equal(await source({ tags: tags("demo@1.2.1", "x") }), true);
  assert.equal(await source({ tags: tags("v1.2.0", "v1.1.0") }), false);
  assert.equal(await source({ tags: tags(...Array.from({ length: 10 }, (_, i) => "v3." + i)) }), null);
  assert.equal(await source({ tags: tags("v1.2.0") }), null, "a single tag may be a reduced retry page");
  assert.equal(await source({}), null);
  const withHead = await inspect({ "npm registry:demo": demo() }, { tags: tags("v1.2.0", "v1.1.0") });
  assert.ok(!withHead.calls.some(c => c.goal === "tags"));
});
test("a repository outside GitHub is not queried", async () => {
  for (const url of ["https://github.com.evil.example/a/b", "https://gitlab.com/a/b", "javascript:x", 5]) {
    const { evidence, calls } = await inspect({ "npm registry:demo": demo({ gitHead: undefined, repository: { url } }) });
    assert.equal(evidence.repoMetadata.repoUrl, null);
    assert.equal(calls.length, 0);
  }
});

const file = (date: string) => [{ upload_time_iso_8601: date, yanked: false }];
const pypi = {
  "PyPI:demo": { info: { name: "Demo", project_urls: { Source: "https://github.com/acme/demo" } },
    releases: { "1.0": file(day(1)), "1.1": file(day(5)), "1.2rc1": file(day(6)), "1.2": file(day(9)), "1.3": [] } },
  "PyPI:demo@1.2": { info: { name: "demo", version: "1.2", requires_dist: ["old>=1", "Fresh_Dep (>=2)", 'x; extra == "y"'] } },
  "PyPI:demo@1.1": { info: { name: "demo", version: "1.1", requires_dist: ["old>=1"] } },
  "PyPI:fresh-dep": { info: { name: "fresh-dep" }, releases: { "2.0": file(day(8)) } },
};
const inspectPyPI = (metadata: Record<string, unknown>, version = "1.2") =>
  inspectRelease(dependency("demo", version, { ecosystem: "PyPI" }), fakeReads(metadata).ctx);
test("PyPI gives dates and dependencies, and says what it cannot show", async () => {
  const evidence = await inspectPyPI(pypi);
  const r = evidence.release!;
  assert.deepEqual([r.publisher, r.trustedPublisher, r.provenance, r.installHooks, r.dependenciesWithInstallHooks],
    [null, null, null, null, null]);
  assert.deepEqual(Object.keys(r.dependencies!), ["old", "fresh-dep"]);
  assert.deepEqual(r.dependencyFirstPublishedAt, { "fresh-dep": day(8) });
  assert.deepEqual(evidence.baseline.map(b => [b.version, b.dependencyFirstPublishedAt]), [["1.1", {}], ["1.0", {}]]);
  assert.ok(evidence.couldNotCheck.some(c => c.includes("PyPI does not show")));
  const score = scoreRelease(evidence);
  assert.deepEqual(score.signals.map(s => s.signalId), ["NEW_YOUNG_DEPENDENCY"]);
});
test("PyPI releases without files, or with unknown requirements, stay unknown", async () => {
  assert.equal((await inspectPyPI(pypi, "1.3")).release, null);
  const evidence = await inspectPyPI({ ...pypi, "PyPI:demo@1.2": { info: { name: "demo", version: "1.2", requires_dist: null } } });
  assert.equal(evidence.release?.dependencies, null);
});

test("simple ranges resolve, others are left unknown", () => {
  const all = ["0.2.3", "0.2.9", "0.3.0", "1.2.3", "1.2.9", "1.9.0", "2.0.0-rc.1", "2.0.0"];
  for (const [range, expected] of [["1.2.3", "1.2.3"], ["=1.2.3", "1.2.3"], ["^1.2.3", "1.9.0"], ["~1.2.3", "1.2.9"],
    ["^0.2.3", "0.2.9"], ["^0.0.3", null], ["^3.0.0", null], [">=1", undefined], ["1.x", undefined], ["*", undefined],
    ["latest", undefined]] as const) assert.equal(resolveRange(range, all), expected, range);
});
