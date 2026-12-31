import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { explain } from "../../src/lib/agent/prompts.ts";
import { detection } from "../../src/lib/agent/detection.ts";
import { finding } from "../../src/lib/agent/pipeline.ts";
import { createContext, SCAN_CALLS } from "../../src/lib/mcp/context.ts";
import { containsSecret } from "../../src/lib/mcp/io.ts";
import type { Investigation } from "../../src/lib/schemas/scan.ts";

const GROQ = "https://api.groq.com/openai/v1/chat/completions";
const OPENAI = "https://api.openai.com/v1/chat/completions";
const KEYS = { GROQ_API_KEY: "groq-unit-test", OPENAI_API_KEY: "openai-unit-test" };
const names = ["GROQ_API_KEY", "OPENAI_API_KEY", "MODEL_ID"] as const;
const groq = { GROQ_API_KEY: KEYS.GROQ_API_KEY, MODEL_ID: "openai/gpt-oss-20b" };
type Env = Partial<Record<(typeof names)[number], string>>;

function setEnv(t: TestContext, env: Env) {
  const old = names.map(name => [name, process.env[name]] as const);
  const apply = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  for (const name of names) apply(name, env[name]);
  t.after(() => old.forEach(([name, value]) => apply(name, value)));
}

const answer = (content: unknown) => async () => Response.json({ choices: [{ message: { content } }] });

/** Groq answers with JSON that follows our schema. */
const choose = (choice: unknown) => answer(JSON.stringify({ choice }));

let made = 0;
async function run(t: TestContext, env: Env, reply: (init: RequestInit) => Promise<Response>, calls = 1,
  only?: string[]) {
  setEnv(t, env);
  const mock = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    made++;
    return reply(init);
  });
  const replay = detection.loadPreset("preset-axios-replay");
  assert.ok(replay.inputType === "replay");
  const p = finding(detection, replay.cases[0].evidence, null, []);
  if (only) p.behavioralSignals = p.behavioralSignals.filter(s => only.includes(s.signalId));
  const before = structuredClone(p);
  const result: Investigation = { innocentExplanation: null, evidenceFor: [], evidenceAgainst: [], notFound: [] };
  const scope = createContext(new AbortController().signal, () => {}, false);
  try {
    for (let i = 0; i < calls; i++) await explain(p, result, scope);
    assert.deepEqual(p, before);
    const trace = scope.trace(crypto.randomUUID()).events.map(e => e.type === "direct_call" &&
      [e.payload.service, e.payload.purpose, e.payload.status]);
    const requests = mock.mock.calls.map(({ arguments: [url, init = {}] }) => ({ url: String(url), init,
      body: JSON.parse(String(init.body)) }));
    return { result, trace, requests, spent: SCAN_CALLS - scope.budget.remaining };
  } finally {
    await scope.close();
  }
}

const bearer = (init: RequestInit) => new Headers(init.headers).get("authorization");
const rules = /publisher migration/;
const entry = (status: string) => [["other", "Model explanation", status]];

test("Groq is used with its own key and only the fields it supports", async t => {
  const { result, trace, requests } = await run(t,
    { GROQ_API_KEY: KEYS.GROQ_API_KEY, MODEL_ID: "openai/gpt-oss-20b" }, choose("build"));
  assert.match(String(result.innocentExplanation), /build change/);
  assert.deepEqual(result.notFound, []);
  assert.equal(requests[0].url, GROQ);
  assert.equal(requests[0].init.redirect, "error");
  assert.equal(bearer(requests[0].init), "Bearer " + KEYS.GROQ_API_KEY);
  const { messages, ...fields } = requests[0].body;
  assert.deepEqual(fields, { model: "openai/gpt-oss-20b", max_completion_tokens: 512,
    reasoning_effort: "low", include_reasoning: false,
    response_format: { type: "json_schema", json_schema: { name: "choice", strict: true, schema: {
      type: "object", properties: { choice: { type: "string", enum: ["publisher", "build", "source"] } },
      required: ["choice"], additionalProperties: false } } } });
  assert.deepEqual(Object.keys(JSON.parse(messages[1].content).options), ["publisher", "build", "source"]);
  assert.doesNotMatch(JSON.stringify(messages), /axios|plain-crypto|https?:|1\.14\.1/);
  assert.deepEqual(trace, entry("success"));
});

test("the schema lists only the choices that fit this package", async t => {
  const { result, requests } = await run(t, groq, choose("build"), 1, ["NEW_INSTALL_SCRIPT"]);
  assert.match(String(result.innocentExplanation), /build change/);
  assert.deepEqual(requests[0].body.response_format.json_schema.schema.properties.choice.enum, ["build"]);
});

