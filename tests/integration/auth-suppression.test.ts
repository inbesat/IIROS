import assert from "node:assert/strict";
import test from "node:test";
import { detection } from "../../src/lib/agent/detection.ts";
import { investigate } from "../../src/lib/agent/prompts.ts";
import { scan } from "../../src/lib/agent/pipeline.ts";
import { createContext } from "../../src/lib/mcp/context.ts";
import { npmPackage } from "../../fixtures/fake-reads.ts";
import type { DependencyRiskReport, SSEStreamEvent } from "../../src/lib/schemas/scan.ts";
import { loadSample } from "../../samples/index.ts";

const ghRoute = (path: string, auth = "ready", authPolicy?: string) => ({
  count: 1, provider: "github", method: "GET", path, auth, ...(authPolicy && { authPolicy }),
  route: "github:get:" + path, body: [],
  params: ["owner", "repo", "per_page"].map(name => ({ name, location: name === "per_page" ? "query" : "path", required: false })),
});
const osvRoute = { count: 1, provider: "osv", method: "POST", path: "/v1/query", auth: "public", authPolicy: "public",
  route: "osv:post:/v1/query", body: ["package", "version"], params: [] };
const exaRoute = { count: 1, provider: "exa", method: "POST", path: "/search", auth: "instant", authPolicy: "instant",
  route: "exa:post:/search", body: ["query"], params: [] };

const http = (status: number, body: unknown = { error: "composio_tool_failed" }) => ({ status, truncated: false, body });
const repoOf = (code: string) => /"repo":"([^"]+)"/.exec(code)?.[1] ?? "";
const tagPath = "/repos/{owner}/{repo}/tags";
const relPath = "/repos/{owner}/{repo}/releases";
const issuePath = "/repos/{owner}/{repo}/issues";
const repoPath = "/repos/{owner}/{repo}";

function makeScope(handler: (tool: "search" | "execute", code: string, signal: AbortSignal) => unknown,
  opts: { budget?: number; signal?: AbortSignal; repos?: Record<string, string>; noGitHead?: boolean } = {}) {
  const notices: string[] = [];
  const executions: { goal: string; status: string; statusCode?: number }[] = [];
  let recoveries = 0;
  const scope = createContext(opts.signal ?? new AbortController().signal, (e: SSEStreamEvent) => {
    if (e.type === "error" && e.payload.recoverable) notices.push(e.payload.message);
    if (e.type === "mcp_execute") executions.push({ goal: e.payload.purpose, status: e.payload.status, statusCode: e.payload.statusCode });
    if (e.type === "quirk_healed") recoveries++;
  }, false, {
    ...(opts.budget !== undefined && { budget: { remaining: opts.budget } }),
    get: (async (url: unknown) => {
      const name = decodeURIComponent(String(url).split("/")[3]);
      const repository = { url: "https://github.com/acme/" + (opts.repos?.[name] ?? name) };
      return Response.json(npmPackage(name, ["1.0.0", "1.0.1", "1.0.2"].map((v, i) =>
        [v, `2025-0${i + 1}-01T00:00:00Z`, { repository, ...(opts.noGitHead && { gitHead: undefined }) }])));
    }) as typeof fetch,
    open: () => ({ async call(tool, code, signal) { return handler(tool, code, signal); }, async close() {} }),
  });
  return { scope, notices, executions, getRecoveries: () => recoveries };
}

