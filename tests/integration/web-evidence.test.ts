import assert from "node:assert/strict";
import test from "node:test";
import { dependency } from "../../fixtures/fake-reads.ts";
import { loadSample } from "../../samples/index.ts";
import { investigate } from "../../src/lib/agent/prompts.ts";
import { securityReports } from "../../src/lib/agent/web.ts";
import { createContext, WEB_SEARCHES } from "../../src/lib/mcp/context.ts";
import { Investigation, type PackageFinding } from "../../src/lib/schemas/scan.ts";

const route = { count: 1, route: "exa:post:/search", provider: "exa", method: "POST", auth: "instant", path: "/search", params: [], body: ["query"] };
const hit = (title: string, url: string, publishedDate?: string) => ({ title, url, publishedDate });
const report = hit("Supply Chain Attack on Axios Pulls Malicious Dependency from npm", "https://socket.dev/blog/axios-npm-package-compromised", "2026-03-31T02:52:36.000Z");
function scope(results: unknown, changes: Partial<typeof route> = {}) {
  const codes: string[] = [];
  const s = createContext(new AbortController().signal, () => {}, false, { open: () => ({
    async call(name, code) {
      codes.push(name + " " + code);
      if (name === "search") return code.includes('"exa"') ? { ...route, ...changes } : { count: 0 };
      return { status: 200, truncated: false, body: { results } };
    }, async close() {} }) });
  return { s, codes };
}
const axios = (changes: Partial<PackageFinding> = {}): PackageFinding => ({ ...loadSample("complete").report.packages[0], name: "axios",
  currentVersion: "1.14.1", checksRun: ["Advisories", "Release comparison"], ...changes });

