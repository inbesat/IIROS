import assert from "node:assert/strict";
import test from "node:test";
import { dependency } from "../../fixtures/fake-reads.ts";
import { createContext, type Dependencies } from "../../src/lib/mcp/context.ts";

const route = { count: 1, route: "osv:post:/v1/query", provider: "osv", method: "POST", auth: "public",
  path: "/v1/query", params: [], body: ["package", "version"] };
const pair = [dependency("a", "1.0.0", { sourceFile: "PRIVATE_FILE" }), dependency("b", "2.0.0")];
function scope(answer: unknown, changes: Partial<typeof route> = {}, budget = 80) {
  const codes: string[] = [];
  const s = createContext(new AbortController().signal, () => {}, false, { budget: { remaining: budget }, open: () => ({
    async call(name, code) { codes.push(name + " " + code); return name === "search" ? { ...route, ...changes } : answer; },
    async close() {} }) });
  return { s, codes };
}
const item = (body: unknown, status = 200, truncated = false) => ({ status, truncated, rawBytes: 1000, body });

test("one call carries the whole group over the approved route", async () => {
  const { s, codes } = scope([item({ vulns: [{ id: "GHSA-1" }] }), item({})]);
  const result = await s.ctx.lookUpGroup!(pair);
  assert.deepEqual(result, { ok: true, data: [{ vulns: [{ id: "GHSA-1" }] }, {}] });
  assert.equal(codes.length, 2);
  assert.ok(codes[1].includes('"osv:post:/v1/query"') && !codes[1].includes("PRIVATE_FILE"));
  assert.equal(s.budget.remaining, 78);
  const event = s.trace(crypto.randomUUID()).events.at(-1)!;
  assert.ok(event.type === "mcp_execute");
  assert.equal(event.payload.purpose, "known vulnerabilities for 2 package versions");
  assert.deepEqual([event.payload.status, event.payload.statusCode, event.payload.rawPayloadBytes], ["success", 200, 2000]);
  assert.ok(event.payload.compactPayloadBytes! > 0);
});
test("a failed, truncated or malformed answer becomes null, not an empty result", async () => {
  for (const bad of [item(null, 503), item({}, 200, true), item({ vulns: "x" }), item({ surprise: 1 })]) {
    const { s } = scope([item({}), bad]);
    assert.deepEqual(await s.ctx.lookUpGroup!(pair), { ok: true, data: [{}, null] });
    const event = s.trace(crypto.randomUUID()).events.at(-1)!;
    assert.ok(event.type === "mcp_execute" && event.payload.status === "failed");
  }
});
test("answers that do not line up with the group are refused", async () => {
  for (const answer of [[item({})], [item({}), item({}), item({})], {}, null])
    assert.equal((await scope(answer).s.ctx.lookUpGroup!(pair)).ok, false);
});
test("an unapproved route, a spent budget and a replay send no grouped call", async () => {
  const denied = scope([], { auth: "connect_required" });
  assert.equal((await denied.s.ctx.lookUpGroup!(pair)).ok, false);
  const spent = scope([], {}, 1);
  assert.equal((await spent.s.ctx.lookUpGroup!(pair)).ok, false);
  for (const { codes } of [denied, spent]) assert.equal(codes.filter(c => c.startsWith("execute")).length, 0);
  const replay: Dependencies = { open: () => assert.fail("no session expected") };
  assert.equal((await createContext(new AbortController().signal, () => {}, true, replay).ctx.lookUpGroup!(pair)).ok, false);
});