test("1. 33 packages with persistent HTTP 401 tag lookups execute only once and keep OSV working", async () => {
  const names = Array.from({ length: 33 }, (_, i) => `pkg-${i}`);
  let tagExecs = 0;
  let osvExecs = 0;
  const { scope, notices, executions, getRecoveries } = makeScope((tool, code) => {
    if (code.includes("osv:post")) {
      if (tool === "search") return osvRoute;
      osvExecs++;
      return { status: 200, truncated: false, body: { vulns: [] } };
    }
    if (code.includes("{repo}/tags")) {
      if (tool === "search") return ghRoute(tagPath, "ready", "managed");
      tagExecs++;
      return http(401);
    }
    if (tool === "search") return ghRoute(repoPath, "ready", "public");
    return http(200, { full_name: "acme/" + repoOf(code), archived: false });
  }, { noGitHead: true });
  try {
    const report = await scan({ inputType: "manifest_text", manifestFilename: "package.json",
      manifestContent: JSON.stringify({ dependencies: Object.fromEntries(names.map(n => [n, "1.0.2"])) }) },
      scope, detection);
    const trace = scope.trace(report.scanId);
    assert.equal(tagExecs, 1, "expected exactly 1 tag 401 execution instead of 33");
    assert.ok(osvExecs >= 2, "OSV grouped lookups must continue normally");
    assert.equal(trace.summaryMetrics.activity?.skippedAuth, 32);
    assert.equal(executions.filter(e => e.goal.includes("version tags")).length, 1);
    assert.ok(trace.summaryMetrics.activity?.successful.includes("osv"));
    assert.equal(getRecoveries(), 0);
    assert.equal(notices.length, 1, "should emit one consolidated notice, not 32 warnings");
    assert.match(notices[0], /authorization failed/);
    assert.ok(report.packages.every(p => p.advisoryCoverage === "full"));
    assert.ok(report.packages.every(p => p.couldNotCheck.some(g => g.includes("Source tags"))));
  } finally { await scope.close(); }
});

test("2. one successful GitHub request followed by 401 suppresses only subsequent calls", async () => {
  let execs = 0;
  const { scope } = makeScope((tool) => {
    if (tool === "search") return ghRoute(tagPath, "ready", "managed");
    return ++execs === 1 ? http(200, [{ name: "v1.0.0" }]) : http(401);
  });
  try {
    const first = await scope.ctx.callDiscovered({ goal: "tags", owner: "a", repo: "one" });
    const second = await scope.ctx.callDiscovered({ goal: "tags", owner: "a", repo: "two" });
    const third = await scope.ctx.callDiscovered({ goal: "tags", owner: "a", repo: "three" });
    assert.equal(first.ok, true);
    assert.equal(second.ok, false);
    assert.equal(!second.ok && second.detail, "access refused, HTTP 401");
    assert.equal(third.ok, false);
    assert.equal(!third.ok && third.detail, "skipped after authorization failed");
    assert.equal(execs, 2);
    assert.equal(scope.trace(crypto.randomUUID()).summaryMetrics.activity?.skippedAuth, 1);
  } finally { await scope.close(); }
});

test("3. concurrent workers hitting 401 on an unverified scope send only one external request", async () => {
  let execs = 0;
  const { scope } = makeScope(async (tool) => {
    if (tool === "search") return ghRoute(tagPath, "ready", "managed");
    execs++;
    await new Promise(r => setTimeout(r, 25));
    return http(401);
  });
  try {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => scope.ctx.callDiscovered({ goal: "tags", owner: "a", repo: `r${i}` })),
    );
    assert.equal(execs, 1);
    assert.ok(results.every(r => !r.ok));
    assert.equal(scope.trace(crypto.randomUUID()).summaryMetrics.activity?.skippedAuth, 7);
  } finally { await scope.close(); }
});

test("4. a single resource-specific 403 does not suppress the next authorized repository", async () => {
  let execs = 0;
  const { scope } = makeScope((tool, code) => {
    if (tool === "search") return ghRoute(repoPath, "ready", "public");
    execs++;
    return repoOf(code) === "private-repo" ? http(403, { message: "Must have admin rights" })
      : http(200, { full_name: "acme/" + repoOf(code), archived: false });
  });
  try {
    const r1 = await scope.ctx.callDiscovered({ goal: "repository", owner: "acme", repo: "private-repo" });
    const r2 = await scope.ctx.callDiscovered({ goal: "repository", owner: "acme", repo: "public-repo" });
    assert.equal(r1.ok, false);
    assert.equal(r2.ok, true);
    assert.equal(execs, 2);
  } finally { await scope.close(); }
});

