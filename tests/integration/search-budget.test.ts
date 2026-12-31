import assert from "node:assert/strict";
import test from "node:test";
import { createContext, WEB_SEARCHES } from "../../src/lib/mcp/context.ts";

test("paid search retries share the daily execution limit across scopes", async () => {
  let executions = 0;
  const open = () => ({
    async call(tool: string) {
      if (tool === "search") return { count: 1, provider: "exa", route: "exa:post:/search", method: "POST",
        path: "/search", params: [], body: ["query"], auth: "instant" };
      executions++;
      return { status: 503, truncated: false, body: null };
    },
    async close() {},
  });
  for (let i = 0; i < WEB_SEARCHES / 2 + 1; i++) {
    const scope = createContext(new AbortController().signal, () => {}, false, { open });
    try {
      const result = await scope.ctx.callDiscovered({ goal: "project", owner: "demo", repo: "example" });
      assert(!result.ok);
      assert.equal(result.reason, i * 2 >= WEB_SEARCHES ? "budget" : "unavailable");
      if (result.reason === "budget") assert(scope.gaps.has("Daily web search budget exhausted"));
    } finally { await scope.close(); }
  }
  assert.equal(executions, WEB_SEARCHES);
});
