import assert from "node:assert/strict";
import test from "node:test";
import { loadSample } from "../../samples/index.ts";
import { createScanner, type ScanState } from "../../src/components/scan/scanner-store.ts";
import { buildRequest } from "../../src/components/scan/request.ts";
import { createScanHandler } from "../../src/lib/agent/orchestrator.ts";
import { detection } from "../../src/lib/agent/detection.ts";
import type { ScanRequest, SSEStreamEvent } from "../../src/lib/schemas/scan.ts";

const manifest: ScanRequest = { inputType: "manifest_text", manifestFilename: "package.json", manifestContent: "{}" };
const replay: ScanRequest = { inputType: "preset", presetId: "preset-axios-replay" };
const bytes = (text: string) => new TextEncoder().encode(text);
const frame = (event: unknown) => "data: " + JSON.stringify(event) + "\n\n";
const sse = (body: BodyInit | null) => new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
const phase = (detail: string): SSEStreamEvent => ({ type: "phase_update", payload: {
  stage: 0, label: "Manifest", status: "running", detail, timestamp: "2026-04-01T00:00:00Z" } });

function chunked(text: string, size: number) {
  const data = bytes(text);
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= data.length) return controller.close();
      controller.enqueue(data.slice(at, at += size));
    },
  });
}
// A stream the test feeds by hand.
function manual() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancelled = { value: false };
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; }, cancel() { cancelled.value = true; } });
  return { body, cancelled, push: (e: unknown) => controller.enqueue(bytes(frame(e))),
    raw: (t: string) => controller.enqueue(bytes(t)), close: () => controller.close(),
    fail: () => controller.error(new TypeError("network")) };
}
function until(scanner: ReturnType<typeof createScanner>, done: (s: ScanState) => boolean) {
  return new Promise<ScanState>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Timed out in " + scanner.getState().status)), 5000);
    const check = () => {
      if (!done(scanner.getState())) return;
      clearTimeout(timer);
      stop();
      resolve(scanner.getState());
    };
    const stop = scanner.subscribe(check);
    check();
  });
}
const settled = (s: ScanState) => !["idle", "connecting", "running"].includes(s.status);
async function run(respond: () => Response | Promise<Response>, input = manifest) {
  const scanner = createScanner(async () => respond());
  scanner.start(input);
  return until(scanner, settled);
}

for (const [name, size, newline] of [["one byte", 1, "\n"], ["seven bytes", 7, "\r\n"], ["one chunk", 1e9, "\n"]] as const) {
  test(`frames survive ${name} at a time, including split characters`, async () => {
    const { events } = loadSample("incomplete");
    const first = phase("Größe · 日本語 · 🦆");
    const trace = structuredClone(events.at(-1)!);
    assert.equal(trace.type, "trace_ready");
    if (trace.type === "trace_ready" && first.type === "phase_update") trace.payload.events.unshift(first);
    const all = [first, ...events.slice(0, -1), trace];
    const state = await run(() => sse(chunked(all.map(frame).join("").replaceAll("\n", newline), size)));
    assert.equal(state.status, "complete");
    assert.deepEqual(state.events, all);
    assert.equal(state.report?.scanId, state.trace?.scanId);
  });
}

test("every sample transcript completes, and an incomplete report stays incomplete", async () => {
  for (const name of ["mixed", "empty", "complete", "incomplete"] as const) {
    const sample = loadSample(name);
    const state = await run(() => sse(sample.events.map(frame).join("")));
    assert.equal(state.status, "complete", name);
    assert.deepEqual(state.report, sample.report);
  }
});

test("reading continues after the report until the trace arrives", async () => {
  const { events } = loadSample("complete");
  const stream = manual();
  const scanner = createScanner(async () => sse(stream.body));
  scanner.start(manifest);
  for (const event of events.slice(0, -1)) stream.push(event);
  const waiting = await until(scanner, s => !!s.report);
  assert.equal(waiting.status, "running");
  assert.equal(waiting.trace, null);
  stream.push(events.at(-1));
  await until(scanner, s => !!s.trace);
  stream.close();
  assert.equal((await until(scanner, settled)).status, "complete");
});

