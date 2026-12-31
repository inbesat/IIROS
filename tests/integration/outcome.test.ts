import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { npmPackage } from "../../fixtures/fake-reads.ts";
import { AgentResponse, createAgentHandler } from "../../src/app/api/agent.ts";
import { detection } from "../../src/lib/agent/detection.ts";
import { createScanHandler } from "../../src/lib/agent/orchestrator.ts";
import { countsOf, outcomeOf } from "../../src/lib/report/outcome.ts";
import { ScanTranscript, type ScanRequest } from "../../src/lib/schemas/scan.ts";

const by = (name: string) => ({ _npmUser: { name, email: name + "@example.invalid" } });
const releases = Array.from({ length: 6 }, (_, i) => [`1.0.${i}`, `2025-0${i + 1}-01T00:00:00Z`, by(i === 5 ? "new-person" : "ana")] as [string, string, Record<string, unknown>]);
/** Real scan code with fake registry, GitHub and OSV answers. */
function setup(files: Record<string, string | number> = {}) {
  const get = (async (address: unknown) => {
    const url = new URL(String(address));
    if (url.hostname !== "raw.githubusercontent.com") {
      const name = decodeURIComponent(url.pathname.slice(1));
      return Response.json(npmPackage(name, name === "steady" ? releases.slice(0, 5) : releases));
    }
    const file = files[url.pathname.split("/").at(-1)!];
    return typeof file === "string" ? new Response(file) : new Response("", { status: file ?? 404 });
  }) as typeof fetch;
  const open = () => ({ async call(name: string) {
    return name === "search" ? { count: 1, provider: "osv", method: "POST", path: "/v1/query", auth: "public", route: "osv:post:/v1/query",
      body: ["package", "version"], params: [] } : { status: 200, truncated: false, body: {} };
  }, async close() {} });
  return createScanHandler({ detection, open, get });
}
async function report(handler: ReturnType<typeof setup>, input: ScanRequest) {
  const response = await handler(new Request("http://localhost/api/scan", { method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost" }, body: JSON.stringify(input) }));
  const events = ScanTranscript.parse((await response.text()).split("\n\n").filter(Boolean).map(frame => JSON.parse(frame.slice(6))));
  const final = events.find(e => e.type === "final_report");
  assert.ok(final?.type === "final_report");
  return final.payload;
}
const github: ScanRequest = { inputType: "github_url", githubUrl: "https://github.com/acme/demo" };
const text = (dependencies: object): ScanRequest => ({ inputType: "manifest_text", manifestFilename: "package.json", manifestContent: JSON.stringify({ dependencies }) });

test("the audited case: a change below the threshold, an unreadable file and an unsupported entry", async () => {
  const r = await report(setup({ "package.json": JSON.stringify({ dependencies: { demo: "1.0.5", local: "file:../x" } }), "requirements.txt": 500 }), github);
  assert.deepEqual(r.packages.map(p => [p.verdict, p.takeoverRiskScore, p.behavioralSignals.map(s => s.signalId), p.advisoryCoverage]),
    [["GREEN_NO_SIGNALS", 25, ["PUBLISHER_CHANGED"], "full"]]);
  assert.ok(r.incompleteReasons.includes("requirements.txt could not be read") && r.incompleteReasons.includes("unsupported entries: 1"));
  assert.deepEqual([outcomeOf(r).state, outcomeOf(r).coverage], ["below_threshold", "partial"]);
  assert.match(r.summary.brief, /^Changes observed below the alert threshold\. Partial results: some dependencies could not be checked\./);
});
test("lockfile choice reaches the report as a note, and an ambiguous choice as a gap", async () => {
  const yarn = '# yarn lockfile v1\n\nsteady@^1.0.0:\n  version "1.0.4"\n';
  const npm = JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/steady": { version: "1.0.3" } } });
  const manifest = (more = {}) => JSON.stringify({ dependencies: { steady: "^1.0.0" }, ...more });
  const named = await report(setup({ "yarn.lock": yarn, "package-lock.json": npm, "package.json": manifest({ packageManager: "yarn@1.22.22" }) }), github);
  assert.equal(named.packages[0].currentVersion, "1.0.4");
  assert.match(named.target.notes!.join(), /used yarn\.lock, because package\.json names yarn/);
  assert.deepEqual(named.incompleteReasons.filter(reason => /lockfile/.test(reason)), []);
  const unclear = await report(setup({ "yarn.lock": yarn, "package-lock.json": npm, "package.json": manifest() }), github);
  assert.match(unclear.incompleteReasons.join(), /Several lockfiles found/);
  assert.equal(outcomeOf(unclear).coverage, "partial");
});
test("the npm preset states its scope and does not report a missing Python file", async () => {
  const r = await report(setup(), { inputType: "preset", presetId: "preset-vulnerable-stack" });
  assert.deepEqual(r.target.notes, ["Scope: npm dependencies."]);
  assert.doesNotMatch(JSON.stringify(r), /Python/);
});
test("the offline replay needs no notes and reports its disabled checks", async () => {
  const r = await report(setup(), { inputType: "preset", presetId: "preset-axios-replay" });
  assert.equal(outcomeOf(r).advisoryChecks, "disabled");
  assert.deepEqual(r.packages.map(p => [p.currentVersion, p.takeoverRiskScore, p.verdict]),
    [["1.14.1", 100, "ORANGE_SUSPICIOUS_RELEASE"], ["0.30.4", 55, "GREY_INCOMPLETE"]]);
});
test("an MCP answer carries the same outcome and counts, and lists changes below the threshold", async () => {
  const scan = setup();
  const once = createAgentHandler({ scan: request => { const r = new Request(request); r.headers.set("Origin", "http://localhost"); return scan(r); }, get: fetch });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), { fetch: (address, init) => once(new Request(address, init)) }));
  try {
    await client.listTools();
    const input = text({ demo: "1.0.5", steady: "1.0.4", loose: "^9.0.0" });
    assert.ok(input.inputType === "manifest_text");
    const result = await client.callTool({ name: "check_manifest", arguments: { filename: "package.json", content: input.manifestContent } });
    const answer = AgentResponse.parse(result.structuredContent);
    assert.deepEqual([answer.outcome?.state, answer.outcome?.coverage], ["below_threshold", "partial"]);
    assert.match(answer.outcome!.notes.join(" "), /Partial results/);
    assert.deepEqual(answer.packages.map(p => [p.package, p.decision, p.triageScore]), [["loose", "incomplete", 0], ["demo", "no_alert", 25]]);
    const r = await report(scan, input);
    assert.deepEqual(answer.totals, countsOf(r));
    assert.deepEqual([answer.totals?.uniquePackages, answer.totals?.resolvedReleases, answer.totals?.unresolvedEntries], [3, 2, 1]);
  } finally { await client.close(); }
});
