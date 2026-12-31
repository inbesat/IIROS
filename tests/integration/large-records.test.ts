import assert from "node:assert/strict";
import test from "node:test";
import { npmPackage } from "../../fixtures/fake-reads.ts";
import { readDirect } from "../../src/lib/mcp/io.ts";
import { createContext } from "../../src/lib/mcp/context.ts";
import { npmReader } from "../../src/lib/mcp/npm.ts";

const tricky = { name: "demo", readme: 'a "quoted" } , { \\', "dist-tags": { latest: "1.0.1" }, time: { "1.0.0": "2025-01-01T00:00:00Z" },
  versions: {
    "1.0.0": { scripts: { test: 'echo "}" , \\"{', postinstall: "node x" }, description: "x".repeat(50), dist: { tarball: "t", unpackedSize: 1 } },
    "1.0.1": { dependencies: { a: "^1" }, maintainers: [{ name: "é😀" }] }, "__proto__": { gitHead: "x" },
  }, users: { a: true } };
const read = (text: string, size: number) => {
  const reader = npmReader();
  for (let i = 0; i < text.length; i += size) reader.push(text.slice(i, i + size));
  return reader.end();
};
const signal = new AbortController().signal;
const page = (body: BodyInit) => (async () => new Response(body, { headers: { "Content-Type": "application/json" } })) as typeof fetch;

test("a record reads the same however it is split, and only fields the checks use are kept", () => {
  const text = JSON.stringify(tricky).replace("}}", '},"__proto__":{"gitHead":"x"}}');
  const whole = read(text, text.length);
  for (const size of [1, 2, 3, 7, 64]) assert.deepEqual(read(text, size), whole);
  assert.deepEqual(read(JSON.stringify(tricky, null, 2), 5).time, tricky.time);
  const versions = whole.versions as Record<string, unknown>;
  assert.deepEqual(versions["1.0.0"], { scripts: tricky.versions["1.0.0"].scripts, dist: { tarball: "t" } });
  assert.deepEqual(versions["1.0.1"], tricky.versions["1.0.1"]);
  assert.deepEqual([whole.name, whole["dist-tags"], "readme" in whole, "users" in whole], ["demo", { latest: "1.0.1" }, false, false]);
});
test("a cut or malformed record is an error, never a shorter record", () => {
  const text = JSON.stringify(tricky);
  for (let end = 0; end < text.length; end++) assert.throws(() => read(text.slice(0, end), 16));
  for (const bad of ["[]", "null", '{"name":}', '{"name" "demo"}', text + "x", text + text, '{"versions":{"1.0.0":{]}}}']) assert.throws(() => read(bad, 4));
});
test("a record larger than the old 4 MiB limit is read", async () => {
  const data = npmPackage("demo", [["1.0.0", "2025-01-01T00:00:00Z"]]);
  const body = JSON.stringify({ readme: "x".repeat(6 * 1048576), ...data });
  const result = await readDirect({ source: "npm registry", name: "demo" }, signal, page(body)) as { name: string; versions: object };
  assert.deepEqual([result.name, Object.keys(result.versions)], ["demo", ["1.0.0"]]);
});
test("a record without an end stops at the npm limit and says so", async () => {
  let sent = 0;
  const block = new Uint8Array(1048576).fill(32);
  const endless = new ReadableStream<Uint8Array>({ pull(c) { sent++; c.enqueue(block); } });
  const scope = createContext(signal, () => {}, false, { get: page(endless) });
  const result = await scope.ctx.readMetadata({ source: "npm registry", name: "demo" });
  await scope.close();
  assert.ok(!result.ok && result.message === "Metadata exceeds 48 MiB");
  assert.ok(sent < 55);
});
test("a share of the time ends one stage and leaves the rest for the next", async () => {
  const scope = createContext(signal, () => {}, false, { get: page("{}"), softMs: 400 });
  const ask = () => scope.ctx.readMetadata({ source: "npm registry", name: "demo" });
  await scope.bounded({ remaining: 10, share: 0.25 }, async () => {
    await new Promise(r => setTimeout(r, 150));
    assert.ok(scope.budgetExhausted());
    const late = await ask();
    assert.ok(!late.ok && late.reason === "budget");
  });
  assert.ok(!scope.budgetExhausted());
  assert.ok((await ask()).ok);
  await scope.close();
});
