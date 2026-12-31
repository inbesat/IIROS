// Read-only capability check. Run with Node 24. No project install or scanned code.
import { performance } from "node:perf_hooks";

const endpoint = "https://agentic.tryproduck.com/mcp";
const key = process.env.PRODUCK_API_KEY?.trim();
const headers = new Headers({
  Accept: "application/json, text/event-stream",
  "Content-Type": "application/json",
});
let sequence = 0;

async function check(label: string, run: () => Promise<string>) {
  const start = performance.now();
  let outcome: string;
  try {
    outcome = await run();
  } catch (error) {
    // Never print response bodies, exception messages or request headers.
    outcome = error instanceof Response ? "HTTP " + error.status :
      error instanceof Error && error.name === "TimeoutError" ? "timeout" :
      "failed (network, protocol or unexpected schema)";
    process.exitCode = 1;
  }
  console.log(label, Math.round(performance.now() - start) + "ms", outcome);
}

async function rpc(method: string, params: object) {
  const id = method === "notifications/initialized" ? undefined : ++sequence;
  const res = await fetch(endpoint, {
    method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  if (!res.ok) throw res;
  if (!id) { await res.body?.cancel(); return; }
  const session = res.headers.get("mcp-session-id");
  if (session && method === "initialize") headers.set("Mcp-Session-Id", session);
  const result = (msg: { id: number; error?: unknown; result?: Record<string, unknown> }) => {
    if (msg.id !== id || msg.error || !msg.result || msg.result.isError) throw Error();
    return msg.result;
  };
  if (!res.headers.get("content-type")?.includes("text/event-stream")) {
    return result(await res.json());
  }
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw Error();
      pending += value;
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop()!;
      for (const frame of frames) {
        const data = frame.split(/\r?\n/).filter(s => s.startsWith("data:"))
          .map(s => s.slice(5)).join("\n");
        if (!data) continue;
        const msg = JSON.parse(data);
        if (msg.id === id) return result(msg);
      }
    }
  } finally { await reader.cancel(); }
}

async function tool(name: "search" | "execute", code: string) {
  const r = await rpc("tools/call", { name, arguments: { code } });
  if (!r) throw Error();
  const value = r.structuredContent ?? JSON.parse((r.content as { text: string }[])[0].text);
  return value.result ?? value;
}

// Only literal metadata reads below may reach execute. Search-only routes
// have no inputs, even if the account later connects a provider.
type Target = { provider: string; query: string; route: string; inputs?: object[] };
const repo = { path_params: { owner: "lodash", repo: "lodash" }, query: { per_page: 1 } };
const targets: Target[] = [
  { provider: "osv", query: "known vulnerabilities for a package version",
    route: "osv:post:/v1/query", inputs: [
      { body: { package: { ecosystem: "npm", name: "lodash" }, version: "4.17.20" } },
    ] },
  { provider: "github", query: "repos/list-tags", route: "github:get:/repos/{owner}/{repo}/tags", inputs: [repo] },
  { provider: "github", query: "repos/list-releases", route: "github:get:/repos/{owner}/{repo}/releases", inputs: [repo] },
  { provider: "github", query: "security-advisories/list-global-advisories", route: "github:get:/advisories",
    inputs: ["reviewed", "malware"].map(type => ({
      query: { type, ecosystem: "npm", affects: "lodash@4.17.20", per_page: 1 },
    })) },
  { provider: "github", query: "repos/get", route: "github:get:/repos/{owner}/{repo}",
    inputs: [{ path_params: repo.path_params }] },
  { provider: "github", query: "issues/list-for-repo", route: "github:get:/repos/{owner}/{repo}/issues", inputs: [repo] },
];

async function probe() {
  headers.set("Authorization", "Bearer " + key);
  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18", capabilities: {},
    clientInfo: { name: "phantomsbom-probe", version: "1.2" },
  });
  if (typeof init?.protocolVersion !== "string") throw Error();
  headers.set("MCP-Protocol-Version", init.protocolVersion);
  await rpc("notifications/initialized", {});
  const tools = (await rpc("tools/list", {}))?.tools;
  if (!Array.isArray(tools)) throw Error();
  if (!["search", "execute"].every(name =>
    tools.some(t => t.name === name && t.inputSchema?.properties?.code))) throw Error();
  return "search and execute advertised";
}

