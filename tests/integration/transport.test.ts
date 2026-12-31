import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { POST } from "../../src/app/api/scan/route.ts";
import { createScanHandler } from "../../src/lib/agent/orchestrator.ts";
import { createContext, SCAN_CALLS } from "../../src/lib/mcp/context.ts";
import { createSession, endpoint, type Session } from "../../src/lib/mcp/client.ts";
import { metadataURL } from "../../src/lib/mcp/io.ts";
import { ScanTranscript, type SSEStreamEvent } from "../../src/lib/schemas/scan.ts";
import type { DiscoveryRequest, MetadataRequest } from "../../src/lib/schemas/ports.ts";
import { fakeDetection } from "../../samples/fakes.ts";
import { loadSample } from "../../samples/index.ts";

const input = { inputType: "manifest_text", manifestFilename: "package.json", manifestContent: "{}" };
function request(body = JSON.stringify(input), signal?: AbortSignal) {
  return new Request("http://localhost/api/scan", { method: "POST", body, signal,
    headers: { "Content-Type": "application/json; charset=utf-8" } });
}

async function frames(response: Response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type")!, /^text\/event-stream/);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  const events = [];
  for (const byte of bytes) {
    pending += decoder.decode(Uint8Array.of(byte), { stream: true });
    if (pending.endsWith("\n\n")) {
      assert.ok(pending.startsWith("data: "));
      events.push(JSON.parse(pending.slice(6)));
      pending = "";
    }
  }
  assert.equal(pending + decoder.decode(), "");
  return ScanTranscript.parse(events);
}

const marker = "TEST_PRIVATE_MARKER";
const tags = { goal: "tags", owner: "example", repo: "demo" } as const;
const route = { count: 1, provider: "github", route: "github:get:/repos/{owner}/{repo}/tags",
  auth: "ready", method: "GET", path: "/repos/{owner}/{repo}/tags", body: [],
  params: ["owner","repo","per_page"].map(name => ({ name,
    location: name === "per_page" ? "query" : "path", required: name !== "per_page" })) };
const direct = { source: "npm registry", name: "@example/demo", version: "1.0.0" } as const;

test("byte-split partial SSE, fake detection, skipped stage and sanitized ordered trace", async () => {
  const post = createScanHandler({
    get: async (url, options) => {
      assert.equal(url, "https://registry.npmjs.org/%40example%2Fdemo/1.0.0");
      assert.equal(options?.redirect, "error");
      assert.equal(new Headers(options?.headers).has("authorization"), false);
      return Response.json({ description: marker });
    },
    open: () => ({ async call() { throw Error(marker); }, async close() {} }),
    async run(req, ctx) {
      const { dependencies } = await fakeDetection.parseInput(req, ctx);
      assert.equal(dependencies.length, 1);
      assert.ok((await ctx.readMetadata(direct)).ok);
      assert.equal((await ctx.callDiscovered(tags)).ok, false);
      ctx.emit({ type: "error", payload: { message: marker, recoverable: true } });
      return loadSample("incomplete").report;
    },
  });
  const events = await frames(await post(request()));
  assert.deepEqual(events.map(e => e.type), ["phase_update", "direct_call", "mcp_search",
    "error", "phase_update", "phase_update", "final_report", "trace_ready"]);
  assert.match(JSON.stringify(events), /Investigation skipped/);
  assert.ok(!JSON.stringify(events).includes(marker));
  const report = events.at(-2);
  assert.ok(report?.type === "final_report");
  assert.equal(report.payload.target.label, "SAMPLE · synthetic package");
  assert.equal(report.payload.produckTelemetry.totalSearchCalls, 1);
});

test("production POST handles an empty manifest without inventing findings", async () => {
  const events = await frames(await POST(request()));
  const final = events.at(-2);
  assert.ok(final?.type === "final_report");
  assert.deepEqual(final.payload.packages, []);
  assert.match(final.payload.summary.brief, /No supported dependencies found/);
  assert.ok(!JSON.stringify(events).includes("SAMPLE"));
});

