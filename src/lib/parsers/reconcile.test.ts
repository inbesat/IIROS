import assert from "node:assert/strict";
import test from "node:test";
import { fail, fakeReads } from "../../../fixtures/fake-reads.ts";
import { detection } from "../agent/detection.ts";
import { scan } from "../agent/pipeline.ts";
import { createContext } from "../mcp/context.ts";
import { NOT_FOUND } from "../mcp/io.ts";
import { metadataKey, packageKey } from "../schemas/ports.ts";
import { DependencyRiskReport, ManifestFilename } from "../schemas/scan.ts";
import { parseInput } from "./index.ts";
import { markerOf } from "./marker.ts";

const repo = { inputType: "github_url", githubUrl: "https://github.com/acme/demo" } as const;
const read = (files: Record<string, string | undefined>) => parseInput(repo, fakeReads(Object.fromEntries(
  ManifestFilename.options.map(name => ["raw:" + name, files[name] ?? { ...fail("unavailable"), message: NOT_FOUND }]))).ctx);
const poetry = '[[package]]\nname = "demo"\nversion = "1.0.0"\n';
const uv = poetry + 'source = { registry = "https://pypi.org/simple" }\n';
const pip = (url: string) => JSON.stringify({ _meta: { sources: [{ name: "index", url }] },
  default: { demo: { version: "==1.0.0", index: "index" } } });
const python = { "poetry.lock": poetry, "uv.lock": uv, "Pipfile.lock": pip("https://pypi.org/simple") };

test("a lock marker and a different requirement marker survive as separate declarations", async () => {
  const { dependencies } = await read({ "poetry.lock": poetry + "markers = \"os_name == 'nt'\"\n",
    "requirements.txt": 'demo==1.0.0; os_name=="posix"\n' });
  assert.deepEqual(dependencies.map(d => [d.sourceFile, markerOf(d)]),
    [["poetry.lock", "os_name == 'nt'"], ["requirements.txt", 'os_name=="posix"']]);
  assert.equal(new Set(dependencies.map(metadataKey)).size, 1);
  assert.equal(new Set(dependencies.map(packageKey)).size, 2);
});

for (const [name, lock] of Object.entries(python)) {
  test(name + " only covers requirements with a proven matching version and condition", async () => {
    const parsed = await read({ [name]: lock, "requirements.txt": [
      "demo>=2.0.0", "demo>=2.0.0", "demo==2.0.0", "demo>=1,<2", "demo[socks]>=1",
      "demo==1.0.0; os_name=='nt'", "demo==1.0.0; os_name=='nt'", "other==1.0.0", "bad==1.0.0;",
    ].join("\n") });
    const rows = parsed.dependencies;
    assert.equal(rows.length, 6);
    assert.equal(parsed.skipped.invalid, 1);
    const matched = rows.find(d => d.declaration === "demo[socks]>=1")!;
    assert.deepEqual([matched.sourceFile, matched.version, matched.versionSource, parsed.merge?.get(matched)?.declaredIn],
      [name, "1.0.0", "lock", "requirements.txt"]);
    const note = (range: string) => parsed.merge?.get(rows.find(d => d.declaredRange === range)!)?.gap ?? "";
    assert.match(note(">=2.0.0"), /conflict/);
    assert.match(note("==2.0.0"), /conflict/);
    assert.match(note(">=1,<2"), /uncertain/);
    assert.match(note("==1.0.0"), /missing/);
    assert.deepEqual(rows.filter(d => !d.version).map(d => d.declaredRange), [">=2.0.0", ">=1,<2"]);
    assert.equal(rows.find(d => markerOf(d))?.sourceFile, "requirements.txt");
  });
}

test("different poetry groups retain conditional and unconditional declarations", async () => {
  const groups = 'groups = ["main", "test", "docs"]\nmarkers = {main = "os_name == \'nt\'", test = "os_name == \'posix\'"}\n';
  const result = await read({ "poetry.lock": poetry + groups, "requirements.txt": "demo==1.0.0" });
  assert.deepEqual(result.dependencies.map(markerOf), ["os_name == 'nt'", "os_name == 'posix'", null]);
});

