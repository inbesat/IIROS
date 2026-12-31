import assert from "node:assert/strict";
import test from "node:test";
import { loadSample } from "../../samples/index.ts";
import { createReviewStore } from "../../src/app/api/review.ts";
import { createReviews } from "../../src/components/scan/review-store.ts";
import { createScanner } from "../../src/components/scan/scanner-store.ts";
import { packageKey } from "../../src/lib/schemas/ports.ts";

const { report, events } = loadSample("mixed");
const keyOf = (name: string) => {
  const p = report.packages.find(p => p.name === name)!;
  return packageKey({ ...p, version: p.currentVersion });
};
const key = keyOf("sample-threshold");
const other = keyOf("sample-known");

// The page's client against P1's real routes. The sender is fake and nothing leaves this process.
function setup(options: { destination?: string; send?: () => Promise<void> } = { destination: "test" }) {
  const sent: string[] = [];
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const clock = { server: 1_000_000, skew: 0 };
  const target = { value: options.destination };
  const server = createReviewStore({
    enabled: true, time: () => clock.server, destination: () => target.value,
    open: () => ({ call: async () => { throw Error("offline"); }, close: async () => {} }),
    async fakeSender(message) { await options.send?.(); sent.push(message); },
  });
  server.save("s", report, 5);
  const fetcher = (async (path: string, init: RequestInit) => {
    calls.push({ path, body: JSON.parse(String(init.body)) });
    const request = new Request("http://localhost" + path, { ...init,
      headers: { ...init.headers as Record<string, string>, cookie: "phantomsbom_session=s" } });
    const response = await (path === "/api/investigate" ? server.review(request) : server.discord(request));
    response.headers.set("Date", new Date(clock.server).toUTCString());
    return response;
  }) as typeof fetch;
  const reviews = createReviews(report.scanId, fetcher, () => clock.server + clock.skew);
  return { reviews, sent, calls, clock, target, alert: (k = key) => reviews.getState().get(k).alert,
    investigation: (k = key) => reviews.getState().get(k).investigation };
}
// Answers every request with one fixed response, or a network failure.
const answering = (respond: () => Response) =>
  createReviews(report.scanId, (async () => respond()) as typeof fetch);
const reply = (status: number, message: string) => () => Response.json({ message }, { status });

test("an investigation adds evidence and leaves the report alone", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("offline only"));
  const before = structuredClone(report);
  const s = setup();
  assert.equal(s.calls.length, 0, "nothing starts by itself");
  await Promise.all([s.reviews.investigate(key), s.reviews.investigate(key)]);
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.calls[0].body, { scanId: report.scanId, packageKey: key });
  assert.equal(s.investigation().status, "done");
  assert.ok(s.investigation().result!.investigation.notFound.length);
  assert.equal(s.investigation(other).status, "idle");
  await s.reviews.investigate(key);
  assert.equal(s.calls.length, 1, "a finished review is not repeated");
  assert.deepEqual(report, before);
});

test("investigation failures are told apart", async () => {
  const run = async (respond: () => Response) => {
    const reviews = answering(respond);
    await reviews.investigate(key);
    return { ...reviews.getState().get(key).investigation, expired: reviews.getState().expired };
  };
  assert.equal((await run(reply(503, "Investigation unavailable."))).status, "failed");
  const limited = await run(reply(429, "Investigation limit reached."));
  assert.deepEqual([limited.status, limited.message], ["limited", "Investigation limit reached."]);
  assert.equal((await run(reply(410, "gone"))).expired, true);
  const offline = await run(() => { throw new TypeError("network"); });
  assert.deepEqual([offline.status, offline.message], ["failed", "The server could not be reached."]);
  // A reply that breaks the contract is never displayed.
  assert.equal((await run(() => Response.json({ investigation: { verdict: "GREEN_NO_SIGNALS" }, events: [] }))).status, "failed");
});

test("a preview sends nothing, and approving sends the exact message once", async () => {
  const s = setup();
  await s.reviews.preview(key);
  assert.equal(s.alert().status, "ready");
  assert.deepEqual(s.sent, []);
  const { message, previewId } = s.alert().preview!;
  await Promise.all([s.reviews.approve(key), s.reviews.approve(key), s.reviews.approve(key)]);
  assert.deepEqual(s.sent, [message]);
  assert.equal(s.calls.length, 2);
  assert.deepEqual(s.calls[1].body, { action: "approve", previewId }, "approval cannot carry a message");
  assert.deepEqual([s.alert().status, s.alert().via], ["accepted", "fake"]);
  await s.reviews.approve(key);
  await s.reviews.preview(key);
  assert.equal(s.calls.length, 2, "an accepted alert is final");
});

