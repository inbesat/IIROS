import assert from "node:assert/strict";
import { test } from "node:test";
import { createRecorder } from "./recorder.ts";

const json = (body: string) => new Response(body, { headers: { "content-type": "application/json" } });

test("recorded reads replay without touching the network again", async () => {
  let calls = 0;
  const r = createRecorder(async () => { calls++; return json('{"a":1}'); }, () => { throw Error("unused"); });
  assert.deepEqual(await (await r.live.get("https://x.test/a")).json(), { a: 1 });
  for (let i = 0; i < 2; i++) {
    const again = await r.replay.get("https://x.test/a");
    assert.equal(again.headers.get("content-type"), "application/json");
    assert.deepEqual(await again.json(), { a: 1 });
  }
  assert.equal(calls, 1);
});

test("a read that was never recorded fails instead of going live", async () => {
  const r = createRecorder(async () => json("{}"), () => { throw Error("unused"); });
  await assert.rejects(async () => r.replay.get("https://x.test/new"), /not recorded/);
});

test("recording stops just past the app's size limit", async () => {
  let sent = 0;
  const endless = new ReadableStream<Uint8Array>({ pull(c) { sent += 1048576; c.enqueue(new Uint8Array(1048576)); } });
  const r = createRecorder(async () => new Response(endless, { headers: { "content-type": "application/json" } }),
    () => { throw Error("unused"); });
  const body = await (await r.live.get("https://x.test/big")).arrayBuffer();
  assert.ok(body.byteLength > 48 * 1048576);
  assert.ok(sent < 53 * 1048576);
});

test("failures replay as failures, for reads and provider calls", async () => {
  const r = createRecorder(async () => { throw Error("down"); }, () => ({
    call: async (_name, code) => { if (code === "bad") throw Error("refused"); return { ok: code }; }, close: async () => {},
  }));
  await assert.rejects(async () => r.live.get("https://x.test/a"));
  await assert.rejects(async () => r.replay.get("https://x.test/a"), /recorded failure/);
  const signal = new AbortController().signal;
  const live = r.live.open();
  assert.deepEqual(await live.call("execute", "good", signal), { ok: "good" });
  await assert.rejects(live.call("execute", "bad", signal));
  const replay = r.replay.open();
  assert.deepEqual(await replay.call("execute", "good", signal), { ok: "good" });
  await assert.rejects(replay.call("execute", "bad", signal), /recorded failure/);
  await assert.rejects(replay.call("search", "good", signal), /not recorded/);
});
