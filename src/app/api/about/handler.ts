import "server-only";
import { describe } from "../../../lib/agent/about.ts";
import { createContext, type Dependencies } from "../../../lib/mcp/context.ts";
import { containsSecret, readText } from "../../../lib/mcp/io.ts";
import { AboutRequest, AboutResponse } from "../../../lib/schemas/scan.ts";

const reply = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

export function createAboutHandler(settings: Dependencies = {}) {
  let windowEnd = 0;
  let requests = 0;
  let active = 0;
  // A repeated scan of one project should not pay for the same search again.
  const recent = new Map<string, { until: number; about: AboutResponse }>();
  return async (request: Request): Promise<Response> => {
    if (Date.now() >= windowEnd) { windowEnd = Date.now() + 60000; requests = 0; }
    if (++requests > 12 || active >= 3) return reply({ message: "Project summary limit reached." }, 429);
    active++;
    try {
      let githubUrl: string;
      try {
        const origin = request.headers.get("origin");
        const host = request.headers.get("host") ?? new URL(request.url).host;
        if ((origin && new URL(origin).host !== host) ||
            request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw Error();
        ({ githubUrl } = AboutRequest.parse(JSON.parse(await readText(request, 4096, AbortSignal.any([request.signal, AbortSignal.timeout(5000)])))));
      } catch { return reply({ message: "Invalid project request." }, 400); }
      const key = githubUrl.toLowerCase();
      const known = recent.get(key);
      if (known && known.until > Date.now()) return reply({ ...known.about, cached: true, events: [] });
      // Up to three README names, GitHub discovery/execution with retries, web search with retries, and one model call.
      const scope = createContext(AbortSignal.any([request.signal, AbortSignal.timeout(25000)]), () => {}, false,
        { softMs: 18000, budget: { remaining: 12 }, ...settings });
      try {
        const about = await describe(githubUrl, scope);
        const data = AboutResponse.parse({ ...about, events: scope.trace(crypto.randomUUID()).events });
        if (containsSecret(JSON.stringify(data))) throw Error();
        if (data.writtenBy === "model") {
          if (recent.size >= 50) recent.delete(recent.keys().next().value!);
          recent.set(key, { until: Date.now() + 3600000, about: data });
        }
        return reply(data);
      } catch { return reply({ message: "Project summary unavailable." }, 503); }
      finally { await scope.close(); }
    } finally { active--; }
  };
}