test("goal search stays public and scoped, repeated OSV reads reuse a validated route", async () => {
  const calls: string[] = [];
  const post = createScanHandler({
    open: () => ({ async call(name, code) {
      calls.push(name);
      assert.ok(!code.includes(marker));
      if (name === "search") {
        assert.ok(code.includes("known vulnerabilities for a package version"));
        return { count:1, route:"osv:post:/v1/query", provider:"osv", method:"POST",
          auth:"public", path:"/v1/query", params:[], body:["package","version"] };
      }
      assert.ok(code.includes('"route_id":"osv:post:/v1/query"'));
      return { status:200, truncated:false, body:{ vulns:[] } };
    }, async close() {} }),
    async run(_, ctx) {
      for (const version of ["1.0.0","1.0.1"]) {
        const result = await ctx.callDiscovered({ goal:"advisories", dependency:{
          name:"example", ecosystem:"npm", version, versionSource:"exact",
          sourceFile:marker, declaredRange:null, isDirect:true,
        } });
        assert.ok(result.ok);
      }
      return loadSample("complete").report;
    },
  });
  const events = await frames(await post(request()));
  assert.deepEqual(calls, ["search","execute","execute"]);
  const last = events.at(-1);
  assert.ok(last?.type === "trace_ready");
  assert.equal(last.payload.summaryMetrics.executeCalls, 2);
  assert.equal(last.payload.summaryMetrics.searchCalls, 1);
  assert.ok(!JSON.stringify(events).includes(marker));
});

test("invalid and oversized requests receive JSON before streaming", async () => {
  const post = createScanHandler();
  for (const body of ["{", "{}", JSON.stringify({ ...input, code: "() => 1" }),
    JSON.stringify({ ...input, options: { maxInvestigations: 6 } }),
    JSON.stringify({ ...input, manifestContent: "é".repeat(524288) })]) {
    const res = await post(request(body));
    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(await res.json()), ["message"]);
  }
  for (let i = 0; i < 7; i++) await post(request("{}"));
  assert.equal((await post(request())).status, 429);
});

test("raw URLs, arbitrary code, traversal and unsupported metadata rejected before IO", async () => {
  const scope = createContext(new AbortController().signal, () => {}, false,
    { open: () => assert.fail(), get: async () => assert.fail() });
  assert.equal(metadataURL({ source: "PyPI", name: "My_Example.x" }), "https://pypi.org/simple/my-example-x/");
  assert.equal(metadataURL({ source: "PyPI", name: "example", version: "1.0" }), "https://pypi.org/pypi/example/1.0/json");
  assert.equal(metadataURL({source:"raw.githubusercontent.com", ...{owner:"team",repo:"project"},
    ref:"main", filename:"package-lock.json"}), "https://raw.githubusercontent.com/team/project/main/package-lock.json");
  for (const bad of [{ ...direct, name: "../archive.tgz" }, { ...direct, url: "https://example.invalid" },
    {source:"raw.githubusercontent.com",owner:"x",repo:"y",ref:"..",filename:"package.json"}])
    assert.deepEqual(await scope.ctx.readMetadata(bad as MetadataRequest),
      { ok:false, reason:"invalid", message:"Metadata check unavailable (invalid)" });
  for (const bad of [{ ...tags, code: "return 1" }, { ...tags, repo: "../demo" }, { goal:"execute" }]) {
    const result = await scope.ctx.callDiscovered(bad as DiscoveryRequest);
    assert.ok(!result.ok && result.reason === "invalid");
  }
  await scope.close();
});

test("the PyPI index is requested and accepted as JSON only", async () => {
  const run = async (type: string) => {
    const accepts: (string | null)[] = [];
    const scope = createContext(new AbortController().signal, () => {}, false, { get: (async (_: unknown, init: RequestInit) => {
      accepts.push(new Headers(init.headers).get("accept"));
      return new Response("{}", { headers: { "Content-Type": type } });
    }) as typeof fetch });
    const result = await scope.ctx.readMetadata({ source: "PyPI", name: "example" });
    await scope.close();
    return [result.ok, accepts[0]];
  };
  const json = "application/vnd.pypi.simple.v1+json";
  assert.deepEqual(await run(json), [true, json]);
  assert.deepEqual(await run("text/html"), [false, json]);
});

test("route identity, auth, method and schema are independently required", async () => {
  for (const change of [{provider:"other"}, {auth:"connect_required"}, {method:"POST"},
    {path:"/unexpected"}, {route:"other"}, {params:[]}]) {
    const calls: string[] = [];
    const scope = createContext(new AbortController().signal, () => {}, false, {
      open: () => ({async call(name) { calls.push(name); return { ...route, ...change }; }, async close() {} }),
    });
    assert.equal((await scope.ctx.callDiscovered(tags)).ok, false);
    assert.deepEqual(calls, ["search"]);
    await scope.close();
  }
});

