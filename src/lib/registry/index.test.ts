import assert from "node:assert/strict";
import test from "node:test";
import { dependency, fail, fakeReads, npmPackage, ok } from "../../../fixtures/fake-reads.ts";
import { scoreRelease } from "../agent/scoring.ts";
import { RepoMetadata } from "../schemas/scan.ts";
import { inspectRelease, newestRelease } from "./index.ts";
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

type PyFile = { filename: string; "upload-time": string; provenance?: string | null };
/** One release in PyPI's index: a wheel unless told otherwise, then a source archive. */
const files = (version: string, date: string, { proof = true, wheel = true, name = "demo" } = {}): PyFile[] =>
  [...(wheel ? [`${name}-${version}-py3-none-any.whl`] : []), `${name}-${version}.tar.gz`].map((filename, i) => ({
    filename, "upload-time": date.replace(".000Z", `.00${i}000Z`), provenance: proof ? "https://pypi.org/integrity/x" : null }));
const pyIndex = (name: string, list: PyFile[], versions = ["1.0", "1.1", "1.2rc1", "1.2", "1.3"]) => ({ name, versions, files: list });
/** Wheels with these tags, then a source archive. */
const wheels = (version: string, date: string, tags: string[], name = "demo"): PyFile[] =>
  [...tags.map(t => `${name}-${version}-${t}.whl`), `${name}-${version}.tar.gz`].map(filename => ({ filename, "upload-time": date, provenance: null }));
const source = { project_urls: { Source: "https://github.com/acme/demo" } };
const pyDetail = (version: string, requires_dist: string[] | null) => ({ info: { name: "demo", version, requires_dist, ...source } });
const history1 = [...files("1.0", day(1)), ...files("1.1", day(5)), ...files("1.2rc1", day(6))];
const pypi = {
  "PyPI:demo": pyIndex("demo", [...history1, ...files("1.2", day(9))]),
  "PyPI:demo@1.2": pyDetail("1.2", ["old>=1", "Fresh_Dep (>=2)", 'x; extra == "y"']),
  "PyPI:demo@1.1": pyDetail("1.1", ["old>=1"]),
  "PyPI:fresh-dep": pyIndex("fresh-dep", files("2.0", day(8), { name: "fresh_dep" }), ["2.0"]),
};
const inspectPyPI = (metadata: Record<string, unknown>, version = "1.2") =>
  inspectRelease(dependency("demo", version, { ecosystem: "PyPI" }), fakeReads(metadata).ctx);
const essential = /^(LOST_TRUSTED_PUBLISHING|NEW_YOUNG_DEPENDENCY|NEW_INSTALL_SCRIPT):/;
const ids = (evidence: Parameters<typeof scoreRelease>[0]) => scoreRelease(evidence).signals.map(s => s.signalId);
const missing = (evidence: Parameters<typeof scoreRelease>[0]) => scoreRelease(evidence).missingChecks.filter(m => essential.test(m));

