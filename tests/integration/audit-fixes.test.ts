import assert from "node:assert/strict";
import test from "node:test";
import { npmPackage } from "../../fixtures/fake-reads.ts";
import { createReviewStore } from "../../src/app/api/review.ts";
import { detection } from "../../src/lib/agent/detection.ts";
import { createScanHandler } from "../../src/lib/agent/orchestrator.ts";
import { createContext } from "../../src/lib/mcp/context.ts";
import { NOT_FOUND } from "../../src/lib/mcp/io.ts";
import { packageKey, type MetadataRequest } from "../../src/lib/schemas/ports.ts";
import { InvestigationResponse, ScanTranscript } from "../../src/lib/schemas/scan.ts";
import { loadSample } from "../../samples/index.ts";

const post = (body: unknown, cookie = "") => new Request("http://localhost/api/scan",
  { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(body) });
async function finish(response: Response) {
  const events = ScanTranscript.parse((await response.text()).trim().split("\n\n").map(line => JSON.parse(line.slice(6))));
  const report = events.at(-2)!;
  assert.ok(report.type === "final_report");
  return report.payload;
}
const requirements = (...lines: string[]) =>
  ({ inputType: "manifest_text", manifestFilename: "requirements.txt", manifestContent: lines.join("\n") });
const noNetwork = () => assert.fail("no request expected");

type Reply = { status: number; body?: unknown };
/** A Produck session that offers each route and answers it from `replies`. A route without a reply needs a login. */
function produck(replies: Record<string, Reply>) {
  const sent: string[] = [];
  return { sent, open: () => ({
    async call(name: "search" | "execute", code: string) {
      sent.push(name + " " + code);
      const route = /"route(?:_id)?":"([^"]+)"/.exec(code)![1];
      const [provider, method, path] = route.split(":");
      if (name === "execute") return { truncated: false, body: null, ...replies[route] };
      const names = path.includes("{owner}") ? ["owner", "repo"] : [];
      return { count: 1, provider, route, method: method.toUpperCase(), path, auth: replies[route] ? "public" : "connect_required",
        params: [...names.map(n => ({ name: n, location: "path", required: true })), { name: "per_page", location: "query", required: false }],
        body: ["package", "version"] };
    }, async close() {},
  }) };
}
const osvRoute = "osv:post:/v1/query";
const githubRoute = (end = "") => "github:get:/repos/{owner}/{repo}" + end;

test("--no-index sends no package name anywhere and counts every entry as unsupported", async () => {
  const handler = createScanHandler({ detection, open: noNetwork, get: noNetwork });
  const report = await finish(await handler(post(requirements("private-tool==1.0", "--no-index", "other-tool==2.0"))));
  assert.deepEqual(report.packages, []);
  assert.deepEqual(report.incompleteReasons, ["unsupported entries: 3"]);
});

test("the transport tells a missing file from every other failure", async () => {
  const input: MetadataRequest = { source: "raw.githubusercontent.com", owner: "team", repo: "demo", ref: "HEAD", filename: "package.json" };
  for (const [status, missing] of [[404, true], [403, false], [429, false], [500, false]] as const) {
    const scope = createContext(new AbortController().signal, () => {}, false, { get: async () => new Response("", { status }) });
    const result = await scope.ctx.readMetadata(input);
    assert.ok(!result.ok && result.reason === "unavailable");
    assert.equal(result.message === NOT_FOUND, missing, String(status));
    await scope.close();
  }
});

test("a repository scan reports files it could not read, but not files that do not exist", async () => {
  const scan = async (lock: () => Response) => (await finish(await createScanHandler({ detection,
    open: produck({ [osvRoute]: { status: 200, body: {} } }).open,
    get: (async (url: unknown) => {
      if (String(url).endsWith("/package-lock.json")) return lock();
      if (String(url).endsWith("/package.json")) return new Response("{}", { headers: { "Content-Type": "text/plain" } });
      return new Response("", { status: 404 });
    }) as typeof fetch,
  })(post({ inputType: "github_url", githubUrl: "https://github.com/team/demo" })))).incompleteReasons;
  const gap = ["package-lock.json could not be read"];
  assert.deepEqual(await scan(() => new Response("", { status: 404 })), []);
  assert.deepEqual(await scan(() => new Response("", { status: 503 })), gap);
  assert.deepEqual(await scan(() => new Response("{broken", { headers: { "Content-Type": "text/plain" } })), gap);
});

