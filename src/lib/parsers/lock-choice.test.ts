import assert from "node:assert/strict";
import test from "node:test";
import { fail, fakeReads } from "../../../fixtures/fake-reads.ts";
import { NOT_FOUND } from "../mcp/io.ts";
import { ManifestFilename } from "../schemas/scan.ts";
import { parseInput } from "./index.ts";

const missing = { ...fail("unavailable"), message: NOT_FOUND };
async function read(files: Record<string, unknown>) {
  const { ctx } = fakeReads(Object.fromEntries(ManifestFilename.options.map(name => ["raw:" + name, files[name] ?? missing])));
  const r = await parseInput({ inputType: "github_url", githubUrl: "https://github.com/acme/demo" }, ctx);
  return { names: r.dependencies.map(d => `${d.name}@${d.version ?? d.declaredRange}`).sort(), warnings: (r.warnings ?? []).join(" "),
    notes: (r.notes ?? []).join(" "), unreadable: r.unreadable, skipped: r.skipped, r };
}
const manifest = (dependencies: object, more: object = {}) => JSON.stringify({ dependencies, ...more });
const npm = (packages: Record<string, string>) => JSON.stringify({ lockfileVersion: 3,
  packages: Object.fromEntries(Object.entries(packages).map(([name, version]) => ["node_modules/" + name, { version }])) });
const yarn = (packages: Record<string, string>) => "# yarn lockfile v1\n" +
  Object.entries(packages).map(([name, version]) => `\n${name}@^${version}:\n  version "${version}"\n`).join("");
const pnpm = (packages: Record<string, string>) => "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n" +
  Object.entries(packages).map(([name, version]) => `      ${name}:\n        specifier: ^${version}\n        version: ${version}\n`).join("") +
  "packages:\n" + Object.entries(packages).map(([name, version]) => `  ${name}@${version}:\n    resolution: {integrity: sha512-aa==}\n`).join("");
const emptyNpm = '{"lockfileVersion":3,"packages":{"":{}}}';
const emptyYarn = "# yarn lockfile v1\n";
const demo = { demo: "1.2.0" };
const wants = { demo: "^1.0.0" };

