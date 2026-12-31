import assert from "node:assert/strict";
import test from "node:test";
import { dependency, fail, fakeReads, ok, osv } from "../../../fixtures/fake-reads.ts";
import { packageKey, type DiscoveryRequest, type Result } from "../schemas/ports.ts";
import { Advisory } from "../schemas/scan.ts";
import { checkAdvisories } from "./index.ts";

type Request = Extract<DiscoveryRequest, { goal: "advisories" }>;
const demo = dependency("demo", "1.2.3");
async function check(answer: (request: Request) => Result<unknown>, dependencies = [demo]) {
  const { ctx, calls } = fakeReads({}, { advisories: r => answer(r as Request) });
  const results = await checkAdvisories(dependencies, ctx);
  const only = results[packageKey(dependencies[0])];
  only.advisories.forEach(a => Advisory.parse(a));
  return { ...only, results, calls: calls as Request[] };
}
const vulns = (...list: unknown[]) => (r: Request) => r.filter ? ok([]) : ok({ vulns: list });

test("an OSV record becomes a compact advisory", async () => {
  const result = await check(vulns(osv("GHSA-aaaa-bbbb-cccc", { aliases: ["CVE-2026-1"] })));
  assert.deepEqual(result.advisories, [{ id: "GHSA-aaaa-bbbb-cccc", aliases: ["CVE-2026-1"], severity: "HIGH",
    summary: "Summary of GHSA-aaaa-bbbb-cccc", fixedVersion: "1.2.4",
    referenceUrl: "https://github.com/advisories/GHSA-aaaa-bbbb-cccc" }]);
  assert.equal(result.coverage, "full");
  assert.equal(result.calls.length, 1);
});
test("an empty answer is full coverage with no advisories", async () => {
  const result = await check(() => ok({}));
  assert.deepEqual([result.advisories, result.coverage, result.couldNotCheck], [[], "full", []]);
});
test("a failed or malformed lookup is never an empty result", async () => {
  for (const answer of [fail("unavailable"), fail("denied"), fail("budget"), ok(null), ok([]), ok({ vulns: "x" })]) {
    const result = await check(() => answer);
    assert.equal(result.coverage, "failed");
    assert.ok(result.couldNotCheck.length);
  }
});
test("an unknown version is not looked up", async () => {
  const result = await check(() => ok({}), [dependency("demo", null, { declaredRange: "^1.0.0" })]);
  assert.equal(result.coverage, "failed");
  assert.equal(result.calls.length, 0);
});

test("pages are followed", async () => {
  const result = await check(r => r.pageToken ? ok({ vulns: [osv("GHSA-2222-2222-2222")] }) :
    ok({ vulns: [osv("GHSA-1111-1111-1111")], next_page_token: "two" }));
  assert.equal(result.advisories.length, 2);
  assert.equal(result.coverage, "full");
  assert.deepEqual(result.calls.map(c => c.pageToken), [undefined, "two"]);
});
test("repeated tokens and endless pages stop with limited coverage", async () => {
  const same = await check(() => ok({ vulns: [osv("GHSA-1111-1111-1111")], next_page_token: "again" }));
  assert.equal(same.calls.length, 2);
  let n = 0;
  const endless = await check(() => ok({ next_page_token: "t" + n++ }));
  assert.equal(endless.calls.length, 5);
  for (const r of [same, endless]) {
    assert.equal(r.coverage, "limited");
    assert.ok(r.couldNotCheck.length);
  }
});
test("a failed later page keeps what was found and says so", async () => {
  const result = await check(r => r.pageToken ? fail("unavailable") :
    ok({ vulns: [osv("GHSA-1111-1111-1111")], next_page_token: "two" }));
  assert.equal(result.advisories.length, 1);
  assert.equal(result.coverage, "limited");
});

test("records sharing an alias merge, keeping the best details", async () => {
  const result = await check(vulns(
    osv("PYSEC-2026-7", { aliases: ["CVE-2026-7"], database_specific: {}, summary: undefined, details: "Long text" }),
    osv("GHSA-7777-7777-7777", { aliases: ["CVE-2026-7"], database_specific: { severity: "MODERATE" } }),
    osv("GHSA-8888-8888-8888")));
  assert.deepEqual(result.advisories.map(a => [a.id, a.aliases, a.severity]), [
    ["GHSA-7777-7777-7777", ["CVE-2026-7", "PYSEC-2026-7"], "MEDIUM"], ["GHSA-8888-8888-8888", [], "HIGH"]]);
});
test("merging works through a chain, in any order", async () => {
  const chain = [osv("A-1", { aliases: ["X"] }), osv("B-1", { aliases: ["Y"] }), osv("C-1", { aliases: ["X", "Y"] })];
  const forward = await check(vulns(...chain));
  assert.equal(forward.advisories.length, 1);
  assert.deepEqual((await check(vulns(...chain.toReversed()))).advisories, forward.advisories);
});
test("withdrawn records are ignored", async () => {
  assert.deepEqual((await check(vulns(osv("GHSA-1", { withdrawn: "2026-01-01T00:00:00Z" })))).advisories, []);
});
test("a malware record is kept as a known advisory", async () => {
  const result = await check(vulns(osv("MAL-2026-1", { affected: [{ package: { ecosystem: "npm", name: "demo" },
    versions: ["1.2.3"] }], references: [] })));
  assert.equal(result.advisories[0].id, "MAL-2026-1");
  assert.equal(result.advisories[0].fixedVersion, null);
  assert.equal(result.advisories[0].referenceUrl, "https://osv.dev/vulnerability/MAL-2026-1");
});