test("PyPI gives dates, upload proof and dependencies, and says what it cannot show", async () => {
  const evidence = await inspectPyPI(pypi);
  const r = evidence.release!;
  assert.deepEqual([r.publishedAt, r.publisher, r.trustedPublisher, r.provenance, r.installHooks, r.dependenciesWithInstallHooks],
    [day(9), null, true, true, null, []]);
  assert.equal(r.buildFromSource, "not_needed");
  assert.deepEqual(Object.keys(r.dependencies!), ["old", "fresh-dep"]);
  assert.deepEqual(r.dependencyFirstPublishedAt, { "fresh-dep": day(8) });
  assert.deepEqual(evidence.baseline.map(b => [b.version, b.publishedAt, b.provenance, b.dependencyFirstPublishedAt]),
    [["1.1", day(5), true, {}], ["1.0", day(1), true, {}]]);
  assert.equal(evidence.repoMetadata.repoUrl, "https://github.com/acme/demo");
  assert.ok(evidence.couldNotCheck.some(c => c.includes("PyPI does not show")));
  assert.deepEqual(ids(evidence), ["NEW_YOUNG_DEPENDENCY"]);
  assert.deepEqual(missing(evidence), []);
  assert.ok(evidence.couldNotCheck.some(c => /depend on the environment/.test(c)));
});
test("a Python release that lost its upload proof is flagged, one that never had it is not", async () => {
  const same = { "PyPI:demo@1.2": pyDetail("1.2", ["old>=1"]) };
  const lost = await inspectPyPI({ ...pypi, ...same, "PyPI:demo": pyIndex("demo", [...history1, ...files("1.2", day(9), { proof: false })]) });
  assert.equal(lost.release!.provenance, false);
  assert.deepEqual(ids(lost), ["LOST_TRUSTED_PUBLISHING"]);
  const never = await inspectPyPI({ ...pypi, ...same, "PyPI:demo": pyIndex("demo",
    ["1.0", "1.1", "1.2"].flatMap((v, i) => files(v, day(1 + 4 * i), { proof: false }))) });
  assert.deepEqual([ids(never), missing(never)], [[], []]);
});
test("upload proof on only some files, or absent from the index format, stays unknown", async () => {
  const mixed = files("1.2", day(9));
  mixed[1].provenance = null;
  const old = files("1.2", day(9)).map(({ provenance, ...rest }) => (void provenance, rest));
  for (const list of [mixed, old]) {
    const evidence = await inspectPyPI({ ...pypi, "PyPI:demo": pyIndex("demo", [...history1, ...list]) });
    assert.deepEqual([evidence.release!.provenance, evidence.release!.trustedPublisher], [null, null]);
    assert.ok(missing(evidence).some(m => m.startsWith("LOST_TRUSTED_PUBLISHING")));
  }
});
test("a source archive alone leaves install code and an empty requirement list unknown", async () => {
  const evidence = await inspectPyPI({ ...pypi, "PyPI:demo@1.2": pyDetail("1.2", null),
    "PyPI:demo": pyIndex("demo", [...history1, ...files("1.2", day(9), { wheel: false })]) });
  assert.deepEqual([evidence.release!.dependencies, evidence.release!.installHooks], [null, null]);
  assert.ok(missing(evidence).some(m => m.startsWith("NEW_INSTALL_SCRIPT")));
  assert.ok(evidence.couldNotCheck.some(c => /source archive/.test(c)));
});
test("a null requirement list means none only when the first upload was a wheel", async () => {
  const evidence = await inspectPyPI({ ...pypi, "PyPI:demo@1.2": pyDetail("1.2", null), "PyPI:demo@1.1": pyDetail("1.1", null) });
  assert.deepEqual(evidence.release!.dependencies, {});
  assert.deepEqual(missing(evidence), []);
  const sourceFirst = files("1.2", day(9)).reverse().map((f, i) => ({ ...f, "upload-time": day(9 + i) }));
  const absent = { info: { name: "demo", version: "1.2", ...source } };
  for (const change of [{ "PyPI:demo": pyIndex("demo", [...history1, ...sourceFirst]) }, { "PyPI:demo@1.2": absent }]) {
    const unknown = await inspectPyPI({ ...pypi, "PyPI:demo@1.2": pyDetail("1.2", null), ...change });
    assert.equal(unknown.release!.dependencies, null);
    assert.ok(missing(unknown).some(m => m.startsWith("NEW_YOUNG_DEPENDENCY")));
  }
  const declared = await inspectPyPI({ ...pypi, "PyPI:demo@1.2": pyDetail("1.2", []) });
  assert.deepEqual(declared.release!.dependencies, {});
});
test("a new Python dependency without a wheel, or behind an upper limit, keeps install code unknown", async () => {
  for (const change of [{ "PyPI:fresh-dep": pyIndex("fresh-dep", files("2.0", day(8), { wheel: false, name: "fresh_dep" }), ["2.0"]) },
    { "PyPI:fresh-dep": pyIndex("fresh-dep", wheels("2.0", day(8), ["cp313-cp313-win_amd64"], "fresh_dep"), ["2.0"]) },
    { "PyPI:demo@1.2": pyDetail("1.2", ["old>=1", "Fresh_Dep<3"]) }])
    assert.equal((await inspectPyPI({ ...pypi, ...change })).release!.dependenciesWithInstallHooks, null);
});
test("a Python release is compared with the previous one on how much it relies on a source build", async () => {
  const universal = ["py3-none-any"], platform = ["cp313-cp313-win_amd64", "cp313-cp313-manylinux_2_17_x86_64"];
  const cases: [string, string[], string[], string | null, boolean][] = [
    ["platform wheels before and now", platform, platform, "some_systems", true],
    ["source only before and now", [], [], "required", true],
    ["wheels added", [], platform, "some_systems", true],
    ["universal wheel dropped for platform wheels", universal, platform, "some_systems", false],
    ["all wheels dropped", universal, [], "required", false],
    ["platform wheels dropped", platform, [], "required", false],
  ];
  for (const [name, before, now, build, compared] of cases) {
    const evidence = await inspectPyPI({ "PyPI:demo@1.2": pyDetail("1.2", []), "PyPI:demo@1.1": pyDetail("1.1", []),
      "PyPI:demo": pyIndex("demo", [...wheels("1.0", day(1), universal), ...wheels("1.1", day(5), before), ...wheels("1.2", day(9), now)]) });
    assert.equal(evidence.release!.buildFromSource, build, name);
    assert.equal(evidence.release!.installHooks, null, name);
    assert.deepEqual(missing(evidence), compared ? [] : ["NEW_INSTALL_SCRIPT: install scripts could not be compared"], name);
    assert.ok(evidence.couldNotCheck.some(c => /build/.test(c)), name);
  }
});
test("a Python version with no files left is reported as removed", async () => {
  const removed = await inspectPyPI(pypi, "1.3");
  assert.equal(removed.release, null);
  assert.ok(removed.couldNotCheck.includes("This version was removed from the registry"));
});
test("old archive names still map to their version", async () => {
  const evidence = await inspectPyPI({ ...pypi, "PyPI:demo": pyIndex("Demo", [...files("1.0", day(1), { name: "Demo", proof: false }),
    { filename: "Demo-1.1-py2.7.egg", "upload-time": day(4), provenance: null },
    { filename: "Demo-1.1.win32.exe", "upload-time": day(5), provenance: null }, ...files("1.2", day(9))]) });
  assert.deepEqual(evidence.baseline.map(b => [b.version, b.publishedAt]), [["1.1", day(4)], ["1.0", day(1)]]);
});