test("an empty Yarn lockfile does not hide a populated pnpm lockfile", async () => {
  const { names, notes, r } = await read({ "yarn.lock": emptyYarn, "pnpm-lock.yaml": pnpm(demo), "package.json": manifest(wants) });
  assert.deepEqual(names, ["demo@1.2.0"]);
  assert.equal(r.dependencies[0].sourceFile, "pnpm-lock.yaml");
  assert.match(notes, /used pnpm-lock\.yaml.*yarn\.lock \(lists no packages\)/);
});
test("an empty lockfile never makes a populated package.json look empty", async () => {
  for (const files of [{ "package-lock.json": emptyNpm }, { "yarn.lock": emptyYarn }]) {
    const { names, warnings } = await read({ ...files, "package.json": manifest(wants) });
    assert.deepEqual(names, ["demo@^1.0.0"]);
    assert.match(warnings, /lists no packages, but package\.json declares/);
  }
});
test("a broken preferred lockfile falls back to one that can be read, and stays visible", async () => {
  const { names, unreadable, notes } = await read({ "package-lock.json": "{broken", "yarn.lock": yarn(demo), "package.json": manifest(wants) });
  assert.deepEqual(names, ["demo@1.2.0"]);
  assert.deepEqual(unreadable, ["package-lock.json"]);
  assert.match(notes, /used yarn\.lock/);
});
test("a valid packageManager decides between usable lockfiles without a warning", async () => {
  const files = { "package-lock.json": npm({ demo: "1.0.1" }), "yarn.lock": yarn({ demo: "1.0.2" }), "pnpm-lock.yaml": pnpm({ demo: "1.0.3" }) };
  for (const [manager, version] of [["pnpm@9.1.0", "1.0.3"], ["yarn@4.2.0", "1.0.2"], ["npm@10.0.0", "1.0.1"], ["pnpm@9.1.0+sha512.abc", "1.0.3"]]) {
    const { names, warnings, notes } = await read({ ...files, "package.json": manifest(wants, { packageManager: manager }) });
    assert.deepEqual(names, ["demo@" + version], manager);
    assert.equal(warnings, "", manager);
    assert.match(notes, /package\.json names/, manager);
  }
});
test("several usable lockfiles without a package manager are reported as ambiguous", async () => {
  const locks = { "package-lock.json": npm(demo), "yarn.lock": yarn({ demo: "1.3.0" }) };
  for (const more of [{}, { packageManager: "pnpm" }, { packageManager: 5 }, { packageManager: "evil <b>@1.0.0" }]) {
    const { names, warnings } = await read({ ...locks, "package.json": manifest(wants, more) });
    assert.deepEqual(names, ["demo@1.2.0"]);
    assert.match(warnings, /used package-lock\.json.*Not used: yarn\.lock.*may differ/);
    assert.doesNotMatch(warnings, /evil/);
  }
  assert.match((await read(locks)).warnings, /used package-lock\.json/);
});
test("without a package manager, a lockfile that misses declared packages loses to one that has them", async () => {
  const { names, warnings } = await read({ "package-lock.json": npm({ old: "1.0.0" }), "pnpm-lock.yaml": pnpm({ demo: "1.2.0", other: "2.0.0" }),
    "package.json": manifest({ demo: "^1.0.0", other: "^2.0.0" }) });
  assert.deepEqual(names, ["demo@1.2.0", "other@2.0.0"]);
  assert.match(warnings, /covers 2 of 2 packages declared in package\.json\. package-lock\.json covers 0 of 2\./);
});
test("a named package manager wins even when its lockfile is stale, and the mismatch is reported", async () => {
  const { names, r } = await read({ "yarn.lock": yarn({ old: "1.0.0" }), "package-lock.json": npm(demo),
    "package.json": manifest(wants, { packageManager: "yarn@1.22.0" }) });
  assert.deepEqual(names, ["demo@^1.0.0", "old@1.0.0"]);
  assert.match([...r.merge!.values()].map(n => n.gap).join(" "), /missing from the selected lockfile/);
});
test("a named package manager without a usable lockfile falls back with a warning", async () => {
  const named = manifest(wants, { packageManager: "yarn@4.0.0" });
  assert.match((await read({ "package-lock.json": npm(demo), "package.json": named })).warnings, /names yarn, but yarn\.lock was not found/);
  const empty = await read({ "yarn.lock": emptyYarn, "package-lock.json": npm(demo), "package.json": named });
  assert.deepEqual(empty.names, ["demo@1.2.0"]);
  assert.match(empty.warnings, /names yarn, but yarn\.lock lists no packages/);
  assert.match((await read({ "yarn.lock": "broken", "package-lock.json": npm(demo), "package.json": named })).warnings, /yarn\.lock could not be used/);
  assert.match((await read({ "package-lock.json": npm(demo), "package.json": manifest(wants, { packageManager: "bun@1.1.0" }) })).warnings,
    /names bun, whose lockfile this scan does not read/);
});
test("an unreadable lockfile of another manager is only a note when the named one works", async () => {
  const { unreadable, warnings, notes } = await read({ "yarn.lock": "broken", "pnpm-lock.yaml": pnpm(demo),
    "package.json": manifest(wants, { packageManager: "pnpm@9.0.0" }) });
  assert.deepEqual([unreadable, warnings], [[], ""]);
  assert.match(notes, /yarn\.lock \(could not be read\)/);
});
test("Python lockfiles follow the same rules", async () => {
  const poetry = (version: string) => `[[package]]\nname = "demo"\nversion = "${version}"\n`;
  const uv = poetry("1.1.0") + 'source = { registry = "https://pypi.org/simple" }\n';
  const both = await read({ "uv.lock": uv, "poetry.lock": poetry("1.2.0") });
  assert.deepEqual(both.names, ["demo@1.1.0"]);
  assert.match(both.warnings, /used uv\.lock.*Not used: poetry\.lock/);
  const broken = await read({ "uv.lock": "{broken", "poetry.lock": poetry("1.2.0"), "requirements.txt": "demo>=1.0" });
  assert.deepEqual([broken.names, broken.unreadable], [["demo@1.2.0"], ["uv.lock"]]);
  const empty = await read({ "Pipfile.lock": '{"_meta":{"sources":[]},"default":{},"develop":{}}', "requirements.txt": "demo==1.0" });
  assert.deepEqual(empty.names, ["demo@1.0"]);
  assert.match(empty.warnings, /Pipfile\.lock lists no packages, but requirements\.txt declares/);
});
test("a name that any lockfile takes from a private registry is never looked up", async () => {
  const secret = JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/internal": { version: "1.0.0", resolved: "https://npm.private.invalid/x.tgz" } } });
  const { names, skipped } = await read({ "package-lock.json": secret, "yarn.lock": yarn({ internal: "1.0.0", demo: "1.2.0" }),
    "package.json": manifest({ internal: "^1.0.0", demo: "^1.0.0" }) });
  assert.deepEqual(names, ["demo@1.2.0"]);
  assert.ok(skipped.unsupported >= 2);
});
test("no usable lockfile leaves the declarations, and an empty project stays empty", async () => {
  const none = await read({ "yarn.lock": "broken", "package-lock.json": "{", "package.json": manifest(wants) });
  assert.deepEqual([none.names, none.unreadable], [["demo@^1.0.0"], ["package-lock.json", "yarn.lock"]]);
  for (const files of [{ "package.json": "{}" }, { "package.json": "{}", "package-lock.json": emptyNpm }, { "package.json": "{}", "yarn.lock": emptyYarn }]) {
    const { names, warnings, notes, unreadable } = await read(files);
    assert.deepEqual([names, warnings, notes, unreadable], [[], "", "", []]);
  }
});
test("workspaces keep the root lockfile, and are reported when nothing lists their packages", async () => {
  const root = JSON.stringify({ private: true, workspaces: ["packages/*"] });
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { "": { workspaces: ["packages/*"] }, "packages/app": { dependencies: wants },
    "node_modules/app": { link: true, resolved: "packages/app" }, "node_modules/demo": { version: "1.2.0" } } });
  const full = await read({ "package.json": root, "package-lock.json": lock });
  assert.deepEqual([full.names, full.warnings], [["demo@1.2.0"], ""]);
  assert.match((await read({ "package.json": root })).warnings, /uses workspaces/);
  assert.match((await read({ "package.json": root, "yarn.lock": emptyYarn })).warnings, /uses workspaces/);
});