test("a known publisher supplies a dated, unverified package lead", () => {
  assert.deepEqual(securityReports({ results: [report] }, "axios"), [{ url: report.url, text: report.title,
    publisher: "socket.dev", publishedDate: "2026-03-31", tone: "unclear", scope: "package", verification: "unverified" }]);
});
test("other sites, other packages, unsafe links and ordinary articles are left out", () => {
  const results = [hit(report.title, "https://socket.dev.evil.example/a"), hit(report.title, "http://socket.dev/a"),
    hit(report.title, "https://user:pw@socket.dev/a"), hit(report.title, "javascript:alert(1)"), hit(report.title, "https://medium.com/@x/axios"),
    hit("Malicious axios-utils package on npm", "https://socket.dev/a"), hit("How to use Axios with npm", "https://snyk.io/a"),
    hit("What is next for npm malware", "https://snyk.io/b"), null, { title: 5, url: report.url }];
  assert.deepEqual(securityReports({ results }, "axios"), []);
  assert.deepEqual(securityReports({ results }, "next"), []);
  assert.equal(securityReports({ results: [hit("Malicious next package on npm", "https://snyk.io/c")] }, "next").length, 1);
  assert.deepEqual(securityReports(null, "axios"), []);
});
test("one report for each publisher and three at most, with clean titles", () => {
  const hosts = ["socket.dev/1", "socket.dev/2", "snyk.io/1", "www.cisa.gov/1", "securitylabs.datadoghq.com/1"];
  const found = securityReports({ results: hosts.map((h, i) => hit(i + " axios compromised\u202e\n" + "x".repeat(500), "https://" + h)) }, "axios");
  assert.deepEqual(found.map(f => new URL(f.url).pathname + new URL(f.url).host), ["/1socket.dev", "/1snyk.io", "/1www.cisa.gov"]);
  assert.ok(found.every(f => f.text.length < 300 && !/[\p{Cc}\p{Cf}]/u.test(f.text)));
});
test("an investigation searches once through Produck and keeps the verdict", async () => {
  const { s, codes } = scope([report]);
  const p = axios();
  const before = structuredClone(p);
  const result = await investigate(p, s);
  assert.deepEqual(result.evidenceFor, []);
  assert.deepEqual(result.evidenceAgainst, []);
  assert.deepEqual(result.webReports?.map(e => e.url), [report.url]);
  assert.equal(result.webStatus, "leads");
  Investigation.parse(result);
  assert.deepEqual(p, before);
  const sent = codes.filter(c => c.startsWith("execute") && c.includes("exa:post:/search"));
  assert.equal(sent.length, 1);
  assert.match(sent[0], /axios 1\.14\.1/);
  assert.match(result.nextStep!, /report/i);
});
test("no repository link does not stop the web search", async () => {
  const p = axios();
  p.repoMetadata = { ...p.repoMetadata, repoUrl: null };
  assert.equal((await investigate(p, scope([report]).s)).webReports?.length, 1);
});
test("a name that no public registry confirmed is never sent to a search engine", async () => {
  const { s, codes } = scope([report]);
  const result = await investigate(axios({ name: "internal-tool", checksRun: [] }), s);
  assert.ok(!codes.some(c => c.includes("internal-tool") || c.includes("exa")));
  assert.ok(result.notFound.some(n => n.startsWith("Web search skipped")));
});
test("no match and no access are gaps, not evidence of safety", async () => {
  const none = await investigate(axios(), scope([]).s);
  assert.ok(none.notFound.some(n => n.startsWith("No matching report")));
  assert.deepEqual(none.evidenceAgainst, []);
  assert.equal(none.webStatus, "no_results");
  const malformed = await investigate(axios(), scope(null).s);
  assert.equal(malformed.webStatus, "unavailable");
  const denied = scope([report], { auth: "connect_required" });
  const failed = await investigate(axios(), denied.s);
  assert.ok(failed.notFound.some(n => n.startsWith("Web search unavailable")));
  assert.equal(failed.webStatus, "unavailable");
  assert.deepEqual(failed.evidenceFor, []);
  assert.ok(!denied.codes.some(c => c.startsWith("execute")));
});
test("reassuring, package-only and different version reports remain leads outside the assessment", async () => {
  const articles = [
    hit("No malware found in demoapp 0.1.0", "https://socket.dev/a"),
    hit("Supply chain concerns about demoapp@0.1.0-beta", "https://snyk.io/b", "2025-02-29"),
    hit("General package security for demoapp", "https://www.cisa.gov/c"),
  ];
  const p = axios({ name: "demoapp", currentVersion: "0.1.0" });
  const before = structuredClone(p);
  const investigation = Investigation.parse(await investigate(p, scope(articles).s));
  assert.deepEqual(investigation.webReports?.map(r => [r.scope, r.tone, r.publishedDate, r.verification]), [
    ["version_mentioned", "reassuring", null, "unverified"],
    ["other_version", "unclear", null, "unverified"],
    ["package", "unclear", null, "unverified"],
  ]);
  assert.deepEqual([investigation.evidenceFor, investigation.evidenceAgainst], [[], []]);
  assert.deepEqual(p, before);
  assert.equal(Investigation.safeParse({ ...investigation, webStatus: "unavailable" }).success, false);
  assert.equal(Investigation.safeParse({ ...investigation, webReports: [{ ...investigation.webReports![0], verification: "confirmed" }] }).success, false);
});

test("ambiguous mentions do not establish the version, and syndication does not multiply evidence", () => {
  const title = "Is demoapp affected by malware in other-lib 1.0.0?";
  const results = [hit(title, "https://socket.dev/a"), hit(title, "https://snyk.io/b"),
    hit("demoapp unaffected by malware", "https://www.cisa.gov/a"),
    hit("Security update for @other/demoapp", "https://semgrep.dev/z")];
  assert.deepEqual(securityReports({ results }, "demoapp", "1.0.0").map(r => [r.scope, r.tone]),
    [["package", "unclear"], ["package", "reassuring"]]);
});

test("only the search service may use instant paid access, and it stops at the daily limit", async () => {
  const { s } = scope([], { route: "github:get:/repos/{owner}/{repo}", provider: "github", method: "GET", path: "/repos/{owner}/{repo}" });
  assert.equal((await s.ctx.callDiscovered({ goal: "repository", owner: "a", repo: "b" })).ok, false);
  const d = dependency("axios", "1.14.1");
  let last;
  for (let i = 0; i <= WEB_SEARCHES; i++) last = await scope([]).s.ctx.callDiscovered({ goal: "web", dependency: d });
  assert.ok(last && !last.ok && last.reason === "budget");
});