test("simple ranges resolve, others are left unknown", () => {
  const all = ["0.2.3", "0.2.9", "0.3.0", "1.2.3", "1.2.9", "1.9.0", "2.0.0-rc.1", "2.0.0"];
  for (const [range, expected] of [["1.2.3", "1.2.3"], ["=1.2.3", "1.2.3"], ["^1.2.3", "1.9.0"], ["~1.2.3", "1.2.9"],
    ["^0.2.3", "0.2.9"], ["^0.0.3", null], ["^3.0.0", null], [">=1", undefined], ["1.x", undefined], ["*", undefined],
    ["latest", undefined]] as const) assert.equal(resolveRange(range, all), expected, range);
});

test("registry selection checks identity, scope, PyPI normalization and release syntax", () => {
  const latest = { name: "@a.b/alpha", version: "1.0.0" };
  assert.equal(newestRelease("npm", latest.name, latest), latest.version);
  for (const payload of [{ ...latest, name: "@b/alpha" }, { version: latest.version },
    { ...latest, version: "1.0" }, { ...latest, version: "1.0.0; other" }])
    assert.equal(newestRelease("npm", latest.name, payload), null);
  assert.equal(newestRelease("npm", "alpha", { name: "beta", version: "1.0.0" }), null);
  const index = pyIndex("Demo.App", files("1.2", day(9), { name: "demo_app" }));
  assert.equal(newestRelease("PyPI", "demo-app", index), "1.2");
  for (const payload of [{ ...index, name: "another-app" }, { ...index, name: undefined },
    { ...index, files: files("1.2", day(9), { name: "other" }) },
    { ...index, files: files("1.2.1", day(9), { name: "demo_app" }) },
    { ...index, files: index.files.map(f => ({ ...f, yanked: true })) }])
    assert.equal(newestRelease("PyPI", "demo-app", payload), null);
});

test("detail records with a conflicting identity cannot contribute requirements or repository links", async () => {
  const isolated = { ...pypi, "PyPI:demo@1.1": pyDetail("1.1", ["old"]) };
  for (const name of [undefined, "other"]) {
    const detail = { info: { ...pyDetail("1.2", ["other"]).info, name } };
    const result = await inspectPyPI({ ...isolated, "PyPI:demo@1.2": detail });
    assert.equal(result.release?.dependencies, null);
    assert.equal(result.repoMetadata.repoUrl, null);
  }
  for (const changes of [{ name: "other" }, { version: "1.2.0" }]) {
    const { evidence } = await inspect({ "npm registry:demo": demo(changes) });
    assert.equal(evidence.release, null);
    assert.equal(evidence.repoMetadata.repoUrl, null);
  }
});

test("PyPI distribution availability never predicts the installed artifact or build hooks", async () => {
  const [wheel, sourceFile] = files("1.2", day(9));
  for (const [kind, list] of [
    ["wheel_only", [wheel]], ["source_only", [sourceFile]], ["mixed", [wheel, sourceFile]],
    ["unknown", [{ filename: "demo-1.2.egg" }]],
  ] as const) {
    const evidence = await inspectPyPI({ "PyPI:demo": { name: "demo", versions: ["1.2"], files: list } });
    assert.equal(evidence.repoMetadata.distributions, kind);
    assert.equal(evidence.release?.installHooks, null);
    assert.equal(evidence.release?.dependencies, null);
    assert.ok(missing(evidence).some(m => m.startsWith("NEW_INSTALL_SCRIPT:")));
    if (kind === "unknown") {
      assert.equal(evidence.release?.publishedAt, null);
      assert.equal(evidence.release.provenance, null);
    }
  }
});