const pasted = (content: object, filename: "package.json" | "package-lock.json" = "package.json") =>
  parseInput({ inputType: "manifest_text", manifestFilename: filename, manifestContent: JSON.stringify(content) }, fakeReads().ctx);
const list = (r: Awaited<ReturnType<typeof pasted>>) => r.dependencies.map(d => `${d.name}@${d.version ?? d.declaredRange}`);
test("optionalDependencies replaces a dependency of the same name, as npm does", async () => {
  const r = await pasted({ dependencies: { a: "1.0.0", b: "1.0.0" }, optionalDependencies: { a: "2.0.0" } });
  assert.deepEqual(list(r).sort(), ["a@2.0.0", "b@1.0.0"]);
  assert.match(r.notes!.join(" "), /1 package is in both dependencies and optionalDependencies/);
  assert.deepEqual((await pasted({ dependencies: { a: "1.0.0" }, optionalDependencies: { b: "1.0.0" } })).notes ?? [], []);
});
test("the override also applies to aliases and to sources that are not a registry", async () => {
  assert.deepEqual(list(await pasted({ dependencies: { a: "1.0.0" }, optionalDependencies: { a: "npm:real@2.0.0" } })), ["real@2.0.0"]);
  const git = await pasted({ dependencies: { a: "1.0.0" }, optionalDependencies: { a: "git+https://git.invalid/a.git" } });
  assert.deepEqual([list(git), git.skipped.unsupported], [[], 1]);
});
test("other groups keep both declarations", async () => {
  const r = await pasted({ dependencies: { a: "1.0.0" }, devDependencies: { a: "2.0.0" }, peerDependencies: { c: "^3.0.0" }, peerDependenciesMeta: { c: { optional: true } } });
  assert.deepEqual(list(r).sort(), ["a@1.0.0", "a@2.0.0", "c@^3.0.0"]);
});
test("the override reconciles with the lockfile, and other locked versions stay", async () => {
  const groups = { dependencies: { a: "^1.0.0" }, optionalDependencies: { a: "^2.0.0" } };
  const lock = { lockfileVersion: 3, packages: { "": groups, "node_modules/a": { version: "2.1.0" }, "node_modules/b": { version: "1.0.0" }, "node_modules/b/node_modules/a": { version: "1.5.0" } } };
  const { names, r } = await read({ "package.json": JSON.stringify(groups), "package-lock.json": JSON.stringify(lock) });
  assert.deepEqual(names, ["a@1.5.0", "a@2.1.0", "b@1.0.0"]);
  assert.equal(r.dependencies.filter(d => d.isDirect).length, 1);
  assert.deepEqual([...r.merge!.values()].filter(n => n.gap), []);
  const direct = (await pasted(lock, "package-lock.json")).dependencies.find(d => d.isDirect);
  assert.equal(direct?.declaredRange, "^2.0.0");
});

