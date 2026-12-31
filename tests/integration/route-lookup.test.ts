import assert from "node:assert/strict";
import test from "node:test";
import { createContext } from "../../src/lib/mcp/context.ts";
import type { DiscoveryRequest } from "../../src/lib/schemas/ports.ts";

const REPOSITORY = "github:get:/repos/{owner}/{repo}";
const other = { providerId: "github", routeId: REPOSITORY + "/topics", auth_status: "connect_required" };
const details = (route: string, auth_status = "public") => ({ routeId: route, providerId: "github", method: "GET",
  path: route.slice("github:get:".length), auth_status, card: {},
  schema: { parameters: ["owner", "repo"].map(name => ({ name, in: "path", required: true })) } });

type Fake = { candidates: unknown[]; getRoute?: (route: string) => unknown; body?: unknown };

/** Runs the real templates against a fake "produck", the way its sandbox does. */
async function lookup(request: DiscoveryRequest, { candidates, getRoute, body = { full_name: "team/demo", archived: true } }: Fake) {
  const looked: string[] = [];
  const called: unknown[] = [];
  const produck = {
    search: async () => ({ candidates }),
    getRoute: async (route: string) => {
      looked.push(route);
      if (!getRoute) throw Error("unknown route");
      return getRoute(route);
    },
    call: async (input: unknown) => { called.push(input); return { status: 200, body }; },
  };
  const scope = createContext(new AbortController().signal, () => {}, false, { open: () => ({
    call: async (_name, code) => new Function("produck", "return (" + code + ")()")(produck), close: async () => {},
  }) });
  try {
    const result = await scope.ctx.callDiscovered(request);
    const search = scope.trace(crypto.randomUUID()).events.find(e => e.type === "mcp_search");
    assert.ok(search?.type === "mcp_search");
    return { result, looked, called, search: search.payload };
  } finally {
    await scope.close();
  }
}
const repository = { goal: "repository", owner: "team", repo: "demo" } as const;

test("an approved route missing from the search results is looked up directly", async () => {
  const { result, looked, called, search } = await lookup(repository, { candidates: [other], getRoute: r => details(r) });
  assert.deepEqual(result, { ok: true, data: { full_name: "team/demo", archived: true } });
  assert.deepEqual(looked, [REPOSITORY]);
  assert.deepEqual(called, [{ route_id: REPOSITORY, path_params: { owner: "team", repo: "demo" } }]);
  // The trace still reports what the search itself returned.
  assert.deepEqual([search.routesFound, search.selectedService], [1, "github"]);
});

for (const [name, answer] of Object.entries({
  "needs a connection": details(REPOSITORY, "connect_required"),
  "has no auth status": { ...details(REPOSITORY), auth_status: undefined },
  "is a different route": details(REPOSITORY + "/topics"),
  "belongs to another provider": { ...details(REPOSITORY), providerId: "other" },
  "uses another method": { ...details(REPOSITORY), method: "DELETE" },
})) test("a directly looked up route is refused and never called when it " + name, async () => {
  const { result, looked, called, search } = await lookup(repository, { candidates: [other], getRoute: () => answer });
  assert.ok(!result.ok && result.reason === "denied");
  assert.deepEqual([looked, called, search.selectedService], [[REPOSITORY], [], null]);
});

test("a failed direct lookup means the route is not available, not a failed search", async () => {
  const { result, called, search } = await lookup(repository, { candidates: [other] });
  assert.ok(!result.ok && result.reason === "denied");
  assert.deepEqual([called, search.routesFound, search.status], [[], 1, "success"]);
});

test("goals without an approved route, and empty searches, are never looked up", async () => {
  const dependency = { ecosystem: "npm", name: "demo", version: "1.0.0", declaredRange: null, sourceFile: "package.json",
    isDirect: true, versionSource: "exact" } as const;
  const discussion = await lookup({ goal: "discussion", dependency }, {
    candidates: [{ providerId: "hackernews", routeId: "hackernews:get:/search" }], getRoute: r => details(r) });
  const empty = await lookup(repository, { candidates: [], getRoute: r => details(r) });
  for (const { result, looked, called } of [discussion, empty]) {
    assert.equal(result.ok, false);
    assert.deepEqual([looked, called], [[], []]);
  }
});

test("a route the search did list still uses its listed access status", async () => {
  const { result } = await lookup(repository, {
    candidates: [{ providerId: "github", routeId: REPOSITORY, auth_status: "public" }],
    getRoute: r => ({ ...details(r), auth_status: undefined }) });
  assert.equal(result.ok, true);
});
