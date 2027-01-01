import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { detection } from "../../src/lib/agent/detection.ts";
import { scan, type Detection } from "../../src/lib/agent/pipeline.ts";
import { createContext, type Dependencies } from "../../src/lib/mcp/context.ts";
import { countsOf, outcomeOf } from "../../src/lib/report/outcome.ts";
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
  const summary = { ...report.summary, brief: report.summary.brief.replace(/ Extra evidence could not be retrieved for \d+ packages?\. This does not change any verdict\./, "") };
  return { ...report, scanId: "", scannedAt: "", summary,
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
    "no metadata": () => ({ status: 200, truncated: false, body: {} }),
    "an empty body": () => ({ status: 200, truncated: false, body: null }),
    "missing identity": () => ({ status: 200, truncated: false, body: { archived: false } }),
    "no answer": hang,
  })) {
    const { report, archived } = await run(["a", "b"], { reply });
    assert.deepEqual(archived, [null, null], name);
    assert.equal(countsOf(report).supplementaryGapPackages, 2, name);
    assert.equal(outcomeOf(report).coverage, "complete", name);
    assert.deepEqual(withoutStatus(report), withoutStatus(expected.report), name);
  }
});

test("no lookup starts once the scan is out of time, and only the package says so", async () => {
  const { log, report } = await run(["a"], { softMs: 400, ports: { async inspectRelease(d, ctx) {
    const evidence = await detection.inspectRelease(d, ctx);
    await delay(450);
    return evidence;
  } } });
  assert.ok(!log.includes("search repository"));
  assert.deepEqual(report.incompleteReasons, []);
  assert.equal(report.packages[0].verdict, "GREEN_NO_SIGNALS");
  assert.match(report.packages[0].repoMetadata.repositoryGap!, /no calls or time left/);
});

test("cancelling the scan during a lookup still cancels the scan", async () => {
  const cancel = new AbortController();
  await assert.rejects(run(["a"], { signal: cancel.signal, reply: (repo, signal) => { cancel.abort(); return hang(repo, signal); } }));
});

const down: Reply = () => ({ status: 502, truncated: false, body: { error: "composio_tool_failed" } });
test("lookups stop after two repositories fail in a row, and every package says why", async () => {
  const { report, lookups } = await run(["a", "b", "c", "d"], { reply: down });
  assert.equal(lookups, 4, "two repositories, each tried twice");
  const gaps = report.packages.map(p => p.repoMetadata.repositoryGap);
  assert.match(gaps[0]!, /HTTP 502/);
  assert.match(gaps[1]!, /HTTP 502/);
  for (const gap of gaps.slice(2)) assert.match(gap!, /^GitHub repository not checked, because earlier repository lookups in this scan failed\.$/);
  assert.equal(countsOf(report).coreCheckedPackages, 4);
  assert.deepEqual(report.incompleteReasons, []);
});
test("missing repositories do not stop the lookups of the others", async () => {
  const { archived } = await run(["a", "b", "c"], { reply: repo => repo === "c" ? metadata(repo) : { status: 404, truncated: false, body: null } });
  assert.deepEqual(archived, [null, null, true]);
});
test("a lookup that recovers on its retry leaves no gap", async () => {
  let calls = 0;
  const { report, archived } = await run(["a"], { reply: repo => calls++ ? metadata(repo) : down(repo, AbortSignal.abort()) });
  assert.deepEqual([calls, archived[0], countsOf(report).supplementaryGapPackages], [2, true, 0]);
});
test("a package without a repository link has no repository gap", async () => {
  const { report } = await run(["a"], { ports: { async inspectRelease(d, ctx) {
    const evidence = await detection.inspectRelease(d, ctx);
    return { ...evidence, repoMetadata: { ...evidence.repoMetadata, repoUrl: null } };
  } }, reply: down });
  assert.equal(countsOf(report).supplementaryGapPackages, 0);
});
test("without Produck the report says that the repository was not checked", async () => {
  const { report } = await run(["a"], { open: undefined });
  assert.match(report.packages[0].repoMetadata.repositoryGap!, /Produck is not connected/);
});

const later = "GitHub repository not checked, because earlier repository lookups in this scan failed.";
/** acme/b and acme/c are down, which ends the lookups. The others answer with the given status. */
const partlyDown = (archived: boolean): Reply => (repo, signal) => repo === "b" || repo === "c" ? down(repo, signal) :
  { status: 200, truncated: false, body: { full_name: "acme/" + repo, archived } };