test("the fix comes from the range that covers this version", async () => {
  const affected = (events: object[], name = "demo", type = "SEMVER") =>
    ({ package: { ecosystem: "npm", name }, ranges: [{ type, events }] });
  const fixed = async (...list: object[]) =>
    (await check(vulns(osv("GHSA-1", { affected: list })))).advisories[0].fixedVersion;
  const branches = affected([{ introduced: "0" }, { fixed: "0.9.1" }, { introduced: "1.0.0" }, { fixed: "1.4.0" }]);
  assert.equal(await fixed(branches), "1.4.0");
  assert.equal(await fixed(affected([{ introduced: "0" }, { last_affected: "1.9.0" }])), null);
  assert.equal(await fixed(affected([{ introduced: "0" }, { fixed: "9.9.9" }], "other")), null);
  assert.equal(await fixed(affected([{ introduced: "0" }, { fixed: "abc123" }], "demo", "GIT")), null);
  assert.equal(await fixed(affected([{ introduced: "0" }, { fixed: "1.3.0\n+evil" }])), null);
});
test("unsafe reference links are replaced", async () => {
  const result = await check(vulns(osv("GHSA-1", { references: [{ type: "ADVISORY", url: "javascript:alert(1)" },
    { type: "WEB", url: "https://user:pw@x.example/" }] })));
  assert.equal(result.advisories[0].referenceUrl, "https://osv.dev/vulnerability/GHSA-1");
});

const vague = osv("GHSA-1", { aliases: ["CVE-1"], database_specific: {} });
test("unknown severity stays unknown when GitHub cannot be reached", async () => {
  const result = await check(r => r.filter ? fail("denied") : ok({ vulns: [vague] }));
  assert.equal(result.advisories[0].severity, "UNKNOWN");
  assert.equal(result.coverage, "limited");
  assert.deepEqual(result.calls.map(c => c.filter), [undefined, "reviewed", "malware"]);
});
test("GitHub fills in missing severity", async () => {
  const result = await check(r => r.filter === "reviewed" ? ok([{ ghsa_id: "GHSA-1", cve_id: "CVE-1", severity: "critical",
    summary: "From GitHub", html_url: "https://github.com/advisories/GHSA-1", vulnerabilities: [
      { package: { ecosystem: "npm", name: "demo" }, first_patched_version: "1.2.5" }] }]) :
    r.filter ? ok([]) : ok({ vulns: [vague] }));
  assert.equal(result.advisories.length, 1);
  assert.equal(result.advisories[0].severity, "CRITICAL");
  assert.equal(result.coverage, "full");
});

test("each version gets its own result and repeats are looked up once", async () => {
  const other = dependency("demo", "2.0.0");
  const { results, calls } = await check(r => ok({ vulns: r.dependency.version === "1.2.3" ? [osv("GHSA-1")] : [] }),
    [demo, other, { ...demo, isDirect: false }]);
  assert.deepEqual(Object.values(results).map(r => r.advisories.length), [1, 0]);
  assert.equal(calls.length, 2);
});
test("an exhausted budget stops further lookups and marks the rest", async () => {
  const many = Array.from({ length: 40 }, (_, i) => dependency("p" + i, "1.0.0"));
  let n = 0;
  const { results, calls } = await check(() => ++n > 5 ? fail("budget") : ok({}), many);
  assert.ok(calls.length < 12);
  assert.equal(Object.keys(results).length, 40);
  assert.equal(Object.values(results).filter(r => r.coverage === "full").length, 5);
});
test("no more than four lookups run at once, after a first one alone", async () => {
  let active = 0, peak = 0, started = 0, beforeFirst = 0;
  const { ctx } = fakeReads();
  await checkAdvisories(Array.from({ length: 12 }, (_, i) => dependency("p" + i, "1.0.0")), { ...ctx,
    callDiscovered: async () => {
      started++; peak = Math.max(peak, ++active);
      const first = started === 1;
      await new Promise(resolve => setTimeout(resolve, 2));
      if (first) beforeFirst = started;
      active--;
      return ok({});
    } });
  assert.equal(beforeFirst, 1);
  assert.equal(peak, 4);
});
test("cancellation is not turned into a gap", async () => {
  await assert.rejects(checkAdvisories([demo], fakeReads({}, {}, AbortSignal.abort()).ctx), { name: "AbortError" });
});

test("a GitHub fallback can establish a match but never complete OSV coverage", async () => {
  const result = await check(r => r.filter ? ok([{ ghsa_id: "GHSA-demo", severity: "high" }]) : fail("denied"));
  assert.equal(result.coverage, "limited");
  assert.deepEqual(result.calls.map(c => c.filter), [undefined, "reviewed", "malware"]);
  assert.equal(result.advisories[0].id, "GHSA-demo");
});