test("another file cannot reintroduce a name excluded by an index restriction", async () => {
  const privateUrl = "https://private.invalid/simple";
  for (const files of [
    { "requirements.txt": "demo==1.0.0\n--no-index", "uv.lock": uv },
    { "requirements.txt": "Demo==1.0.0", "uv.lock": uv.replace("https://pypi.org/simple", privateUrl) },
    { "requirements.txt": "demo>=1", "Pipfile.lock": pip(privateUrl) },
    { "requirements.txt": "demo==1.0.0", "poetry.lock": poetry + '[package.source]\ntype = "legacy"\nurl = "' + privateUrl + '"\n' },
  ]) {
    const result = await read(files);
    assert.deepEqual(result.dependencies, []);
    assert.ok(result.skipped.unsupported >= 2);
  }
});

const js = (dependencies: object, packages: object) => ({ "package.json": JSON.stringify({ dependencies }),
  "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages }) });

test("an empty lockfile leaves all direct declarations visible with a gap", async () => {
  const result = await read(js({ demo: "1.0.0", other: "^3.0.0" }, {}));
  assert.deepEqual(result.dependencies.map(d => [d.name, d.version, d.versionSource]), [["demo", "1.0.0", "exact"], ["other", null, "range"]]);
  for (const d of result.dependencies) assert.match(result.merge?.get(d)?.gap ?? "", /missing/);
});

test("a stale root version conflicts even if a workspace has the requested exact version", async () => {
  const result = await read(js({ a: "^2.0.0", b: "1.0.0", c: "latest" }, {
    "node_modules/a": { version: "1.1.0" }, "packages/app/node_modules/a": { version: "2.0.0" },
    "node_modules/b": { version: "2.0.0" }, "node_modules/c": { version: "1.0.0" },
    "node_modules/b/node_modules/a": { version: "1.1.0" },
  }));
  assert.equal(result.dependencies.length, 7);
  assert.deepEqual(result.dependencies.filter(d => d.sourceFile === "package.json").map(d => d.declaredRange), ["^2.0.0", "1.0.0", "latest"]);
  assert.equal(result.dependencies.filter(d => /conflict/.test(result.merge?.get(d)?.gap ?? "")).length, 2);
  assert.equal(result.dependencies.filter(d => d.name === "a" && d.version === "1.1.0").length, 1);
});

test("compatible development, optional and alias declarations retain lock sources and direct priority", async () => {
  const result = await read({ "package.json": JSON.stringify({ dependencies: { a: "^1.0.0", local: "npm:real@~4.0.0" },
    devDependencies: { a: "^1.0.0", dev: "2.0.0" }, optionalDependencies: { option: "^3.0.0" } }),
    "package-lock.json": JSON.stringify({ packages: {
      "node_modules/indirect": { version: "1.0.0" }, "node_modules/a": { version: "1.3.0" },
      "node_modules/local": { name: "real", version: "4.0.2" }, "node_modules/dev": { version: "2.0.0" },
      "node_modules/option": { version: "3.1.1" },
    } }) });
  assert.deepEqual(result.dependencies.map(d => d.name), ["a", "real", "dev", "option", "indirect"]);
  assert.match(result.dependencies[1].declaration!, /local/);
  assert.ok(result.dependencies.slice(0, 4).every(d => d.isDirect && d.versionSource === "lock" && result.merge?.get(d)?.declaredIn === "package.json"));
});

test("private registry and linked dependencies stay excluded during root reconciliation", async () => {
  const { dependencies, skipped } = await read(js({ secret: "1.0.0", local: "^1.0.0" }, {
    "node_modules/secret": { version: "1.0.0", resolved: "https://internal.invalid/secret" },
    "node_modules/local": { version: "1.0.0", link: true, resolved: "./lib" },
  }));
  assert.deepEqual(dependencies, []);
  assert.equal(skipped.unsupported, 4);
});

test("Yarn and pnpm preserve missing declarations and report conflicting specs", async () => {
  const manifest = JSON.stringify({ dependencies: { demo: "2.0.0", missing: "1.0.0" } });
  for (const [name, lock] of Object.entries({
    "yarn.lock": 'demo@^1.0.0:\n  version "1.0.0"\n',
    "pnpm-lock.yaml": "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      demo: 1.0.0\npackages:\n  demo@1.0.0:\n    resolution: {integrity: sha512-aa==}\n",
  })) {
    const result = await read({ [name]: lock, "package.json": manifest });
    assert.deepEqual(result.dependencies.map(d => d.version), ["1.0.0", "2.0.0", "1.0.0"]);
    assert.match(result.merge?.get(result.dependencies[1])?.gap ?? "", /conflict/);
    assert.match(result.merge?.get(result.dependencies[2])?.gap ?? "", /missing/);
  }
});

test("the report validates merged counts, file attribution and conflicts while reusing reads", async () => {
  const files: Record<string, string> = { "poetry.lock": poetry, "requirements.txt": "demo==1.0.0\ndemo==1.0.0; os_name=='nt'\ndemo>=2" };
  let registryReads = 0;
  let advisoryTargets = 0;
  const scope = createContext(new AbortController().signal, () => {}, false, { get: async url => {
    const path = new URL(String(url));
    if (path.hostname === "registry.npmjs.org" || path.hostname === "pypi.org") registryReads++;
    const data = files[path.pathname.split("/").at(-1)!];
    return data ? new Response(data) : new Response("", { status: 404 });
  } });
  try {
    const r = DependencyRiskReport.parse(await scan(repo, scope, { ...detection,
      async checkAdvisories(targets) {
        advisoryTargets = targets.filter(d => d.version).length;
        return Object.fromEntries(targets.map(d => [metadataKey(d), { coverage: d.version ? "full" : "failed", advisories: [], couldNotCheck: [] }]));
      },
    }));
    assert.equal(advisoryTargets, 1);
    assert.equal(registryReads, 1);
    assert.deepEqual(r.packages[0].sourceFiles, ["poetry.lock", "requirements.txt"]);
    assert.deepEqual(r.packages[1].sourceFiles, ["requirements.txt"]);
    assert.equal(r.target.coverage?.parsed, 3);
    assert.equal(r.target.coverage?.advisoryCompleted, 2);
    assert.ok(r.incompleteReasons.some(g => g.includes("conflict")));
    assert.ok(r.packages[2].couldNotCheck.some(g => g.includes("conflict")));
  } finally { await scope.close(); }
});

test("a nested exact version cannot consume an uncovered root declaration with the same metadata key", async () => {
  const result = await read(js({ demo: "1.0.0" }, { "node_modules/other/node_modules/demo": { version: "1.0.0" } }));
  assert.deepEqual(result.dependencies.map(d => d.sourceFile), ["package.json", "package-lock.json"]);
  assert.equal(new Set(result.dependencies.map(metadataKey)).size, 1);
  assert.equal(new Set(result.dependencies.map(packageKey)).size, 2);
  assert.match(result.merge?.get(result.dependencies[0])?.gap ?? "", /missing/);
});

test("overlapping JS manifests retain distinct ranges at one version and deduplicate identical specs", async () => {
  const parsed = await read({ ...js({}, { "node_modules/demo": { version: "1.2.3" } }),
    "package.json": JSON.stringify({ dependencies: { demo: "^1.0.0" }, devDependencies: { demo: "~1.2.0" },
      optionalDependencies: { demo: "^1.0.0" } }) });
  assert.deepEqual(parsed.dependencies.map(d => d.declaredRange).sort(), ["^1.0.0", "~1.2.0"]);
  assert.equal(new Set(parsed.dependencies.map(metadataKey)).size, 1);
  assert.equal(new Set(parsed.dependencies.map(packageKey)).size, 2);
});

test("custom Pipfile categories keep distinct marker conditions", async () => {
  const lock = JSON.parse(python["Pipfile.lock"]);
  lock.test = { demo: { version: "==1.0.0", markers: "os_name=='nt'" } };
  lock.docs = { demo: { version: "==1.0.0", markers: "os_name=='posix'" } };
  const result = await read({ "Pipfile.lock": JSON.stringify(lock), "requirements.txt": "demo==1.0.0" });
  assert.deepEqual(result.dependencies.map(markerOf).sort(), ["os_name=='nt'", "os_name=='posix'", null].sort());
});

test("two overlong conditions are counted separately and never treated as a single unconditional release", async () => {
  const marked = (suffix: string) => poetry + "markers = \"" + "a".repeat(400) + suffix + "\"\n";
  const result = await read({ "poetry.lock": marked("one") + marked("two") });
  assert.deepEqual(result.dependencies, []);
  assert.equal(result.skipped.invalid, 2);
});