test("a recoverable error keeps the scan running and a fatal one ends it", async () => {
  const stream = manual();
  const scanner = createScanner(async () => sse(stream.body));
  scanner.start(manifest);
  stream.push(phase("a"));
  stream.push({ type: "error", payload: { message: "TEST notice", recoverable: true } });
  assert.equal((await until(scanner, s => s.events.length === 2)).status, "running");
  stream.push({ type: "error", payload: { message: "TEST fatal", recoverable: false } });
  stream.close();
  const state = await until(scanner, settled);
  assert.deepEqual([state.status, state.message, state.report], ["fatal", "TEST fatal", null]);
});

test("a stream that ends early or sends a bad frame is reported as broken", async () => {
  const { events } = loadSample("complete");
  const all = events.map(frame).join("");
  const foreign = structuredClone(events);
  const last = foreign.at(-1)!;
  if (last.type === "trace_ready") last.payload.scanId = "00000000-0000-4000-8000-0000000000ff";
  for (const [name, body, report] of [
    ["no frames", "", false],
    ["half a frame", all.slice(0, 40), false],
    ["missing trace", events.slice(0, -1).map(frame).join(""), true],
    ["trace for another scan", foreign.map(frame).join(""), true],
    ["not JSON", "data: {oops\n\n", false],
    ["unknown event", frame({ type: "surprise", payload: {} }), false],
    ["no data prefix", "event: x\n\n", false],
    ["frame after the trace", all + frame(phase("late")), true],
  ] as const) {
    const state = await run(() => sse(body));
    assert.equal(state.status, "broken", name);
    assert.equal(!!state.report, report, name);
    assert.equal(state.trace, null, name);
  }
  const invalid = await run(() => sse(new Uint8Array([0xff, 0xfe])));
  assert.equal(invalid.status, "broken");
  assert.equal((await run(() => new Response("<p>proxy</p>"))).status, "broken");
});

test("a dropped connection keeps the activity already received", async () => {
  const stream = manual();
  const scanner = createScanner(async () => sse(stream.body));
  scanner.start(manifest);
  stream.push(phase("a"));
  await until(scanner, s => s.events.length === 1);
  stream.fail();
  const state = await until(scanner, settled);
  assert.deepEqual([state.status, state.events.length], ["broken", 1]);
});

test("HTTP errors keep the server message and are told apart", async () => {
  const reply = (status: number, body = JSON.stringify({ message: "TEST message" })) => () => new Response(body, { status });
  assert.deepEqual([(await run(reply(400))).status, (await run(reply(400))).message], ["rejected", "TEST message"]);
  assert.equal((await run(reply(429))).status, "limited");
  assert.equal((await run(reply(500, "<html>"))).status, "unreachable");
  assert.equal((await run(() => Promise.reject(new TypeError("offline")))).status, "unreachable");
});

test("stop aborts the request, cancels the stream and ignores later events", async () => {
  const stream = manual();
  let signal: AbortSignal | undefined;
  const scanner = createScanner(async (_url, init) => { signal = init?.signal ?? undefined; return sse(stream.body); });
  scanner.start(manifest);
  stream.push(phase("a"));
  await until(scanner, s => s.events.length === 1);
  scanner.stop();
  assert.equal(scanner.getState().status, "stopped");
  assert.ok(signal?.aborted);
  try { stream.push(phase("late")); } catch { /* already cancelled */ }
  await new Promise(r => setTimeout(r, 20));
  assert.equal(stream.cancelled.value, true);
  assert.equal(scanner.getState().events.length, 1);
});