test("a pinned requirement with a marker keeps its advisory check and shows the uncertainty", async () => {
  const vulns = [{ id: "GHSA-test-test-test", aliases: [], summary: "Test", database_specific: { severity: "HIGH" },
    affected: [{ package: { ecosystem: "PyPI", name: "demo" }, ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }, { fixed: "2.0" }] }] }],
    references: [{ type: "ADVISORY", url: "https://github.com/advisories/GHSA-test-test-test" }] }];
  const scan = async (body: unknown) => finish(await createScanHandler({ detection,
    open: produck({ [osvRoute]: { status: 200, body } }).open, get: async () => new Response("", { status: 503 }),
  })(post(requirements("demo==1.0 ; python_version < '3.8'", "sure==1.0"))));
  const report = await scan({ vulns });
  const [p, sure] = report.packages;
  const gap = "Environment marker not evaluated, so this version may not be installed: python_version < '3.8'";
  assert.deepEqual([p.currentVersion, p.verdict, p.checkCoverage], ["1.0", "RED_KNOWN_ADVISORY", "limited"]);
  assert.ok(p.couldNotCheck.includes(gap));
  assert.ok(!sure.couldNotCheck.some(text => text.includes("marker")));
  assert.ok(report.incompleteReasons.includes("Environment markers not evaluated: 1"));
  // The suggested change must not turn a conditional requirement into an unconditional one.
  assert.match(p.remediation.patchDiff, /^-demo==1\.0 ; python_version < '3\.8'\n\+demo==2\.0 ; python_version < '3\.8'$/m);
});

const demo = { inputType: "manifest_text", manifestFilename: "package.json", manifestContent: '{"dependencies":{"demo":"1.0.2"}}' };
const registry = (async () => Response.json(npmPackage("demo", [["1.0.0", "2025-01-01T00:00:00Z"],
  ["1.0.1", "2025-02-01T00:00:00Z"], ["1.0.2", "2025-03-01T00:00:00Z"]]))) as unknown as typeof fetch;

test("telemetry lists only services with a successful call", async () => {
  const run = async (replies: Record<string, Reply>, get: typeof fetch) =>
    (await finish(await createScanHandler({ detection, open: produck(replies).open, get })(post(demo)))).produckTelemetry;
  const down = (async () => new Response("", { status: 503 })) as typeof fetch;
  const osv = { status: 200, body: {} };
  const partial = await run({ [osvRoute]: osv, [githubRoute()]: { status: 500 } }, registry);
  assert.deepEqual([partial.servicesDynamicallyUsed, partial.directServicesUsed], [["osv"], ["npm registry"]]);
  assert.ok(partial.totalExecuteCalls >= 2, "the failed call still counts as a call");
  const both = await run({ [osvRoute]: osv, [githubRoute()]: { status: 200, body: { full_name: "acme/demo", archived: false } } }, registry);
  assert.deepEqual(both.servicesDynamicallyUsed, ["osv", "github"]);
  const none = await run({ [osvRoute]: { status: 500 } }, down);
  assert.deepEqual([none.servicesDynamicallyUsed, none.directServicesUsed], [[], []]);
});

async function review(replies: Record<string, Reply>) {
  const { open, sent } = produck(replies);
  const store = createReviewStore({ enabled: true, destination: () => undefined, open });
  const { report } = loadSample("complete");
  report.packages[0].repoMetadata.repoUrl = "https://github.com/acme/demo";
  store.save("s", report, 5);
  const p = report.packages[0];
  const response = await store.review(post({ scanId: report.scanId, packageKey: packageKey({ ...p, version: p.currentVersion }) }, "phantomsbom_session=s"));
  const { investigation, events } = InvestigationResponse.parse(await response.json());
  return { investigation, sent, used: events.flatMap(e => e.type === "mcp_execute" ? [e.payload.purpose + ": " + e.payload.status] : []) };
}
const page = "https://github.com/acme/demo";

