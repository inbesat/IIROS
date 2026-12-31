import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { detection } from "../../src/lib/agent/detection.ts";
import { scan, type Detection } from "../../src/lib/agent/pipeline.ts";
import { createContext, type Dependencies } from "../../src/lib/mcp/context.ts";
import type { DependencyRiskReport } from "../../src/lib/schemas/scan.ts";
import { npmPackage } from "../../fixtures/fake-reads.ts";

type Reply = (repo: string, signal: AbortSignal) => unknown;
type Options = Dependencies & { reply?: Reply; ports?: Partial<Detection>; signal?: AbortSignal; repos?: Record<string, string> };

const github = (path: string) => ({ count: 1, provider: "github", method: "GET", path, auth: "public",
  route: "github:get:" + path, body: [], params: ["owner", "repo", "per_page"].map(name =>
    ({ name, location: name === "per_page" ? "query" : "path", required: false })) });
const osv = { count: 1, provider: "osv", method: "POST", path: "/v1/query", auth: "public",
  route: "osv:post:/v1/query", body: ["package", "version"], params: [] };
const metadata = (repo: string) => ({ status: 200, truncated: false, body: { full_name: "acme/" + repo, archived: true } });

/** A live scan of small npm packages. The log lists every outside call in order. */
async function run(names: string[], { reply = metadata, ports, signal = new AbortController().signal, repos = {}, ...deps }: Options = {}) {
  const log: string[] = [];
  const scope = createContext(signal, () => {}, false, {
    get: (async (url: unknown) => {
      const name = decodeURIComponent(String(url).split("/")[3]);
      log.push("npm " + name);
      const repository = { url: "https://github.com/acme/" + (repos[name] ?? name) };
      return Response.json(npmPackage(name, ["1.0.0", "1.0.1", "1.0.2"].map((v, i) =>
        [v, `2025-0${i + 1}-01T00:00:00Z`, { repository }])));
    }) as typeof fetch,
    open: () => ({
      async call(tool, code, abort) {
        const goal = code.includes("osv:post") ? "osv" : code.includes("{repo}/releases") ? "releases" :
          code.includes("{repo}/issues") ? "issues" : code.includes("exa:post") ? "web" : "repository";
        log.push(tool + " " + goal);
        if (goal === "web") return { count: 0 };
        if (tool === "search") return goal === "osv" ? osv :
          github("/repos/{owner}/{repo}" + (goal === "repository" ? "" : "/" + goal));
        if (goal === "osv") return { status: 200, truncated: false, body: {} };
        if (goal !== "repository") return { status: 200, truncated: false, body: [] };
        return reply(/"repo":"([^"]+)"/.exec(code)![1], abort);
      },
      async close() {},
    }), ...deps });
  try {
    const report = await scan({ inputType: "manifest_text", manifestFilename: "package.json",
      manifestContent: JSON.stringify({ dependencies: Object.fromEntries(names.map(n => [n, "1.0.2"])) }) },
      scope, { ...detection, ...ports });
    return { report, log, left: scope.budget.remaining, trace: scope.trace(report.scanId).events,
      archived: report.packages.map(p => p.repoMetadata.isArchived),
      lookups: log.filter(l => l === "execute repository").length };
  } finally {
    await scope.close();
  }
}

/** Everything a reader could act on, without the status itself. */
function withoutStatus(report: DependencyRiskReport) {
  return { ...report, scanId: "", scannedAt: "",
    packages: report.packages.map(p => ({ ...p, repoMetadata: { ...p.repoMetadata, isArchived: null, repositoryGap: undefined } })) };
}
/** The interval keeps the process alive, as an open socket would. */
const hang: Reply = (_, signal) => new Promise((_, reject) => {
  const open = setInterval(() => {}, 1000);
  const end = () => { clearInterval(open); reject(Error()); };
  if (signal.aborted) end(); else signal.addEventListener("abort", end, { once: true });
});
function shortenCap(t: TestContext) {
  const original = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms: number) => original(ms === 5000 ? 40 : ms));
}