const gapsOf = (report: DependencyRiskReport) => report.packages.map(p => p.repoMetadata.repositoryGap);

for (const answer of [true, false]) {
  test(`a repository that answered archived=${answer} is reused after the lookups stop`, async () => {
    const { report, archived, lookups, trace } = await run(["a", "b", "c", "d", "e"],
      { repos: { a: "mono", e: "mono" }, reply: partlyDown(answer) });
    assert.deepEqual(archived, [answer, null, null, null, answer]);
    const gaps = gapsOf(report);
    assert.deepEqual([gaps[0], gaps[3], gaps[4]], [undefined, later, undefined]);
    for (const gap of gaps.slice(1, 3)) assert.match(gap!, /HTTP 502/);
    // One call for acme/mono and two for each failing repository. Nothing is sent for d or e.
    assert.equal(lookups, 5);
    assert.equal(trace.filter(e => e.type === "mcp_execute" && e.payload.purpose.includes("metadata")).length, 5);
    assert.equal(countsOf(report).supplementaryGapPackages, 3);
    assert.deepEqual(report.incompleteReasons, []);
    const expected = await run(["a", "b", "c", "d", "e"], { repos: { a: "mono", e: "mono" } });
    assert.deepEqual(withoutStatus(report), withoutStatus(expected.report));
  });
}
test("every later package shares the earlier answer, whatever its capitalization", async () => {
  const { report, archived, lookups } = await run(["a", "b", "c", "d", "e", "f", "g"],
    { repos: { a: "mono", e: "Mono", f: "MONO", g: "mono" }, reply: partlyDown(true) });
  assert.deepEqual(archived, [true, null, null, null, true, true, true]);
  assert.equal(gapsOf(report)[3], later);
  assert.equal(lookups, 5);
});
test("packages that share a failed repository repeat its real cause, not the general one", async () => {
  const { report, lookups } = await run(["a", "b", "c", "d", "e"], { repos: { d: "a", e: "B" }, reply: down });
  const gaps = gapsOf(report);
  assert.equal(lookups, 4);
  assert.match(gaps[0]!, /HTTP 502/);
  assert.deepEqual([gaps[3], gaps[4]], [gaps[0], gaps[1]]);
  assert.equal(gaps[2], later);
});
test("an answer that arrived before the time limit still reaches every package that shares it", async t => {
  shortenCap(t);
  const { report, archived, lookups } = await run(["a", "b", "c", "d"], { repos: { a: "mono", d: "mono" },
    reply: (repo, signal) => repo === "mono" ? metadata(repo) : hang(repo, signal) });
  assert.deepEqual(archived, [true, null, null, true]);
  assert.match(gapsOf(report)[1]!, /timeout/);
  assert.match(gapsOf(report)[2]!, /no calls or time left/);
  assert.equal(lookups, 2);
});
test("an answer is shared after the spare calls run out", async () => {
  const names = ["a", "b", "c", "d"];
  // Four packages use 1 OSV search, 4 OSV calls and 4 registry reads, and keep 10 calls each. Two calls are spare.
  const { report, archived, left } = await run(names, { repos: { a: "mono", d: "mono" }, budget: { remaining: 9 + 40 + 2 } });
  assert.deepEqual(archived, [true, null, null, true]);
  for (const gap of gapsOf(report).slice(1, 3)) assert.match(gap!, /no calls or time left/);
  assert.equal(left, 40);
});
test("a package without a repository link is not counted as a failed lookup after the lookups stop", async () => {
  const { report, archived } = await run(["a", "b", "c", "d", "e"], { repos: { a: "mono", e: "mono" }, reply: partlyDown(true),
    ports: { async inspectRelease(d, ctx) {
      const evidence = await detection.inspectRelease(d, ctx);
      return d.name === "d" ? { ...evidence, repoMetadata: { ...evidence.repoMetadata, repoUrl: null } } : evidence;
    } } });
  assert.deepEqual(archived, [true, null, null, null, true]);
  assert.equal(gapsOf(report)[3], undefined);
  assert.equal(countsOf(report).supplementaryGapPackages, 2);
});
test("an empty package list looks nothing up", async () => {
  const { report, log } = await run([]);
  assert.deepEqual([report.packages, log, report.incompleteReasons], [[], [], []]);
});
