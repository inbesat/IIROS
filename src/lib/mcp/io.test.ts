import assert from "node:assert/strict";
import test from "node:test";
import { fakeReads } from "../../../fixtures/fake-reads.ts";
import { parseInput } from "../parsers/index.ts";
import { metadataURL, packageName } from "./io.ts";

const allowed = (name: string) => packageName.safeParse(name).success;

test("npm scopes may contain dots", () => {
  for (const name of ["@jsonjoy.com/base64", "@a.b.c/d.e", "@scope/a", "a", "lodash.merge"]) assert.ok(allowed(name), name);
});
test("a dot never lets a name point somewhere else", () => {
  for (const name of ["@../x", "@./x", "@.a/b", "@a/..", "@a/.b", "@a/b/c", "@a.b/c/d", "@/x", "@a.b/", "@a.b", "..", ".a", "a/b",
    "@a.b/c?d", "@a.b/c#d", "@a.b\\c/d", "@a b/c", "@a.b/c\n"]) assert.ok(!allowed(name), JSON.stringify(name));
});
test("names over 214 characters are refused", () => {
  const scope = "@a.com/";
  assert.ok(allowed(scope + "b".repeat(214 - scope.length)));
  assert.ok(!allowed(scope + "b".repeat(215 - scope.length)));
});
test("a dotted scope stays one encoded part of the registry address, and is not a PyPI name", () => {
  assert.equal(metadataURL({ source: "npm registry", name: "@jsonjoy.com/base64", version: "1.1.2" }),
    "https://registry.npmjs.org/%40jsonjoy.com%2Fbase64/1.1.2");
  assert.throws(() => metadataURL({ source: "npm registry", name: "@../x" }));
  assert.throws(() => metadataURL({ source: "PyPI", name: "@jsonjoy.com/base64" }));
});
test("dotted scopes are read from every npm file", async () => {
  const name = "@jsonjoy.com/base64";
  for (const [manifestFilename, manifestContent] of [
    ["package.json", JSON.stringify({ dependencies: { [name]: "1.1.2" } })],
    ["package-lock.json", JSON.stringify({ packages: { ["node_modules/" + name]: { version: "1.1.2" } } })],
    ["yarn.lock", `"${name}@^1.1.2":\n  version "1.1.2"\n`],
    ["pnpm-lock.yaml", `lockfileVersion: '9.0'\npackages:\n  '${name}@1.1.2':\n    resolution: {integrity: sha512-aa==}\n`],
  ] as const) {
    const result = await parseInput({ inputType: "manifest_text", manifestFilename, manifestContent }, fakeReads().ctx);
    assert.deepEqual(result.dependencies.map(d => d.name + "@" + d.version), [name + "@1.1.2"], manifestFilename);
  }
});
