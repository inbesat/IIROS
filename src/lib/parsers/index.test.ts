import assert from "node:assert/strict";
import test from "node:test";
import { fail, fakeReads } from "../../../fixtures/fake-reads.ts";
import { NOT_FOUND } from "../mcp/io.ts";
import { ManifestFilename, ScanRequest } from "../schemas/scan.ts";
import { parseInput } from "./index.ts";

type Filename = (typeof ManifestFilename.options)[number];
function parse(manifestFilename: Filename, content: unknown) {
  const manifestContent = typeof content === "string" ? content : JSON.stringify(content);
  return parseInput({ inputType: "manifest_text", manifestFilename, manifestContent }, fakeReads().ctx);
}
const brief = (r: Awaited<ReturnType<typeof parse>>) =>
  r.dependencies.map(d => `${d.name}@${d.version ?? d.declaredRange} ${d.versionSource}${d.isDirect ? " direct" : ""}`);
const none = { unsupported: 0, invalid: 0, truncated: 0 };

const registry = (name: string, version: string) =>
  ({ version, resolved: `https://registry.npmjs.org/${name}/-/x-${version}.tgz` });
const lock = {
  name: "app", lockfileVersion: 3,
  packages: {
    "": { dependencies: { a: "^1.0.0", "@scope/b": "~2.0.0" }, devDependencies: { alias: "npm:real@^4.0.0" } },
    "node_modules/x": registry("x", "3.0.0"),
    "node_modules/a": registry("a", "1.2.0"),
    "node_modules/@scope/b": registry("@scope/b", "2.0.1"),
    "node_modules/@scope/b/node_modules/a": registry("a", "0.9.0"),
    "node_modules/alias": { name: "real", ...registry("real", "4.0.0") },
  },
};

test("lockfile v3: scoped names, aliases, nested versions, direct first", async () => {
  const result = await parse("package-lock.json", lock);
  assert.deepEqual(brief(result), ["a@1.2.0 lock direct", "@scope/b@2.0.1 lock direct", "real@4.0.0 lock direct",
    "x@3.0.0 lock", "a@0.9.0 lock"]);
  assert.equal(result.dependencies[0].declaredRange, "^1.0.0");
  assert.equal(result.dependencies[3].declaredRange, null);
  assert.deepEqual(result.skipped, none);
});
test("lockfile v2 reads packages and ignores the legacy tree", async () => {
  const result = await parse("package-lock.json", { ...lock, lockfileVersion: 2, dependencies: { old: { version: "9.0.0" } } });
  assert.equal(result.dependencies.length, 5);
});
test("lockfile v1 walks nested dependencies", async () => {
  const result = await parse("package-lock.json", { lockfileVersion: 1, dependencies: {
    a: { version: "1.0.0", requires: { b: "^2.0.0" }, dependencies: { b: { version: "2.0.0" } } },
    b: { version: "1.0.0" }, git: { version: "git+ssh://git@github.com/x/y.git#abc" },
    alias: { version: "npm:real@4.0.0" } } });
  assert.deepEqual(brief(result).sort(), ["a@1.0.0 lock direct", "b@1.0.0 lock", "b@2.0.0 lock", "real@4.0.0 lock direct"]);
  assert.equal(result.skipped.unsupported, 1);
});
test("lockfile entries from other sources are skipped, because npm may hold a different package", async () => {
  const result = await parse("package-lock.json", { lockfileVersion: 3, packages: {
    "": { workspaces: ["packages/*"] },
    "packages/own": { version: "1.0.0", dependencies: { a: "^1.0.0" } },
    "node_modules/own": { resolved: "packages/own", link: true },
    "node_modules/git": { version: "1.0.0", resolved: "git+ssh://git@github.com/x/y.git#abc" },
    "node_modules/private": { version: "1.0.0", resolved: "https://npm.internal.example/private/-/p.tgz" },
    "node_modules/lookalike": { version: "1.0.0", resolved: "https://registry.npmjs.org.evil.example/p.tgz" },
    "node_modules/a": registry("a", "1.0.0"),
    "node_modules/bundled": { version: "2.0.0", inBundle: true } } });
  assert.deepEqual(brief(result), ["a@1.0.0 lock direct", "bundled@2.0.0 lock"]);
  assert.deepEqual(result.skipped, { ...none, unsupported: 4 });
});
test("lockfile entries with bad names or versions are counted as invalid", async () => {
  const result = await parse("package-lock.json", '{"packages":{"node_modules/__proto__":{"version":"1.0.0"},' +
    '"node_modules/a b":{"version":"1.0.0"},"node_modules/c":{"version":"one"},"node_modules/d":null,' +
    '"node_modules/e":{"version":"1.0.0"}}}');
  assert.deepEqual(brief(result), ["e@1.0.0 lock"]);
  assert.equal(result.skipped.invalid, 4);
  assert.equal(({} as Record<string, unknown>).version, undefined);
});

