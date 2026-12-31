import test from "node:test";
import assert from "node:assert/strict";
import { createScanHandler } from "../../src/lib/agent/orchestrator.ts";
import { Advisory, ScanRequest } from "../../src/lib/schemas/scan.ts";

const repo = (githubUrl: unknown) => ({ inputType: "github_url", githubUrl });

for (const [name, value] of [
  ["plain text", "not a url"], ["an empty string", ""], ["spaces", "   "],
  ["a missing scheme", "github.com/team/demo"], ["a scheme alone", "https://"], ["another protocol", "javascript:alert(1)"],
] as const) test("githubUrl with " + name + " is a normal validation failure", () => {
  const result = ScanRequest.safeParse(repo(value));
  assert.equal(result.success, false);
  assert.deepEqual(result.error?.issues.map(i => i.path), [["githubUrl"]]);
});

test("other link fields fail normally too", () => {
  assert.equal(Advisory.safeParse({ id: "GHSA-x", aliases: [], severity: "LOW", summary: "x", fixedVersion: null,
    referenceUrl: "not a url" }).success, false);
});

test("the scan route answers 400 to text that is not a URL", async () => {
  const response = await createScanHandler()(new Request("http://localhost/api/scan", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(repo("not a url")),
  }));
  assert.equal(response.status, 400);
});

test("accepted repository URLs are unchanged, and credentials are still refused", () => {
  for (const url of ["https://github.com/lodash/lodash", "https://github.com/acme/demo.git/", "https://github.com/a/b/"])
    assert.deepEqual(ScanRequest.parse(repo(url)), repo(url));
  for (const url of ["https://user:pass@github.com/a/b", "http://github.com/a/b", "https://example.invalid/a/b"])
    assert.equal(ScanRequest.safeParse(repo(url)).success, false);
});