test("4b. two consecutive 403s on the same route suppress further calls on that route only", async () => {
  let repoExecs = 0;
  let tagExecs = 0;
  const { scope } = makeScope((tool, code) => {
    if (code.includes("{repo}/tags")) {
      if (tool === "search") return ghRoute(tagPath, "ready");
      tagExecs++;
      return http(200, [{ name: "v1.0.0" }]);
    }
    if (tool === "search") return ghRoute(repoPath, "ready", "public");
    repoExecs++;
    return http(403);
  });
  try {
    await scope.ctx.callDiscovered({ goal: "repository", owner: "acme", repo: "a" });
    await scope.ctx.callDiscovered({ goal: "repository", owner: "acme", repo: "b" });
    const r3 = await scope.ctx.callDiscovered({ goal: "repository", owner: "acme", repo: "c" });
    const tag = await scope.ctx.callDiscovered({ goal: "tags", owner: "acme", repo: "c" });
    assert.equal(repoExecs, 2);
    assert.equal(!r3.ok && r3.detail, "skipped after authorization failed");
    assert.equal(tag.ok, true);
    assert.equal(tagExecs, 1);
  } finally { await scope.close(); }
});

test("5. HTTP 404 never suppresses unrelated repositories", async () => {
  let execs = 0;
  const { scope } = makeScope((tool, code) => {
    if (tool === "search") return ghRoute(repoPath, "ready", "public");
    execs++;
    return repoOf(code) === "missing" ? http(404) : http(200, { full_name: "acme/present", archived: true });
  });
  try {
    assert.equal((await scope.ctx.callDiscovered({ goal: "repository", owner: "acme", repo: "missing" })).ok, false);
    assert.equal((await scope.ctx.callDiscovered({ goal: "repository", owner: "acme", repo: "present" })).ok, true);
    assert.equal(execs, 2);
  } finally { await scope.close(); }
});

test("6. HTTP 429 rate limiting executes once and does not activate auth suppression", async () => {
  let execs = 0;
  const { scope } = makeScope((tool, code) => {
    if (tool === "search") return ghRoute(repoPath, "ready", "public");
    execs++;
    return repoOf(code) === "first" ? http(429) : http(200, { full_name: "acme/second", archived: false });
  });
  try {
    const r1 = await scope.ctx.callDiscovered({ goal: "repository", owner: "acme", repo: "first" });
    const r2 = await scope.ctx.callDiscovered({ goal: "repository", owner: "acme", repo: "second" });
    assert.equal(!r1.ok && r1.detail, "rate limited, HTTP 429");
    assert.equal(r2.ok, true);
    assert.equal(execs, 2);
  } finally { await scope.close(); }
});

test("7 & 8. HTTP 502 retries once, recovers if second succeeds, never triggers auth suppression", async () => {
  let attempts = 0;
  const okRun = makeScope((tool) => {
    if (tool === "search") return ghRoute(repoPath, "ready", "public");
    return ++attempts === 1 ? http(502) : http(200, { full_name: "acme/a", archived: false });
  });
  try {
    const res = await okRun.scope.ctx.callDiscovered({ goal: "repository", owner: "acme", repo: "a" });
    assert.equal(res.ok, true);
    assert.equal(attempts, 2);
    assert.equal(okRun.getRecoveries(), 1);
  } finally { await okRun.scope.close(); }

  let fails = 0;
  const badRun = makeScope((tool) => {
    if (tool === "search") return ghRoute(repoPath, "ready", "public");
    fails++;
    return http(502);
  });
  try {
    const r1 = await badRun.scope.ctx.callDiscovered({ goal: "repository", owner: "acme", repo: "a" });
    const r2 = await badRun.scope.ctx.callDiscovered({ goal: "repository", owner: "acme", repo: "b" });
    assert.equal(!r1.ok && r1.detail, "provider error, HTTP 502");
    assert.equal(!r2.ok && r2.detail, "provider error, HTTP 502");
    assert.equal(fails, 4);
    assert.equal(badRun.getRecoveries(), 0);
  } finally { await badRun.scope.close(); }
});