async function discover({ provider, query, route }: Target) {
  return tool("search", `async () => {
    const {provider, query, route} = ${JSON.stringify({provider, query, route})};
    const {candidates} = await produck.search(query, {provider});
    const match = candidates.find(c => c.providerId === provider && c.routeId === route);
    if (!candidates.some(c => c.providerId === provider)) return {found:false};
    const d = await produck.getRoute(route);
    if (d.providerId !== provider || d.routeId !== route ||
        provider + ":" + d.method.toLowerCase() + ":" + d.path !== route) return {found:false};
    const params = (d.schema.parameters || []).map(p => p.name);
    const body = Object.keys(d.card?.requestBody?.properties || {});
    return {found:true, auth:d.auth_status || match?.auth_status, params, body,
      keyword: candidates.some(c => /search|keyword/i.test(c.path)),
      count:candidates.length};
  }`);
}

async function execute(route: string, input: object) {
  // Filter in the sandbox. No provider text, links, headers or errors in logs.
  const r = await tool("execute", `async () => {
    const x = await produck.call(${JSON.stringify({route_id: route, ...input})});
    const b = x.body;
    const rows = Array.isArray(b) ? b : b?.vulns ?? (b?.full_name?.toLowerCase() === "lodash/lodash" ? [b] : undefined);
    const item = rows ? rows[0] : b;
    return {status:x.status, truncated:x.body_truncated, count:rows?.length,
      fields:["id","summary","aliases","severity","affected","references","name","tag_name","ghsa_id","type","time","title","url"]
        .filter(k => item && typeof item === "object" && k in item),
      hnMatch:b?.id === 8863, next:!!b?.next_page_token,
      fixed:!!Array.isArray(item?.affected) && item.affected.some(a => a.ranges?.some(r => r.events?.some(e => e.fixed)))};
  }`);
  if (!Number.isInteger(r?.status)) return "Missing HTTP status";
  if (r.status !== 200 || r.truncated) {
    process.exitCode = 1;
    return "HTTP " + r.status + (r.truncated ? " truncated" : "");
  }
  if (!Number.isInteger(r.count)) return "HTTP 200 unexpected body shape";
  return "HTTP 200 rows=" + r.count +
    " first fields=" + r.fields.filter((f: string) => /^[a-z_]{1,12}$/.test(f)).join(",") +
    (route.startsWith("osv:") ? " first fixed event=" + !!r.fixed + " next page=" + !!r.next : "");
}

console.log("PRODUCK_API_KEY available", Boolean(key));
for (const [url, version] of [
  ["https://registry.npmjs.org/lodash/4.17.20", "4.17.20"],
  ["https://pypi.org/pypi/requests/2.32.3/json", "2.32.3"],
]) {
  await check("Direct GET " + url, async () => {
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw res;
    const data = await res.json();
    if ((data.info ?? data).version !== version) throw Error();
    return "HTTP " + res.status + " version matched";
  });
}

if (!key) {
  console.log("MCP skipped: credentials absent");
} else {
  let ready = false;
  await check("MCP initialization and tools/list", async () => {
    const status = await probe();
    ready = true;
    return status;
  });
  if (ready) {
    await check("search registry catalog", async () => {
      const ids = await tool("search", 'async () => services.filter(s => /npm|pypi/i.test(s.id)).map(s => s.id)');
      if (!Array.isArray(ids)) throw Error();
      return "npm/PyPI ID matches=" + ids.length;
    });
    for (const target of targets) {
      let allowed = false;
      await check("search " + target.route, async () => {
        const d = await discover(target);
        if (!d.found) return "no exact match";
        if (!["public","ready","instant","connect_required"].includes(d.auth)) throw Error();
        const required = target.inputs?.flatMap(input =>
          Object.values(input).flatMap(v => Object.keys(v))) ?? [];
        const schemaOK = required.every(k => d.params.includes(k) || d.body.includes(k));
        allowed = schemaOK && ["public","ready"].includes(d.auth);
        return d.auth + (schemaOK ? "" : " missing input schema") +
          (target.provider === "hackernews" ? " candidates=" + Number(d.count) +
            " keyword path=" + !!d.keyword : "");
      });
      if (!allowed) continue;
      for (const input of target.inputs ?? []) {
        const label = (input as {query?: {type?: string}}).query?.type ?? "";
        await check("execute " + target.route + " " + label, () => execute(target.route, input));
      }
    }
  }
}