test("an investigation also reads the public repository record", async () => {
  const repository = (body: unknown) => ({ [githubRoute()]: { status: 200, body }, [githubRoute("/issues")]: { status: 200, body: [] } });
  const active = await review(repository({ full_name: "acme/demo", archived: false }));
  assert.deepEqual(active.used, ["list public issues of a repository: success", "get public repository metadata: success"]);
  assert.deepEqual([active.investigation.evidenceFor, active.investigation.evidenceAgainst], [[], []]);
  assert.deepEqual(active.investigation.repositoryContext,
    [{ text: "The source repository is not archived.", url: page }]);
  assert.ok(active.investigation.notFound.includes("GitHub releases unavailable (account connection required)."));
  assert.ok(active.sent.length <= 8);
  const archived = await review(repository({ full_name: "acme/demo", archived: true }));
  assert.deepEqual([archived.investigation.evidenceFor, archived.investigation.evidenceAgainst], [[], []]);
  assert.deepEqual(archived.investigation.repositoryContext, [{ text: "The source repository is archived.", url: page }]);
});
test("an unknown or renamed repository is a gap, never evidence", async () => {
  for (const [reply, gap] of [[{ status: 500 }, "GitHub repository unavailable (provider error, HTTP 500)."],
    [{ status: 200, body: { full_name: "acme/demo" } }, "GitHub did not say whether the repository is archived."],
    [{ status: 200, body: { full_name: "other/name", archived: false } }, "GitHub now lists this repository under another name."]] as const) {
    const { investigation } = await review({ [githubRoute()]: reply });
    assert.deepEqual([investigation.evidenceFor, investigation.evidenceAgainst], [[], []]);
    assert.ok(investigation.notFound.includes(gap), gap);
  }
});

test("distinct conditions reuse the same release and advisory reads", async () => {
  const session = produck({ [osvRoute]: { status: 200, body: {} } });
  let reads = 0;
  const scan = createScanHandler({ detection, open: session.open, get: async () => {
    reads++;
    return new Response("", { status: 404 });
  } });
  const nt = 'Demo[x]==1.0.0; os_name=="nt"';
  const report = await finish(await scan(post(requirements(nt, nt + " --hash=sha256:aa",
    'Demo[x]==1.0.0; os_name=="posix"', "Demo==1.0.0", "demo==1.0.0;", "demo>=1; unknown expression"))));
  assert.equal(report.packages.length, 4);
  assert.equal(report.target.coverage?.invalid, 1);
  assert.equal(report.target.coverage?.exact, 3);
  assert.equal(report.packages[3].currentVersion, null);
  assert.equal(reads, 1);
  assert.equal(session.sent.filter(s => s.startsWith("execute")).length, 1);
  assert.equal(new Set(report.packages.map(p => packageKey({ ...p, version: p.currentVersion }))).size, 4);
  assert.match(report.packages[1].declaration!, /Demo\[x\].*posix/);
});

test("publisher addresses stay out of complete and partial SSE including traces", async () => {
  for (const status of [200, 403]) {
    const get = async () => Response.json(npmPackage("demo", ["1.0.0", "1.0.1", "1.0.2"].map((v, i) =>
      [v, "2025-0" + (i + 1) + "-01T00:00:00Z",
        { _npmUser: { name: "demo", email: (i === 2 ? "new" : "old") + "@private.invalid" } }])));
    const response = await createScanHandler({ detection, get, open: produck({ [osvRoute]: { status, body: {} } }).open })(post(demo));
    const body = await response.text();
    assert.ok(!body.includes("@private.invalid"));
    const report = await finish(new Response(body));
    assert.match(JSON.stringify(report.packages[0].behavioralSignals), /email changed/);
    assert.equal(report.summary.incompletePackages, Number(status !== 200));
  }
});