test("9. connect_required during discovery suppresses execution and records skippedAuth", async () => {
  let execs = 0;
  const { scope } = makeScope((tool) => {
    if (tool === "search") return ghRoute(tagPath, "connect_required", "managed");
    execs++;
    return http(200, []);
  });
  try {
    const r1 = await scope.ctx.callDiscovered({ goal: "tags", owner: "acme", repo: "a" });
    const r2 = await scope.ctx.callDiscovered({ goal: "tags", owner: "acme", repo: "b" });
    assert.equal(!r1.ok && r1.detail, "account connection required");
    assert.equal(!r2.ok && r2.detail, "account connection required");
    assert.equal(execs, 0);
    assert.equal(scope.trace(crypto.randomUUID()).summaryMetrics.activity?.skippedAuth, 2);
  } finally { await scope.close(); }
});

test("10 & 11. cached shared repository metadata is reused after auth suppression activates", async () => {
  let repoExecs = 0;
  const { scope } = makeScope((tool, code) => {
    if (code.includes("osv:post")) return tool === "search" ? osvRoute : http(200, { vulns: [] });
    if (tool === "search") return ghRoute(repoPath, "ready", "public");
    repoExecs++;
    return repoOf(code) === "mono" ? http(200, { full_name: "acme/mono", archived: true }) : http(401);
  }, { repos: { a: "mono", b: "fail-1", c: "fail-2", d: "Mono" } });
  try {
    const report = await scan({ inputType: "manifest_text", manifestFilename: "package.json",
      manifestContent: JSON.stringify({ dependencies: { a: "1.0.2", b: "1.0.2", c: "1.0.2", d: "1.0.2" } }) },
      scope, detection);
    assert.equal(repoExecs, 2, "mono succeeds, fail-1 gets 401, fail-2 is skipped, d reuses mono");
    assert.deepEqual(report.packages.map(p => p.repoMetadata.isArchived), [true, null, null, true]);
    const activity = scope.trace(report.scanId).summaryMetrics.activity!;
    assert.equal(activity.skippedAuth, 1);
    assert.ok((activity.cached ?? 0) >= 1);
  } finally { await scope.close(); }
});

test("12. a new scan resets authorization suppression", async () => {
  const mk = (status: number) => makeScope((tool) => tool === "search" ? ghRoute(tagPath, "ready", "managed") : http(status, []));
  const first = mk(401);
  try {
    assert.equal((await first.scope.ctx.callDiscovered({ goal: "tags", owner: "acme", repo: "a" })).ok, false);
  } finally { await first.scope.close(); }
  const second = mk(200);
  try {
    assert.equal((await second.scope.ctx.callDiscovered({ goal: "tags", owner: "acme", repo: "a" })).ok, true);
  } finally { await second.scope.close(); }
});

test("13, 14 & 15. managed GitHub 401 suppresses sibling managed routes, while public GitHub, OSV and Exa keep working", async () => {
  const counts = { tags: 0, releases: 0, issues: 0, repository: 0, osv: 0, exa: 0 };
  const { scope } = makeScope((tool, code) => {
    if (code.includes("osv:post")) { if (tool === "search") return osvRoute; counts.osv++; return http(200, { vulns: [] }); }
    if (code.includes("exa:post")) { if (tool === "search") return exaRoute; counts.exa++; return http(200, { results: [] }); }
    if (code.includes("{repo}/tags")) { if (tool === "search") return ghRoute(tagPath, "ready", "managed"); counts.tags++; return http(401); }
    if (code.includes("{repo}/releases")) { if (tool === "search") return ghRoute(relPath, "ready", "managed"); counts.releases++; return http(401); }
    if (code.includes("{repo}/issues")) { if (tool === "search") return ghRoute(issuePath, "ready", "managed"); counts.issues++; return http(401); }
    if (tool === "search") return ghRoute(repoPath, "ready", "public");
    counts.repository++;
    return http(200, { full_name: "acme/demo", archived: false });
  });
  try {
    assert.equal((await scope.ctx.callDiscovered({ goal: "tags", owner: "acme", repo: "demo" })).ok, false);
    const finding = { ...loadSample("mixed").report.packages[0], repoMetadata: { ...loadSample("mixed").report.packages[0].repoMetadata, repoUrl: "https://github.com/acme/demo" }, checksRun: ["Release comparison"] };
    const inv = await investigate(finding, scope, { remaining: 10 }, true);
    assert.equal(counts.tags, 1);
    assert.equal(counts.releases, 0, "managed releases must be suppressed after managed tags 401");
    assert.equal(counts.issues, 0, "managed issues must be suppressed after managed tags 401");
    assert.equal(counts.repository, 1, "public repository route stays independent");
    assert.equal(counts.exa, 1, "Exa keeps working");
    assert.ok(inv.notFound.some(n => n.includes("skipped after authorization failed")));
    assert.ok(inv.repositoryContext?.length === 1);
  } finally { await scope.close(); }
});

