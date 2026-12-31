import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { afterEach, test } from "node:test";
import { proxy } from "../../src/proxy.ts";

const original = process.env.DEMO_PASSWORD;
afterEach(() => {
  if (original === undefined) delete process.env.DEMO_PASSWORD;
  else process.env.DEMO_PASSWORD = original;
});
const password = randomBytes(12).toString("hex");
const basic = (value: string) => "Basic " + Buffer.from(value).toString("base64");
const visit = (authorization?: string, path = "/", init: RequestInit = {}) =>
  proxy(new Request("http://localhost" + path, { ...init, headers: authorization === undefined ? {} : { authorization } }));

test("without DEMO_PASSWORD every request passes, with or without credentials", () => {
  for (const unset of [undefined, ""]) {
    if (unset === undefined) delete process.env.DEMO_PASSWORD;
    else process.env.DEMO_PASSWORD = unset;
    for (const header of [undefined, basic("demo:"), basic("demo:wrong"), "nonsense"]) assert.equal(visit(header), undefined);
  }
});
test("with DEMO_PASSWORD the right credentials pass on pages, files and API routes", () => {
  process.env.DEMO_PASSWORD = password;
  for (const path of ["/", "/?sample=mixed", "/_next/static/a.js", "/api/scan", "/api/investigate", "/api/alert/discord", "/api/about", "/api/mcp"]) {
    assert.equal(visit(basic("demo:" + password), path), undefined, path);
    assert.equal(visit(undefined, path)?.status, 401, path);
  }
  assert.equal(visit(basic("demo:" + password).replace("Basic", "basic")), undefined);
  for (const method of ["POST", "HEAD", "OPTIONS"]) assert.equal(visit(undefined, "/api/scan", { method })?.status, 401, method);
});
test("wrong or malformed credentials are refused", () => {
  process.env.DEMO_PASSWORD = password;
  const valid = basic("demo:" + password);
  for (const header of ["", "Basic", "Basic ", "Basic !!!", valid + "!", valid.replace("Basic", "Bearer"), "demo:" + password,
    basic(""), basic("demo"), basic("demo:"), basic(":" + password), basic("Demo:" + password), basic("admin:" + password),
    basic("demo:" + password + "x"), basic("demo:" + password.slice(1)), basic("demo:" + password.toUpperCase() + "Z"),
    basic("demo:" + password + "\n"), basic("demo:undefined"), basic("x".repeat(100_000))])
    assert.equal(visit(header)?.status, 401, JSON.stringify(header.slice(0, 12)));
});
test("passwords may hold colons, spaces and other alphabets", () => {
  process.env.DEMO_PASSWORD = "a:b c:ü語";
  assert.equal(visit(basic("demo:a:b c:ü語")), undefined);
  assert.equal(visit(basic("demo:a"))?.status, 401);
});
test("the refusal asks for a login, is not stored and repeats nothing", async t => {
  process.env.DEMO_PASSWORD = password;
  const logs = (["log", "info", "warn", "error", "debug"] as const).map(name => t.mock.method(console, name, () => {}));
  const response = visit(basic("demo:guess-" + password))!;
  assert.equal(response.headers.get("www-authenticate"), 'Basic realm="PhantomSBOM", charset="UTF-8"');
  assert.equal(response.headers.get("cache-control"), "no-store");
  const text = JSON.stringify([...response.headers]) + await response.text();
  assert.ok(!text.includes(password) && !text.includes("guess"));
  assert.ok(logs.every(log => log.mock.callCount() === 0));
});
