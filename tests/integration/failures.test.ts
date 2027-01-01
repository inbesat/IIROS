import assert from "node:assert/strict";
import test from "node:test";
import { githubGap } from "../../src/lib/agent/repository.ts";
import { createContext } from "../../src/lib/mcp/context.ts";

const route = "github:get:/repos/{owner}/{repo}";
const found = { count: 1, provider: "github", method: "GET", path: "/repos/{owner}/{repo}", auth: "public", route, body: [],
  params: [{ name: "owner", location: "path", required: true }, { name: "repo", location: "path", required: true }] };
async function gap(reply: unknown, search: unknown = found) {
  const statuses: string[] = [];
  let recoveries = 0;
  let executions = 0;
  const { ctx } = createContext(new AbortController().signal, e => {
    if (e.type === "mcp_execute") statuses.push(e.payload.status);
    if (e.type === "quirk_healed") recoveries++;
  }, false, {
    open: () => ({ async call(name) {
      if (name === "search") return search;
      executions++;
      if (reply instanceof Error) throw reply;
      return reply;
    }, async close() {} }) });
  const result = await ctx.callDiscovered({ goal: "repository", owner: "a", repo: "b" });
  assert.equal(result.ok, false);
  return { text: result.ok ? "" : githubGap("repository", result), executions, statuses, recoveries };
}
const http = (status: number) => ({ status, truncated: false, body: null });

test("each Produck failure names its cause", async () => {
  const cases: [string, unknown, RegExp, number][] = [
    ["refused", http(401), /access refused, HTTP 401/, 1], ["refused", http(403), /access refused, HTTP 403/, 1],
    ["missing", http(404), /not found, HTTP 404/, 1], ["moved", http(301), /moved, HTTP 301/, 1],
    ["rejected", http(400), /request rejected, HTTP 400/, 1], ["rate", http(429), /rate limited, HTTP 429/, 1],
    ["provider", http(502), /provider error, HTTP 502/, 2], ["provider", http(500), /provider error, HTTP 500/, 1],
    ["busy", http(503), /provider error, HTTP 503/, 2], ["gateway", http(504), /provider error, HTTP 504/, 2],
    ["moved for now", http(307), /moved, HTTP 307/, 1], ["moved for good", http(308), /moved, HTTP 308/, 1],
    ["empty", { status: 200, truncated: false, body: null }, /unreadable answer/, 1],
    ["truncated", { status: 200, truncated: true, body: { full_name: "a/b" } }, /incomplete answer/, 1],
    ["shape", { status: 200, truncated: false, body: [] }, /unreadable answer/, 1],
    ["envelope", { nonsense: true }, /unreadable answer/, 1],
    ["timeout", Object.assign(Error("x"), { name: "TimeoutError" }), /timeout/, 1],
    ["connection", Error("socket secret"), /^GitHub repository unavailable\.$/, 1],
  ];
  for (const [name, reply, expected, calls] of cases) {
    const result = await gap(reply);
    assert.match(result.text, expected, name);
    assert.doesNotMatch(result.text, /secret/);
    assert.equal(result.executions, calls, name);
    assert.ok(result.statuses.every(s => s === "failed"), name);
    assert.equal(result.recoveries, 0, name + " never reports a recovery");
  }
});
test("a missing account connection differs from a route we do not approve", async () => {
  for (const [change, expected] of [[{ auth: "connect_required" }, /account connection required/], [{ auth: undefined }, /route not approved/],
    [{ path: "/user" }, /route not approved/]] as const) {
    const result = await gap(http(200), { ...found, ...change });
    assert.match(result.text, expected);
    assert.equal(result.executions, 0);
  }
  assert.match((await gap(http(200), { count: 0 })).text, /no matching route/);
});
test("a repository name that GitHub could not have is refused before any call", async () => {
  let calls = 0;
  const { ctx } = createContext(new AbortController().signal, () => {}, false,
    { open: () => ({ async call() { calls++; return found; }, async close() {} }) });
  for (const repo of ["../secrets", "a b", ""]) {
    const result = await ctx.callDiscovered({ goal: "repository", owner: "a", repo });
    assert.equal(!result.ok && result.reason, "invalid");
  }
  assert.equal(calls, 0);
});