test("an expired preview cannot be approved, whatever the local clock says", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const skew of [0, 3_600_000, -3_600_000]) {
    const s = setup();
    s.clock.skew = skew;
    await s.reviews.preview(key);
    assert.equal(s.alert().status, "ready", "skew " + skew);
    s.clock.server += 121_000;
    // The timer can be late in a background tab, so approving checks the time too.
    await s.reviews.approve(key);
    assert.equal(s.alert().status, "expired");
    assert.equal(s.calls.length, 1);
    await s.reviews.preview(key);
    assert.equal(s.alert().status, "ready", "a new preview is allowed");
    t.mock.timers.tick(121_000);
    assert.equal(s.alert().status, "expired", "it also expires on its own");
    assert.deepEqual(s.sent, []);
  }
});

test("a server 410 on approval offers a new preview, and an old scan ends follow-up", async () => {
  const s = setup();
  await s.reviews.preview(key);
  s.clock.server += 121_000;
  s.clock.skew = -121_000;
  await s.reviews.approve(key);
  assert.equal(s.calls.length, 2);
  assert.equal(s.alert().status, "expired");
  s.clock.server += 900_000;
  await s.reviews.preview(key);
  assert.equal(s.reviews.getState().expired, true);
  const count = s.calls.length;
  await s.reviews.preview(other);
  await s.reviews.investigate(other);
  assert.equal(s.calls.length, count, "an expired scan sends no more requests");
});

test("an unclear delivery is never retried or called a failure to send", async () => {
  const s = setup({ destination: "test", send: async () => { throw Error("lost"); } });
  await s.reviews.preview(key);
  await s.reviews.approve(key);
  assert.equal(s.alert().status, "unknown");
  await s.reviews.approve(key);
  assert.equal(s.calls.length, 2);
  const preview = { previewId: "p", message: "TEST", expiresAt: new Date(Date.now() + 60000).toISOString() };
  for (const respond of [reply(500, "x"), reply(503, "x"), () => { throw new TypeError("network"); },
    () => new Response("<html>"), () => Response.json({ status: "queued", via: "discord" })]) {
    let first = true;
    const reviews = answering(() => { if (!first) return respond(); first = false; return Response.json(preview); });
    await reviews.preview(key);
    await reviews.approve(key);
    assert.equal(reviews.getState().get(key).alert.status, "unknown");
    reviews.dispose();
  }
});

test("a changed destination, a second alert and a missing destination say so", async () => {
  const s = setup();
  await s.reviews.preview(key);
  s.target.value = "elsewhere";
  await s.reviews.approve(key);
  assert.deepEqual([s.alert().status, s.alert().message], ["refused", "Destination changed. Create a new preview."]);
  assert.deepEqual(s.sent, []);
  const none = setup({});
  await none.reviews.preview(key);
  assert.equal(none.alert().status, "unavailable");
});

test("the server with no sender reports that nothing was sent", async () => {
  const server = createReviewStore({ enabled: true, destination: () => "test" });
  server.save("s", report, 5);
  const reviews = createReviews(report.scanId, (async (path: string, init: RequestInit) => server.discord(
    new Request("http://localhost" + path, { ...init, headers: { "Content-Type": "application/json", cookie: "phantomsbom_session=s" } }))) as typeof fetch);
  await reviews.preview(key);
  await reviews.approve(key);
  const alert = reviews.getState().get(key).alert;
  assert.equal(alert.preview?.previewOnly, true);
  assert.equal(alert.status, "ready", "approval is blocked locally");
  reviews.dispose();
});

test("follow-up needs a finished live scan and the server's permission", async () => {
  const run = async (name: "mixed" | "replay", review: string | null, last = true) => {
    const sample = loadSample(name);
    const frames = (last ? sample.events : sample.events.slice(0, -1)).map(e => "data: " + JSON.stringify(e) + "\n\n").join("");
    const scanner = createScanner((async () => new Response(frames, { headers: { "Content-Type": "text/event-stream",
      ...(review && { "X-PhantomSBOM-Review": review }) } })) as typeof fetch);
    const done = new Promise<void>(resolve => scanner.subscribe(() => {
      if (!["connecting", "running"].includes(scanner.getState().status)) resolve();
    }));
    scanner.start(name === "replay" ? { inputType: "preset", presetId: "preset-axios-replay" }
      : { inputType: "manifest_text", manifestFilename: "package.json", manifestContent: "{}" });
    await done;
    return scanner;
  };
  const live = await run("mixed", "session");
  assert.notEqual(typeof live.getState().reviews, "string");
  live.reset();
  assert.equal(typeof live.getState().reviews, "string");
  assert.match(String((await run("mixed", "disabled")).getState().reviews), /server/);
  assert.match(String((await run("mixed", null)).getState().reviews), /server/);
  // Replay stays off even if a header is wrong.
  assert.match(String((await run("replay", "session")).getState().reviews), /replay/);
  assert.match(String((await run("mixed", "session", false)).getState().reviews), /finished/);
  assert.ok(events.length);
});
