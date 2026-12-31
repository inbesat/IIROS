import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ProduckTraceExport, TraceEvent } from "../../src/lib/schemas/scan.ts";

const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

test("the minimum Node version has module.registerHooks, which the UI tests use", () => {
  const { node } = json("package.json").engines;
  assert.equal(node, ">=22.15.0");
  assert.equal(json("package-lock.json").packages[""].engines.node, node);
});

// Reserved domains never belong to anyone. The one GitHub address is npm's publishing robot.
const harmless = /@(?:[\w-]+\.)*(?:invalid|test|example|example\.(?:com|org|net))$|^npm-oidc-no-reply@github\.com$/i;

test("published data holds no real email address", () => {
  const found: string[] = [];
  let files = 0;
  for (const folder of ["demo", "eval", "fixtures", "samples", "traces"]) {
    for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(jsonl?|md|ts|txt)$/.test(entry.name) || entry.name.endsWith(".test.ts")) continue;
      files++;
      const path = join(entry.parentPath, entry.name);
      const addresses = readFileSync(path, "utf8").match(/[\w.%+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi) ?? [];
      // Name the file only, so a failure does not repeat the address.
      if (addresses.some(address => !harmless.test(address))) found.push(path);
    }
  }
  assert.ok(files > 20);
  assert.deepEqual(found, []);
});

test("the trace examples are valid exports", () => {
  const names = readdirSync("traces").filter(name => name.endsWith(".json"));
  const calls = Object.fromEntries(names.map(name => {
    const { summaryMetrics: m } = ProduckTraceExport.parse(json("traces/" + name));
    return [name, m.searchCalls + m.executeCalls];
  }));
  assert.ok(calls["live-npm-stack.json"] > 0 && calls["live-repository.json"] > 0);
  assert.deepEqual([calls["missing-produck-key.json"], calls["replay-axios.json"]], [0, 0]);
});

test("each trace's totals match its own events", () => {
  for (const name of readdirSync("traces").filter(name => name.endsWith(".json"))) {
    const { events, summaryMetrics: m } = ProduckTraceExport.parse(json("traces/" + name));
    const of = (type: TraceEvent["type"]) => events.filter(e => e.type === type);
    assert.deepEqual([m.searchCalls, m.executeCalls, m.quirksHealed],
      [of("mcp_search").length, of("mcp_execute").length, of("quirk_healed").length], name);
    if (!m.activity) continue;
    const successful = events.flatMap(e => e.type === "mcp_execute" && e.payload.status !== "failed" ? e.payload.servicesCalled : []);
    assert.deepEqual(m.activity.successful, [...new Set(successful)], name);
    assert.deepEqual([m.activity.direct, m.activity.mediated], [of("direct_call").length, m.searchCalls + m.executeCalls], name);
    assert.equal(m.activity.failed, events.filter(e => "status" in e.payload && e.payload.status === "failed").length, name);
  }
});

test("investigation examples hold one valid trace event per line", () => {
  const names = readdirSync("traces").filter(name => name.endsWith(".jsonl"));
  assert.ok(names.length);
  for (const name of names) {
    const lines = readFileSync("traces/" + name, "utf8").trimEnd().split("\n");
    assert.ok(lines.length && lines.every(line => TraceEvent.safeParse(JSON.parse(line)).success), name);
  }
});
