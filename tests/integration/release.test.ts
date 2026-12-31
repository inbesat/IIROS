import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

test("the minimum Node version has module.registerHooks, which the UI tests use", () => {
  const { node } = json("package.json").engines;
  assert.equal(node, ">=22.15.0");
  assert.equal(json("package-lock.json").packages[""].engines.node, node);
});