test("OpenAI is used when only its key is set, with its request unchanged", async t => {
  const { result, requests } = await run(t, { OPENAI_API_KEY: KEYS.OPENAI_API_KEY, MODEL_ID: "test-model" }, answer("source"));
  assert.equal(requests[0].url, OPENAI);
  assert.equal(bearer(requests[0].init), "Bearer " + KEYS.OPENAI_API_KEY);
  const { model, store, max_completion_tokens, messages, ...rest } = requests[0].body;
  assert.deepEqual([model, store, max_completion_tokens, messages.length, rest], ["test-model", false, 96, 2, {}]);
  assert.match(String(result.innocentExplanation), /Source tags/);
});

test("with both keys, Groq is used and never sees the OpenAI key", async t => {
  const { requests } = await run(t, { ...KEYS, MODEL_ID: "openai/gpt-oss-20b" }, choose("build"));
  assert.deepEqual(requests.map(r => r.url), [GROQ]);
  assert.equal(bearer(requests[0].init), "Bearer " + KEYS.GROQ_API_KEY);
  assert.ok(!JSON.stringify(requests).includes(KEYS.OPENAI_API_KEY));
});

test("a Groq failure does not fall through to OpenAI", async t => {
  const { requests } = await run(t, { ...KEYS, MODEL_ID: "openai/gpt-oss-20b" }, async () => new Response("", { status: 500 }));
  assert.deepEqual(requests.map(r => r.url), [GROQ]);
});

for (const [name, env] of Object.entries<Env>({
  "no key": { MODEL_ID: "openai/gpt-oss-20b" },
  "a blank key": { GROQ_API_KEY: "  ", MODEL_ID: "openai/gpt-oss-20b" },
  "no MODEL_ID": KEYS,
})) test(name + " means no call, no trace entry and no budget spent", async t => {
  const { result, trace, requests, spent } = await run(t, env, answer("build"));
  assert.match(String(result.innocentExplanation), rules);
  assert.deepEqual(result.notFound, ["Model unavailable. Explanation uses signal rules."]);
  assert.deepEqual([trace, requests, spent], [[], [], 0]);
});

for (const [name, reply, status] of [
  ["an HTTP error", async () => Response.json({ error: { message: "bad " + KEYS.GROQ_API_KEY } }, { status: 401 }), "failed"],
  ["a network error", async () => { throw Error("bad " + KEYS.GROQ_API_KEY); }, "failed"],
  ["an empty answer", answer(""), "success"],
  ["a missing answer", answer(null), "success"],
  ["plain text", answer("build"), "success"],
  ["a choice that does not fit this package", choose("timing"), "success"],
  ["a signal name", choose("PUBLISHER_CHANGED"), "success"],
  ["a choice that is not text", choose(["build"]), "success"],
  ["JSON without a choice", answer("null"), "success"],
  ["an invalid answer", choose("GREEN_NO_SIGNALS https://example.invalid/ " + KEYS.GROQ_API_KEY), "success"],
] as const) test(name + " falls back to the rules without leaking anything", async t => {
  const { result, trace } = await run(t, groq, reply);
  assert.match(String(result.innocentExplanation), rules);
  assert.deepEqual(result.notFound, ["Model explanation unavailable. Explanation uses signal rules."]);
  assert.deepEqual(trace, entry(status));
  assert.doesNotMatch(JSON.stringify([result, trace]), /groq-unit-test|example\.invalid|GREEN_NO/);
});

test("a slow model is stopped after five seconds and falls back", async t => {
  const original = AbortSignal.timeout.bind(AbortSignal);
  const limits: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => { limits.push(ms); return original(20); });
  const { result, trace } = await run(t, groq, init => new Promise((_, reject) => {
    // The interval keeps the process alive, as an open socket would.
    const open = setInterval(() => {}, 1000);
    init.signal!.addEventListener("abort", () => { clearInterval(open); reject(init.signal!.reason); }, { once: true });
  }));
  assert.deepEqual(limits, [5000]);
  assert.match(String(result.innocentExplanation), rules);
  assert.deepEqual(trace, entry("failed"));
});

test("the Groq key counts as a configured secret", t => {
  setEnv(t, { GROQ_API_KEY: KEYS.GROQ_API_KEY });
  assert.equal(containsSecret(JSON.stringify({ text: KEYS.GROQ_API_KEY })), true);
  assert.equal(containsSecret("harmless"), false);
});

// Last in this file, because it uses up the daily allowance of this process.
test("no more than 25 calls are made per day", async t => {
  const { result, requests, trace } = await run(t, groq, choose("build"), 30);
  assert.equal(made, 25);
  assert.equal(trace.length, requests.length);
  assert.ok(result.notFound.includes("Model budget exhausted. Explanation uses signal rules."));
});