test("a second scan replaces the first and drops its late events", async () => {
  const [one, two] = [manual(), manual()];
  const signals: AbortSignal[] = [];
  let calls = 0;
  // The first transport ignores abort, so only the run check can reject its events.
  const scanner = createScanner(async (_url, init) => {
    signals.push(init!.signal!);
    return calls++ ? sse(two.body) : new Promise(r => setTimeout(() => r(sse(one.body)), 20));
  });
  scanner.start(manifest);
  const first = scanner.getState().run;
  scanner.start(replay);
  one.push(phase("stale"));
  two.push(phase("fresh"));
  await new Promise(r => setTimeout(r, 50));
  const state = scanner.getState();
  assert.ok(signals[0].aborted && !signals[1].aborted);
  assert.ok(state.run > first);
  assert.deepEqual(state.events, [phase("fresh")]);
  assert.deepEqual(state.input, replay);
  scanner.stop();
});

test("reset clears the report, the trace and a running request", async () => {
  const { events } = loadSample("complete");
  const scanner = createScanner(async () => sse(events.map(frame).join("")));
  scanner.start(manifest);
  await until(scanner, settled);
  scanner.reset();
  const { status, report, trace, events: left, input } = scanner.getState();
  assert.deepEqual([status, report, trace, left, input], ["idle", null, null, [], null]);
});

test("a report in the wrong mode is refused", async () => {
  const body = (name: "complete" | "replay") => () => sse(loadSample(name).events.map(frame).join(""));
  assert.deepEqual([(await run(body("complete"), replay)).status, (await run(body("complete"), replay)).report], ["broken", null]);
  assert.equal((await run(body("replay"), manifest)).report, null);
});

test("the real replay runs offline through the scan route", async () => {
  const handler = createScanHandler({ detection, get: async () => { throw Error("network used"); } });
  const scanner = createScanner(async (_url, init) => handler(new Request("http://localhost/api/scan", init)));
  scanner.start(replay);
  const state = await until(scanner, settled);
  assert.equal(state.status, "complete", state.message);
  assert.equal(state.report?.isReplay, true);
  assert.equal(state.trace?.events.every(e => e.type === "phase_update"), true);
});

test("missing services give a finished but incomplete report", async () => {
  const handler = createScanHandler({ detection, get: async () => new Response("down", { status: 503 }) });
  const scanner = createScanner(async (_url, init) => handler(new Request("http://localhost/api/scan", init)));
  const key = process.env.PRODUCK_API_KEY;
  delete process.env.PRODUCK_API_KEY;
  try {
    scanner.start({ ...manifest, manifestContent: '{"dependencies":{"test-only":"1.0.0"}}' });
    const state = await until(scanner, settled);
    assert.equal(state.status, "complete", state.message);
    assert.equal(state.report?.summary.incompletePackages, 1);
    assert.equal(state.report?.produckTelemetry.totalSearchCalls, 0);
    assert.ok(state.events.some(e => e.type === "phase_update" && e.payload.status === "warning"));
  } finally { if (key !== undefined) process.env.PRODUCK_API_KEY = key; }
});

test("inputs are checked before anything is sent", () => {
  const fields = { url: "", filename: "package.json", content: "", preset: "preset-axios-replay" } as const;
  const url = (value: string) => buildRequest("github_url", { ...fields, url: value });
  assert.deepEqual(url("  https://github.com/owner/repo "), { input: { inputType: "github_url", githubUrl: "https://github.com/owner/repo" } });
  for (const bad of ["", "owner/repo", "http://github.com/a/b", "https://github.com/a", "https://github.com/a/b?x=1",
    "https://github.com/a/b/tree/main", "https://user:pw@github.com/a/b", "https://example.com/a/b", "javascript:alert(1)"])
    assert.ok("error" in url(bad), bad);
  const text = (content: string) => buildRequest("manifest_text", { ...fields, content });
  assert.ok("error" in text(" \n "));
  assert.ok("input" in text("{}"));
  // Escaping and multi-byte characters count towards the 1 MiB request.
  assert.ok("input" in text("a".repeat(1048000)));
  assert.ok("error" in text("a".repeat(1048576)));
  assert.ok("error" in text("é".repeat(600000)));
  assert.deepEqual(buildRequest("preset", fields), { input: replay });
});
