import "./tsx.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { SSEStreamEvent } from "../../src/lib/schemas/scan.ts";
import { idle, type ScanState } from "../../src/components/scan/scanner-store.ts";
import { statusText, traceFilename } from "../../src/components/scan/status.ts";
import { loadSample } from "../../samples/index.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Activity, stages } = await import("../../src/components/scan/activity.tsx");

const at = "2026-04-01T00:00:00Z";
const phase = (stage: number, label: string, status = "running") =>
  SSEStreamEvent.parse({ type: "phase_update", payload: { stage, label, status, detail: "TEST detail", timestamp: at } });
const search = (selectedService: string | null, goal = "advisories") => SSEStreamEvent.parse({ type: "mcp_search", payload: {
  id: "s", durationMs: 12.4, goal, discoveredServices: ["OSV", "GitHub"], routesFound: 3, quirksSurfaced: [],
  selectedService, status: "success" } });
const execute = (status: string) => SSEStreamEvent.parse({ type: "mcp_execute", payload: {
  id: "e", durationMs: 5, purpose: "releases", servicesCalled: ["GitHub"], rawPayloadBytes: null, compactPayloadBytes: null,
  estimatedTokensSaved: null, status, via: "produck" } });
const direct = SSEStreamEvent.parse({ type: "direct_call", payload: {
  id: "d", durationMs: 7, service: "npm registry", purpose: "Read public metadata", status: "failed", via: "direct" } });
const healed = SSEStreamEvent.parse({ type: "quirk_healed", payload: { id: "q", provider: "GitHub", httpStatus: 422,
  originalError: "Page request rejected", appliedFix: "Reduced page size to one", retrySucceeded: true, timestamp: at } });
const text = (events: SSEStreamEvent[]) => renderToStaticMarkup(createElement(Activity, { events })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("a search shows its goal, candidates and selection", () => {
  const page = text([phase(1, "Discovery"), search("OSV")]);
  for (const part of ["Produck search", "Goal: advisories", "Candidates OSV, GitHub , 3 routes", "Selected OSV"]) assert.ok(page.includes(part), part + page);
  assert.match(text([search(null)]), /Selected No suitable service/);
});

test("Produck and direct calls stay labelled apart, in arrival order", () => {
  const page = text([phase(2, "Advisories"), direct, execute("success"), search("OSV")]);
  const order = ["Direct call", "Produck call", "Produck search"].map(part => page.indexOf(part));
  assert.ok(order.every((n, i) => n > (order[i - 1] ?? 0)));
  assert.match(page, /npm registry : Read public metadata|npm registry: Read public metadata/);
  assert.match(page, /3 calls/);
});

test("recovery appears only for a recovery event", () => {
  assert.ok(!/recover/i.test(text([execute("error_retried")])));
  assert.match(text([execute("error_retried")]), /Needed a second attempt/);
  assert.match(text([healed]), /Recovered after HTTP 422 GitHub : Reduced page size to one/);
});

test("stages follow arrival order and hostile text stays text", () => {
  const events = [phase(1, "Discovery"), phase(2, "Advisories"), phase(1, "Discovery", "completed")];
  assert.deepEqual(stages(events).map(s => s.stage), [1, 2, 1]);
  const page = renderToStaticMarkup(createElement(Activity, { events: [search("OSV", "<img src=x onerror=alert(1)>")] }));
  assert.ok(!page.includes("<img"));
});

test("status text never claims a result that did not arrive", () => {
  const { report } = loadSample("incomplete");
  const say = (patch: Partial<ScanState>) => statusText({ ...idle, ...patch });
  for (const status of ["fatal", "stopped", "unreachable", "broken"] as const) {
    assert.match(say({ status, message: "TEST" }), /No report was produced/);
    assert.match(say({ status, report }), /no trace/);
  }
  assert.match(say({ status: "complete", report }), /gaps/);
  assert.match(say({ status: "running", report }), /Preparing the trace/);
  assert.match(say({ status: "limited" }), /Wait a minute/);
});

test("a replay trace says so in its filename", () => {
  const last = loadSample("replay").events.at(-1)!;
  assert.ok(last.type === "trace_ready");
  assert.match(traceFilename(last.payload, true), /^phantomsbom-replay-trace-[\da-f-]+\.json$/);
  assert.match(traceFilename(last.payload, false), /^phantomsbom-trace-[\da-f-]+\.json$/);
});
