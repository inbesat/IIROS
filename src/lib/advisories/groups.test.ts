import assert from "node:assert/strict";
import test from "node:test";
import { dependency, fail, fakeReads, ok, osv } from "../../../fixtures/fake-reads.ts";
import { metadataKey, type Dependency, type DiscoveryRequest } from "../schemas/ports.ts";
import { checkAdvisories } from "./index.ts";

const many = (count: number) => Array.from({ length: count }, (_, i) => dependency("p" + i, "1.0.0"));
type Pages = (group: Dependency[]) => unknown[] | null;
async function run(dependencies: Dependency[], pages: Pages, single: (r: DiscoveryRequest) => ReturnType<typeof ok> | ReturnType<typeof fail> = () => ok({})) {
  const { ctx, calls } = fakeReads({}, { advisories: single });
  const groups: Dependency[][] = [];
  let active = 0, peak = 0;
  const results = await checkAdvisories(dependencies, { ...ctx, async lookUpGroup(group) {
    groups.push(group);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 1));
    active--;
    const data = pages(group);
    return data ? { ok: true, data } : fail("unavailable");
  } });
  return { results, groups, calls, peak };
}

test("a large manifest is checked completely in a few grouped calls", async () => {
  const list = many(146);
  const { results, groups, calls, peak } = await run(list, group => group.map(() => ({})));
  assert.equal(groups.length, 8);
  assert.ok(groups.every(g => g.length <= 20));
  assert.equal(calls.length, 0);
  assert.ok(peak <= 2);
  assert.equal(Object.values(results).filter(r => r.coverage === "full").length, 146);
});
test("each grouped answer stays with its own package", async () => {
  const list = many(30);
  const { results } = await run(list, group => group.map(d => d.name === "p23" ? { vulns: [osv("GHSA-1111-1111-1111")] } : {}));
  for (const d of list)
    assert.equal(results[metadataKey(d)].advisories.length, d.name === "p23" ? 1 : 0, d.name);
});
test("small manifests keep one visible call for each package", async () => {
  const { groups, calls } = await run(many(10), () => null);
  assert.deepEqual([groups.length, calls.length], [0, 10]);
});
test("a package missing from a group is looked up alone, never reported as clear", async () => {
  const { results, calls } = await run(many(12), group => group.map((_, i) => i === 3 ? null : {}), () => fail("unavailable"));
  assert.equal(calls.filter(c => "dependency" in c && !("filter" in c && c.filter)).length, 1);
  assert.equal(results[metadataKey(many(12)[3])].coverage, "failed");
  assert.equal(Object.values(results).filter(r => r.coverage === "full").length, 11);
});
test("a failed group falls back to single lookups", async () => {
  const { results, calls } = await run(many(12), () => null);
  assert.equal(calls.length, 12);
  assert.ok(Object.values(results).every(r => r.coverage === "full"));
});
test("later pages of a grouped answer are still read", async () => {
  const { results, calls } = await run(many(12), group => group.map((_, i) => i ? {} :
    { vulns: [osv("GHSA-1111-1111-1111")], next_page_token: "two" }), () => ok({ vulns: [osv("GHSA-2222-2222-2222")] }));
  assert.equal(results[metadataKey(many(1)[0])].advisories.length, 2);
  assert.deepEqual(calls.map(c => "pageToken" in c && c.pageToken), ["two"]);
});
test("entries without an exact version never enter a group", async () => {
  const { groups, results } = await run([...many(12), dependency("ranged", null, { declaredRange: "^1.0.0" })], g => g.map(() => ({})));
  assert.ok(groups.flat().every(d => d.version));
  assert.equal(Object.values(results).filter(r => r.coverage === "failed").length, 1);
});