for (const retrySucceeded of [false, true]) {
  test("bounded corrected retry, recovery=" + retrySucceeded, async () => {
    const events: SSEStreamEvent[] = [];
    let closed = 0;
    let attempts = 0;
    const scope = createContext(new AbortController().signal, e => events.push(e), false, {
      open: () => ({async call(name, code) {
        if (name === "search") return route;
        attempts++;
        assert.ok(code.includes('"per_page":' + (attempts === 1 ? "10" : "1") + "}"));
        return {status: attempts === 2 && retrySucceeded ? 200 : 422, truncated:false, body:[]};
      }, async close() { closed++; }}),
    });
    assert.equal((await scope.ctx.callDiscovered(tags)).ok, retrySucceeded);
    assert.equal(attempts, 2);
    assert.equal(events.filter(e => e.type === "quirk_healed").length, Number(retrySucceeded));
    await scope.close();
    assert.equal(closed, 1);
  });
}

test("consumer cancellation and request abort close the active SDK session", async () => {
  for (const cancelReader of [true,false]) {
    let closed = 0;
    const started = Promise.withResolvers<AbortSignal>();
    const ac = new AbortController();
    const post = createScanHandler({
      open: () => ({ async call(_, __, signal) {
        started.resolve(signal);
        return new Promise((_, reject) => signal.addEventListener("abort", () => reject(Error())));
      }, async close() { closed++; } }),
      async run(_, ctx) { await ctx.callDiscovered(tags); throw Error(); },
    });
    const reader = (await post(request(undefined, ac.signal))).body!.getReader();
    await reader.read();
    const signal = await started.promise;
    if (cancelReader) await reader.cancel(); else ac.abort();
    assert.equal(signal.aborted, true);
    assert.equal(closed, 1);
    assert.equal((await reader.read()).done, true);
  }
});

test("deadline closes an uncooperative runner with a fatal error", async () => {
  const post = createScanHandler({ timeoutMs: 10, async run() { await delay(50); throw Error(marker); } });
  const events = await frames(await post(request()));
  assert.match(JSON.stringify(events), /deadline/);
});

test("offline mode blocks all IO and live call budget is finite", async () => {
  let calls = 0;
  const get = async () => { calls++; return Response.json({}); };
  const scope = createContext(new AbortController().signal, () => {}, false, { get });
  for (let i = 0; i < SCAN_CALLS; i++) assert.ok((await scope.ctx.readMetadata(direct)).ok);
  const result = await scope.ctx.readMetadata(direct);
  assert.ok(!result.ok && result.reason === "budget");
  await scope.close();
  const post = createScanHandler({ get, async run(_, ctx) {
    assert.equal((await ctx.readMetadata(direct)).ok, false);
    assert.equal((await ctx.callDiscovered(tags)).ok, false);
    return loadSample("replay").report;
  } });
  await frames(await post(request(JSON.stringify({inputType:"preset",presetId:"preset-axios-replay"}))));
  assert.equal(calls, SCAN_CALLS);
});

test("installed SDK performs initialize and tool calls through the pinned endpoint", async t => {
  const original = process.env.PRODUCK_API_KEY;
  process.env.PRODUCK_API_KEY = marker;
  t.after(() => {
    if (original === undefined) delete process.env.PRODUCK_API_KEY;
    else process.env.PRODUCK_API_KEY = original;
  });
  const methods: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(String(url), endpoint);
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer " + marker);
    if (init.method === "GET") return new Response(null, {status:405});
    const { method, id, params } = JSON.parse(String(init.body));
    methods.push(method);
    if (id === undefined) return new Response(null, {status:202});
    const result = method === "initialize" ? { protocolVersion: params.protocolVersion,
      capabilities:{tools:{}}, serverInfo:{name:"test",version:"1"} } :
      {content:[{type:"text",text:JSON.stringify({result:{count:0}})}]};
    return Response.json({jsonrpc:"2.0",id,result});
  });
  const session: Session = createSession();
  try {
    assert.deepEqual(await session.call("search","async () => ({count:0})",new AbortController().signal),{count:0});
    assert.deepEqual(methods, ["initialize","notifications/initialized","tools/call"]);
  } finally { await session.close(); }
  const post = createScanHandler({ async run() {
    const report = loadSample("complete").report;
    report.summary.brief = marker;
    return report;
  } });
  const events = await frames(await post(request()));
  assert.ok(!JSON.stringify(events).includes(marker));
  assert.equal(events.at(-1)?.type, "error");
});