test("the reason given is the reason that decided", async () => {
  const two = manifest({ demo: "^1.0.0", other: "^1.0.0" });
  const [all, some] = [{ demo: "1.2.0", other: "1.0.0" }, { demo: "1.2.0" }];
  const first = await read({ "package-lock.json": npm(all), "yarn.lock": yarn(some), "package.json": two });
  assert.match(first.warnings, /used package-lock\.json, because it covers 2 of 2 packages declared in package\.json\. yarn\.lock covers 1 of 2\./);
  assert.doesNotMatch(first.warnings, /fixed order/);
  const last = await read({ "package-lock.json": npm(some), "yarn.lock": yarn(some), "pnpm-lock.yaml": pnpm(all), "package.json": two });
  assert.match(last.warnings, /used pnpm-lock\.yaml, because it covers 2 of 2 .*package-lock\.json covers 1 of 2, yarn\.lock covers 1 of 2\./);
  const tie = await read({ "package-lock.json": npm(some), "yarn.lock": yarn(all), "pnpm-lock.yaml": pnpm(all), "package.json": two });
  assert.match(tie.warnings, /used yarn\.lock, because it comes first in our fixed order among those that cover 2 of 2 packages declared in package\.json\. package-lock\.json covers 1 of 2\./);
  const equal = await read({ "package-lock.json": npm(all), "yarn.lock": yarn(all), "package.json": two });
  assert.match(equal.warnings, /used package-lock\.json, because it comes first in our fixed order among those that cover 2 of 2/);
  const nothing = await read({ "package-lock.json": npm(all), "yarn.lock": yarn(all), "package.json": "{}" });
  assert.match(nothing.warnings, /because it comes first in our fixed order\. No declared packages were available to compare\./);
});
test("a named package manager with lower coverage still wins, and the report says what it misses", async () => {
  const { names, notes, warnings } = await read({ "package-lock.json": npm({ demo: "1.2.0", other: "1.0.0" }), "yarn.lock": yarn({ demo: "1.1.0" }),
    "package.json": manifest({ demo: "^1.0.0", other: "^1.0.0" }, { packageManager: "yarn@1.22.0" }) });
  assert.deepEqual(names, ["demo@1.1.0", "other@^1.0.0"]);
  assert.match(notes, /used yarn\.lock, because package\.json names yarn\. It covers 1 of 2 packages declared in package\.json, and package-lock\.json covers 2 of 2\./);
  assert.equal(warnings, "");
});
test("Python lockfiles are explained the same way, without naming a private package", async () => {
  const uv = (packages: string[], url = "https://pypi.org/simple") => "version = 1\n" + packages.map(name => `[[package]]\nname = "${name}"\nversion = "1.1.0"\nsource = { registry = "${url}" }\n`).join("");
  const poetry = '[[package]]\nname = "demo"\nversion = "1.2.0"\n\n[metadata]\nlock-version = "2.0"\n';
  const { warnings } = await read({ "uv.lock": uv(["demo", "other"]), "poetry.lock": poetry, "requirements.txt": "demo>=1.0\nother>=1.0" });
  assert.match(warnings, /used uv\.lock, because it covers 2 of 2 packages declared in requirements\.txt\. poetry\.lock covers 1 of 2\./);
  const hidden = await read({ "uv.lock": uv(["internal-tool", "demo"], "https://pypi.private.invalid/simple"), "poetry.lock": poetry, "requirements.txt": "demo>=1.0\ninternal-tool>=1.0" });
  assert.doesNotMatch(hidden.warnings + hidden.notes, /internal-tool/);
});
test("a version that the lockfile contradicts is a declaration, not a second install", async () => {
  const { r } = await read({ "package.json": manifest({ demo: "1.0.0" }), "package-lock.json": npm(demo) });
  assert.deepEqual(r.dependencies.map(d => [d.version, d.versionSource]).sort(), [["1.0.0", "exact"], ["1.2.0", "lock"]]);
  assert.match([...r.merge!.values()].map(n => n.gap).join(), /Version conflict between declaration and lockfile\. The declared version is listed, but the lockfile does not install it\./);
});
