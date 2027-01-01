import assert from "node:assert/strict";
import test from "node:test";
import { detection } from "../../src/lib/agent/detection.ts";
import { createScanHandler } from "../../src/lib/agent/orchestrator.ts";
import { repositoryProblems, type RepositoryProblem } from "../../src/lib/report/repository-problem.ts";
import { ManifestFilename, type SSEStreamEvent } from "../../src/lib/schemas/scan.ts";

type Answer = (file: string) => Response | Promise<Response>;
const missing = () => new Response("", { status: 404 });
const text = (body: string) => new Response(body, { headers: { "Content-Type": "text/plain" } });
const status = (code: number) => () => new Response("", { status: code });

/** Scans a repository whose files answer as given. Files not listed do not exist. */
async function read(files: Partial<Record<string, Answer>>, options: object = {}) {
  const asked: string[] = [];
  const post = createScanHandler({ detection, ...options, get: (async (url: unknown) => {
    const { hostname, pathname } = new URL(String(url));
    assert.equal(hostname, "raw.githubusercontent.com");
    const file = pathname.split("/").at(-1)!;
    asked.push(file);
    return (files[file] ?? files["*"] ?? missing)(file);
  }) as typeof fetch });
  const response = await post(new Request("http://localhost/api/scan", { method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost" },
    body: JSON.stringify({ inputType: "github_url", githubUrl: "https://github.com/acme/demo" }) }));
  const events = (await response.text()).trim().split("\n\n").map(f => JSON.parse(f.slice(6)) as SSEStreamEvent);
  return { events, asked, last: events.at(-1)! };
}
async function problem(files: Partial<Record<string, Answer>>, expected: RepositoryProblem, options?: object) {
  const { events, last, asked } = await read(files, options);
  assert.deepEqual(last, { type: "error", payload: { message: repositoryProblems[expected], recoverable: false } });
  assert.ok(!events.some(e => e.type === "final_report"), "a failed read never produces a report");
  return asked;
}

test("a repository without any supported root file says so, after one read of each file", async () => {
  const asked = await problem({}, "none");
  assert.deepEqual(asked.sort(), [...ManifestFilename.options].sort());
});
test("a failed request is never reported as an unsupported project", async () => {
  const offline = () => { throw new TypeError("network"); };
  await problem({ "*": offline }, "unavailable");
  await problem({ "*": status(503) }, "unavailable");
  await problem({ "*": status(429) }, "rate_limited");
  // One file could not be checked, so "nothing supported here" would be a guess.
  await problem({ "uv.lock": status(502) }, "unavailable");
  await problem({ "uv.lock": offline, "yarn.lock": missing }, "unavailable");
});
test("refused access is told apart from a missing file", async () => {
  await problem({ "*": status(403) }, "refused");
  await problem({ "*": status(401) }, "refused");
});
test("files that take too long are reported as a timeout", async t => {
  const original = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms: number) => original(ms === 8000 ? 40 : ms));
  const open = setInterval(() => {}, 1000);
  try {
    const post = createScanHandler({ detection, get: ((_: unknown, { signal }: { signal: AbortSignal }) =>
      new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }))) as unknown as typeof fetch });
    const response = await post(new Request("http://localhost/api/scan", { method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost" },
      body: JSON.stringify({ inputType: "github_url", githubUrl: "https://github.com/acme/demo" }) }));
    assert.ok((await response.text()).includes(JSON.stringify(repositoryProblems.timeout)));
  } finally { clearInterval(open); }
});
test("a damaged or oversized file is reported as found but unusable", async () => {
  await problem({ "package.json": () => text("{broken") }, "malformed");
  await problem({ "package-lock.json": () => text(" ".repeat(1048577)) }, "oversized");
});
test("different causes together get the general message", async () => {
  await problem({ "package.json": () => text("{broken"), "uv.lock": status(503) }, "unclear");
});
test("a scan without calls left says that, and sends nothing", async () => {
  assert.deepEqual(await problem({}, "budget", { budget: { remaining: 0 } }), []);
});
test("a valid file with nothing to check is a result, not a failure", async () => {
  const empty = (await read({ "package.json": () => text("{}") })).events.find(e => e.type === "final_report")!;
  assert.match(empty.payload.summary.brief, /No supported dependencies found/);
  assert.deepEqual([empty.payload.packages, empty.payload.incompleteReasons], [[], []]);
  const local = (await read({ "package.json": () => text('{"dependencies":{"a":"file:../a"}}') })).events.find(e => e.type === "final_report")!;
  assert.deepEqual(local.payload.incompleteReasons, ["unsupported entries: 1"]);
});
test("a supported file is used even when the others fail", async () => {
  const { last, events } = await read({ "package.json": () => text("{}"), "uv.lock": status(503) });
  assert.equal(last.type, "trace_ready");
  const report = events.find(e => e.type === "final_report")!;
  assert.deepEqual(report.payload.incompleteReasons, ["uv.lock could not be read"]);
});