test("only a successful retry after a transient error counts as recovery", async () => {
  for (const status of [401, 403, 429, 502, 503, 504]) {
    let calls = 0;
    const scope = createContext(new AbortController().signal, () => {}, false, {
      open: () => ({ async call(tool, code) {
        if (tool === "search") return route;
        assert.ok(code.includes('"per_page":10'));
        return { status: calls++ ? 200 : status, truncated: false, body: [] };
      }, async close() {} }),
    });
    const result = await scope.ctx.callDiscovered(tags);
    const metrics = scope.trace(crypto.randomUUID()).summaryMetrics;
    assert.equal(result.ok, status >= 500);
    assert.equal(calls, status >= 500 ? 2 : 1);
    assert.equal(metrics.activity?.failed, 1);
    assert.equal(metrics.activity?.recovered, Number(result.ok));
    await scope.close();
  }
});

for (const [name, fail] of Object.entries({
  "an HTTP error": () => ({ status: 500, truncated: false, body: null }),
  "a rejected tool call": () => { throw Error(); },
})) test(name + " leaves other lookups in the same session running", async () => {
  let opened = 0;
  let closed = 0;
  const healthy = Promise.withResolvers<void>();
  const scope = createContext(new AbortController().signal, () => {}, false, { open: () => {
    opened++;
    const ended = Promise.withResolvers<never>();
    ended.promise.catch(() => {});
    return { async call(tool, code) {
      if (tool === "search") return route;
      if (code.includes('"broken"')) return fail();
      // Closing a real session rejects whatever is still waiting on it.
      if (code.includes('"slow"')) await Promise.race([healthy.promise, ended.promise]);
      return { status: 200, truncated: false, body: [] };
    }, async close() { closed++; ended.reject(Error("closed")); } };
  } });
  assert.ok((await scope.ctx.callDiscovered(tags)).ok);
  // This read is still open when its neighbour fails.
  const slow = scope.ctx.callDiscovered({ ...tags, repo: "slow" });
  const broken = await scope.ctx.callDiscovered({ ...tags, repo: "broken" });
  assert.ok(!broken.ok && broken.reason === "unavailable");
  healthy.resolve();
  assert.equal((await slow).ok, true);
  await scope.close();
  assert.equal(closed, opened, "every session is closed once the scan ends");
});

test("an upstream HTTP error keeps its status through the real adapter, so recovery and access rules apply", async t => {
  const original = process.env.PRODUCK_API_KEY;
  process.env.PRODUCK_API_KEY = marker;
  t.after(() => {
    if (original === undefined) delete process.env.PRODUCK_API_KEY;
    else process.env.PRODUCK_API_KEY = original;
  });
  // Produck marks every upstream error as a tool error, but its envelope still holds the status.
  const upstream = (status: number) => ({ isError: status >= 400, content: [{ type: "text", text: JSON.stringify({
    result: { status, truncated: false, body: status === 200 ? [] : null }, error: null, logs: [], latency_ms: 96 }) }] });
  const crash = { isError: true, content: [{ type: "text", text: JSON.stringify({ result: { status: 200, truncated: false, body: [] },
    error: "sandbox failed", logs: [] }) }] };
  let answers: object[] = [];
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    if (init.method === "GET") return new Response(null, { status: 405 });
    const { method, id, params } = JSON.parse(String(init.body));
    if (id === undefined) return new Response(null, { status: 202 });
    const result = method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} },
      serverInfo: { name: "test", version: "1" } } : params.name === "search" ?
      { content: [{ type: "text", text: JSON.stringify({ result: route }) }] } : answers.shift();
    return Response.json({ jsonrpc: "2.0", id, result });
  });
  for (const [sent, outcome, codes, recovered] of [
    [[upstream(503), upstream(200)], "ok", [503, 200], 1],
    [[upstream(422), upstream(200)], "ok", [422, 200], 1],
    [[upstream(503), upstream(503)], "unavailable", [503, 503], 0],
    [[upstream(403)], "denied", [403], 0],
    [[crash], "unavailable", [undefined], 0],
  ] as const) {
    answers = [...sent];
    const scope = createContext(new AbortController().signal, () => {}, false);
    const result = await scope.ctx.callDiscovered(tags);
    assert.equal(result.ok ? "ok" : result.reason, outcome);
    const { events, summaryMetrics } = scope.trace(crypto.randomUUID());
    assert.deepEqual(events.flatMap(e => e.type === "mcp_execute" ? [e.payload.statusCode] : []), codes);
    assert.equal(summaryMetrics.quirksHealed, recovered);
    assert.equal(answers.length, 0);
    await scope.close();
  }
});