test("package.json keeps ranges unresolved and reads exact pins", async () => {
  const result = await parse("package.json", {
    dependencies: { a: "^1.0.0", b: "2.0.0", c: "=3.0.0", d: "*", e: "latest", f: "", g: "npm:real@^4.0.0" },
    devDependencies: { h: "1.x", b: "2.0.0" }, optionalDependencies: { i: ">=1 <2" }, peerDependencies: { a: "^1.0.0" } });
  assert.deepEqual(brief(result), ["a@^1.0.0 range direct", "b@2.0.0 exact direct", "c@3.0.0 exact direct",
    "d@* range direct", "e@latest range direct", "f@* range direct", "real@^4.0.0 range direct",
    "h@1.x range direct", "i@>=1 <2 range direct"]);
  assert.ok(result.dependencies.every(d => (d.version === null) === (d.versionSource === "range")));
});
test("package.json file, git and URL entries are skipped", async () => {
  const result = await parse("package.json", { dependencies: { a: "file:../a", b: "git+https://x.example/b.git",
    c: "https://x.example/c.tgz", d: "user/repo", e: "workspace:*", f: "link:../f", ok: "1.0.0", bad: 5 } });
  assert.deepEqual(brief(result), ["ok@1.0.0 exact direct"]);
  assert.deepEqual(result.skipped, { unsupported: 6, invalid: 1, truncated: 0 });
});

test("requirements.txt reads pins, extras, markers, comments and hashes", async () => {
  const result = await parse("requirements.txt", [
    "# comment", "", "Flask==3.0.0", "requests[socks,security] == 2.32.3 ; python_version >= '3.8'  # why",
    "ruamel_yaml===0.18.6", "numpy==1.26.4 \\", "    --hash=sha256:aaaa \\", "    --hash=sha256:bbbb",
    "jinja2>=3,<4", "django==4.2.*", "click", "multi==1.0,!=1.1"].join("\r\n"));
  assert.deepEqual(brief(result), ["flask@3.0.0 exact direct", "requests@2.32.3 exact direct",
    "ruamel-yaml@0.18.6 exact direct", "numpy@1.26.4 exact direct", "jinja2@>=3,<4 range direct",
    "django@==4.2.* range direct", "click@null range direct", "multi@==1.0,!=1.1 range direct"]);
  assert.ok(result.dependencies.every(d => d.ecosystem === "PyPI"));
  assert.deepEqual(result.skipped, none);
});
test("requirements.txt skips includes, editables and URLs", async () => {
  const result = await parse("requirements.txt", ["-r base.txt", "-c limits.txt", "-e .", "--editable ./x",
    "pkg @ https://x.example/p.whl", "https://x.example/p.whl", "git+https://x.example/y.git", "./local", "a==1.0",
    "== broken", "--pre"].join("\n"));
  assert.deepEqual(brief(result), ["a@1.0 exact direct"]);
  assert.deepEqual(result.skipped, { unsupported: 8, invalid: 1, truncated: 0 });
});
test("a private package index makes every requirement unsupported", async () => {
  for (const option of ["--index-url https://pypi.internal.example/simple", "-i https://x.example/simple",
    "--extra-index-url=https://x.example/simple", "--find-links ./wheels", "--no-index", "--no-index --find-links ./wheels",
    "--pre --no-index", "--index-url https://pypi.org/simple --no-index", "--pre --extra-index-url https://x.example/simple"]) {
    const result = await parse("requirements.txt", `secret-tool==1.0\n${option}\nother==2.0`);
    assert.deepEqual(brief(result), [], option);
    assert.equal(result.skipped.unsupported, 3, option);
  }
  const official = await parse("requirements.txt", "--index-url https://pypi.org/simple\na==1.0");
  assert.deepEqual(brief(official), ["a@1.0 exact direct"]);
});
test("a requirement keeps its environment marker, and unconditional entries retain their own rows", async () => {
  const marker = "python_version < '3.8'";
  const result = await parse("requirements.txt", [`a==1.0 ; ${marker} --hash=sha256:aa`, `b>=1;${marker}`, `c ; ${marker}`,
    "d==1.0;", `e==1.0 ; ${marker}`, "e==1.0", "f==1.0", `f==1.0 ; ${marker}`,
    "g==1.0 ; python_version < '3'", "g==2.0 ; python_version >= '3'"].join("\n"));
  assert.deepEqual(result.dependencies.map(d => [d.name, d.version, d.declaredRange]), [
    ["a", "1.0", "==1.0 ; " + marker], ["b", null, ">=1 ; " + marker], ["c", null, "; " + marker],
    ["e", "1.0", "==1.0 ; " + marker], ["e", "1.0", "==1.0"], ["f", "1.0", "==1.0"],
    ["f", "1.0", "==1.0 ; " + marker], ["g", "1.0", "==1.0 ; python_version < '3'"],
    ["g", "2.0", "==2.0 ; python_version >= '3'"]]);
});