test("15b. routes without shared authPolicy stay independent after a 401 on one route", async () => {
  let tagExecs = 0;
  let relExecs = 0;
  const { scope } = makeScope((tool, code) => {
    if (code.includes("{repo}/tags")) { if (tool === "search") return ghRoute(tagPath, "ready"); tagExecs++; return http(401); }
    if (tool === "search") return ghRoute(relPath, "ready");
    relExecs++;
    return http(200, []);
  });
  try {
    assert.equal((await scope.ctx.callDiscovered({ goal: "tags", owner: "acme", repo: "demo" })).ok, false);
    assert.equal((await scope.ctx.callDiscovered({ goal: "releases", owner: "acme", repo: "demo" })).ok, true);
    assert.deepEqual([tagExecs, relExecs], [1, 1]);
  } finally { await scope.close(); }
});

test("16 & 17. suppressed calls do not consume execution budget or appear as mcp_execute", async () => {
  let execs = 0;
  const { scope, executions } = makeScope((tool) => {
    if (tool === "search") return ghRoute(tagPath, "ready", "managed");
    execs++;
    return http(401);
  }, { budget: 10 });
  try {
    for (let i = 0; i < 6; i++) await scope.ctx.callDiscovered({ goal: "tags", owner: "acme", repo: `r${i}` });
    assert.equal(execs, 1);
    assert.equal(executions.length, 1);
    // 1 search + 1 execution = 2 calls consumed; 5 skipped calls spent 0 budget.
    assert.equal(scope.budget.remaining, 8);
    assert.equal(scope.trace(crypto.randomUUID()).summaryMetrics.activity?.skippedAuth, 5);
  } finally { await scope.close(); }
});

test("18. cancelling while a concurrent probe waits unblocks immediately", async () => {
  const cancel = new AbortController();
  let release!: () => void;
  const held = new Promise<void>(r => { release = r; });
  const { scope } = makeScope(async (tool) => {
    if (tool === "search") return ghRoute(tagPath, "ready", "managed");
    await held;
    return http(401);
  }, { signal: cancel.signal });
  try {
    const first = scope.ctx.callDiscovered({ goal: "tags", owner: "acme", repo: "a" });
    const second = scope.ctx.callDiscovered({ goal: "tags", owner: "acme", repo: "b" });
    await new Promise(r => setTimeout(r, 15));
    cancel.abort();
    await assert.rejects(second);
    release();
    await first.catch(() => {});
  } finally { await scope.close(); }
});

test("19 & 20. missing evidence propagates honestly to Simple, Developer, receipt, MCP and never fabricates recovery", async () => {
  const { scope } = makeScope((tool, code) => {
    if (code.includes("osv:post")) return tool === "search" ? osvRoute : http(200, { vulns: [] });
    if (code.includes("{repo}/tags")) return tool === "search" ? ghRoute(tagPath, "ready", "managed") : http(401);
    return tool === "search" ? ghRoute(repoPath, "ready", "public") : http(200, { full_name: "acme/a", archived: false });
  }, { noGitHead: true });
  let report: DependencyRiskReport;
  try {
    report = await scan({ inputType: "manifest_text", manifestFilename: "package.json",
      manifestContent: JSON.stringify({ dependencies: { a: "1.0.2", b: "1.0.2" } }) }, scope, detection);
    const trace = scope.trace(report.scanId);
    assert.equal(trace.summaryMetrics.quirksHealed, 0);
    assert.equal(trace.summaryMetrics.activity?.recovered, 0);
    assert.equal(trace.summaryMetrics.activity?.skippedAuth, 1);
    assert.ok(report.packages.every(p => p.couldNotCheck.some(g => /Source tags/.test(g))));
    assert.equal(report.packages[0].advisoryCoverage, "full");
  } finally { await scope.close(); }
});