test("archived status is looked up after advisories, release reviews and investigations", async () => {
  const { log, archived, report } = await run(["a", "b"], { ports: { isSuspicious: () => true } });
  assert.ok(report.packages.every(p => p.investigation));
  assert.deepEqual(archived, [true, true]);
  const first = log.indexOf("search repository");
  assert.deepEqual(log.slice(first), ["search repository", "execute repository", "execute repository"]);
  for (const earlier of ["execute osv", "npm b", "execute releases", "execute issues", "search web"])
    assert.ok(log.includes(earlier) && log.lastIndexOf(earlier) < first, earlier);
});

test("packages that share a repository share one lookup", async () => {
  const { archived, lookups } = await run(["a", "b", "c"], { repos: { a: "mono", b: "Mono" } });
  assert.deepEqual(archived, [true, true, true]);
  assert.equal(lookups, 2);
});

// Three packages use 1 OSV search, 3 OSV calls and 3 registry reads, and could each be investigated later.
const used = 7;
const kept = 3 * 10;
test("only spare calls are used, so Investigate further keeps its ten calls per package", async () => {
  const some = await run(["a", "b", "c"], { budget: { remaining: used + kept + 2 } });
  assert.deepEqual(some.archived, [true, null, null]);
  assert.equal(some.left, kept);
  assert.deepEqual(some.report.incompleteReasons, []);
  const none = await run(["a", "b", "c"], { budget: { remaining: used + kept + 1 } });
  assert.ok(!none.log.includes("search repository"), "a search without a call would be wasted");
  assert.equal(none.left, kept + 1);
});
test("packages investigated during the scan need no further reserve", async () => {
  // Each investigation makes two calls here, after one search each for releases, issues and the web.
  const { archived, left } = await run(["a", "b", "c"], { ports: { isSuspicious: () => true },
    budget: { remaining: used + 9 + 4 } });
  assert.deepEqual(archived, [true, true, true]);
  assert.equal(left, 0);
});

test("lookups stop together after five seconds and leave the status unknown", async t => {
  shortenCap(t);
  const started = performance.now();
  const { archived, report, trace } = await run(["a", "b", "c"],
    { reply: (repo, signal) => repo === "a" ? metadata(repo) : hang(repo, signal) });
  assert.ok(performance.now() - started < 3000);
  assert.deepEqual(archived, [true, null, null]);
  assert.deepEqual(report.incompleteReasons, []);
  // The stopped call really ran, so it stays in the trace. The third never started.
  assert.deepEqual(trace.flatMap(e => e.type === "mcp_execute" && e.payload.purpose.includes("metadata") ? [e.payload.status] : []),
    ["success", "failed"]);
});

test("a lookup that fails or times out changes nothing else in the report", async t => {
  shortenCap(t);
  const expected = await run(["a", "b"]);
  assert.deepEqual(expected.archived, [true, true]);
  for (const [name, reply] of Object.entries<Reply>({
    "not found": () => ({ status: 404, truncated: false, body: null }),
    "a thrown error": () => { throw Error(); },
    "an odd answer": repo => ({ ...metadata(repo), body: { full_name: "acme/" + repo, archived: "yes" } }),
    "renamed": () => metadata("renamed"),
    "wrong owner": () => ({ status: 200, truncated: false, body: { full_name: "other/a", archived: true } }),
    "missing identity": () => ({ status: 200, truncated: false, body: { archived: false } }),
    "no answer": hang,
  })) {
    const { report, archived } = await run(["a", "b"], { reply });
    assert.deepEqual(archived, [null, null], name);
    assert.deepEqual(withoutStatus(report), withoutStatus(expected.report), name);
  }
});

test("no lookup starts once the scan is out of time, and no gap is added for it", async () => {
  const { log, report } = await run(["a"], { softMs: 400, ports: { async inspectRelease(d, ctx) {
    const evidence = await detection.inspectRelease(d, ctx);
    await delay(450);
    return evidence;
  } } });
  assert.ok(!log.includes("search repository"));
  assert.deepEqual(report.incompleteReasons, []);
  assert.equal(report.packages[0].verdict, "GREEN_NO_SIGNALS");
});

test("cancelling the scan during a lookup still cancels the scan", async () => {
  const cancel = new AbortController();
  await assert.rejects(run(["a"], { signal: cancel.signal, reply: (repo, signal) => { cancel.abort(); return hang(repo, signal); } }));
});