test("repeated entries collapse, 500 are kept and the rest are counted", async () => {
  const lines = Array.from({ length: 502 }, (_, i) => `p${i}==1.0`);
  const result = await parse("requirements.txt", [...lines, "p1==1.0"].join("\n"));
  assert.equal(result.dependencies.length, 500);
  assert.equal(result.skipped.truncated, 2);
});
test("truncation keeps direct dependencies", async () => {
  const packages: Record<string, unknown> = { "": { dependencies: { zz: "1" } } };
  for (let i = 0; i < 500; i++) packages["node_modules/p" + i] = { version: "1.0.0" };
  packages["node_modules/zz"] = { version: "1.0.0" };
  const result = await parse("package-lock.json", { packages });
  assert.equal(result.dependencies[0].name, "zz");
  assert.equal(result.skipped.truncated, 1);
});
test("unreadable manifests are rejected without echoing their contents", async () => {
  for (const content of ["{secret", "[]", "null", "5"])
    await assert.rejects(parse("package.json", content), e => e instanceof Error && !e.message.includes("secret"));
  await assert.rejects(parse("package-lock.json", {}), /package-lock\.json/);
});

const repo: ScanRequest = { inputType: "github_url", githubUrl: "https://github.com/acme/demo.git/" };
test("a repository is read from its lockfile first, with Python alongside", async () => {
  const { ctx, reads } = fakeReads({ "raw:package-lock.json": JSON.stringify(lock), "raw:requirements.txt": "flask==3.0.0",
    "raw:package.json": '{"dependencies":{"a":"^1.0.0"}}' });
  const result = await parseInput(repo, ctx);
  assert.equal(result.dependencies.length, 6);
  assert.deepEqual(reads.sort(), ["raw:Pipfile.lock", "raw:package-lock.json", "raw:package.json", "raw:poetry.lock", "raw:requirements.txt", "raw:uv.lock"]);
});
test("a repository without a readable lockfile falls back to package.json", async () => {
  for (const missing of [fail("unavailable"), "{broken"]) {
    const { ctx } = fakeReads({ "raw:package-lock.json": missing, "raw:package.json": '{"dependencies":{"a":"^1.0.0"}}' });
    assert.deepEqual(brief(await parseInput(repo, ctx)), ["a@^1.0.0 range direct"]);
  }
});
test("a repository names files that failed or were unreadable, and stays silent about missing ones", async () => {
  const missing = { ...fail("unavailable"), message: NOT_FOUND };
  const manifest = '{"dependencies":{"a":"^1.0.0"}}';
  const unreadable = async (files: Record<string, unknown>) => (await parseInput(repo, fakeReads({
    ...Object.fromEntries(ManifestFilename.options.map(name => ["raw:" + name, missing])), ...files }).ctx)).unreadable;
  assert.deepEqual(await unreadable({ "raw:package-lock.json": missing, "raw:requirements.txt": missing, "raw:package.json": manifest }), []);
  assert.deepEqual(await unreadable({ "raw:package-lock.json": fail("timeout"), "raw:requirements.txt": missing, "raw:package.json": manifest }),
    ["package-lock.json"]);
  assert.deepEqual(await unreadable({ "raw:package-lock.json": "{broken", "raw:requirements.txt": fail("unavailable"), "raw:package.json": manifest }),
    ["package-lock.json", "requirements.txt"]);
  assert.deepEqual(await unreadable({ "raw:package-lock.json": missing, "raw:requirements.txt": "flask==3.0.0", "raw:package.json": fail("budget") }),
    ["package.json"]);
});
test("a repository with nothing readable is an error, not an empty result", async () => {
  await assert.rejects(parseInput(repo, fakeReads().ctx), /No supported manifest/);
});
test("the repository address reaches the transport as separate parts", async () => {
  const { ctx } = fakeReads();
  const seen: unknown[] = [];
  await assert.rejects(parseInput(repo, { ...ctx, readMetadata: async r => { seen.push(r); return fail("unavailable"); } }));
  assert.deepEqual(seen[0], { source: "raw.githubusercontent.com", owner: "acme", repo: "demo", ref: "HEAD",
    filename: "package-lock.json" });
});

test("presets: replay stays offline, old stack is exact, live repository is fetched", async () => {
  const replay = fakeReads();
  const cases = await parseInput({ inputType: "preset", presetId: "preset-axios-replay" }, replay.ctx);
  assert.deepEqual(brief(cases), ["axios@1.14.1 replay direct", "axios@0.30.4 replay direct"]);
  const old = await parseInput({ inputType: "preset", presetId: "preset-vulnerable-stack" }, replay.ctx);
  assert.ok(old.dependencies.length >= 3 && old.dependencies.every(d => d.versionSource === "exact"));
  assert.deepEqual(replay.reads, []);
  const live = fakeReads({ "raw:package-lock.json": JSON.stringify(lock) });
  assert.equal((await parseInput({ inputType: "preset", presetId: "preset-live-repo" }, live.ctx)).dependencies.length, 5);
});
test("a cancelled scan stops before parsing", async () => {
  const { ctx } = fakeReads({}, {}, AbortSignal.abort());
  await assert.rejects(parseInput({ inputType: "manifest_text", manifestFilename: "package.json", manifestContent: "{}" }, ctx),
    { name: "AbortError" });
});
