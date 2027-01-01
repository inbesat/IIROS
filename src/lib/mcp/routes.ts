import "server-only";
import { z } from "zod";
import type { DiscoveryRequest } from "../schemas/ports.ts";
import { Ecosystem, VersionSource } from "../schemas/scan.ts";
import { anyPackageName, packageName, segment, version } from "./io.ts";

const dependency = z.strictObject({
  ecosystem: Ecosystem, name: anyPackageName, version: version.nullable(),
  declaration: z.string().max(512).optional(), declaredRange: z.string().max(512).nullable(), sourceFile: z.string().max(512),
  isDirect: z.boolean(), versionSource: VersionSource,
  confidence: z.enum(["verified", "declared", "inferred", "unresolved"]).optional(),
  discoveryMethod: z.enum(["lockfile", "manifest", "python_static_import", "js_static_import", "config_reference", "shell_reference", "replay"]).optional(),
  sourcePath: z.string().max(512).optional(),
  sourceLine: z.int().min(1).optional(),
  evidence: z.string().max(300).optional(),
});
const request = z.discriminatedUnion("goal", [
  z.strictObject({ goal: z.literal("advisories"), dependency,
    filter: z.enum(["reviewed", "malware"]).optional(),
    pageToken: z.string().max(1024).regex(/^[\w+/=-]+$/).optional() }),
  z.strictObject({ goal: z.enum(["tags","releases","repository","issues","commits","project"]),
    owner: segment, repo: segment }),
  z.strictObject({ goal: z.enum(["web","discussion"]), dependency }),
]);

type Arguments = {
  path_params?: Record<string, string>;
  query?: Record<string, string | number>;
  body?: Record<string, unknown>;
};
export type Plan = {
  goal: string;
  provider: "osv" | "github" | "hackernews" | "exa";
  route: string | null;
  args: Arguments;
};

const descriptions = {
  tags: "list version tags of a repository",
  releases: "list software releases of a repository",
  repository: "get public repository metadata",
  issues: "list public issues of a repository",
  commits: "list recent commits of a repository",
};

export function plan(input: DiscoveryRequest): Plan {
  const r = request.parse(input);
  if (r.goal === "advisories") {
    const { ecosystem, name, version: exact, versionSource } = r.dependency;
    if (!exact || versionSource === "range" || (r.filter && r.pageToken)) throw Error();
    if (ecosystem === "npm" || ecosystem === "PyPI") packageName.parse(name);
    if (ecosystem === "PyPI") segment.parse(name);
    if (r.filter) {
      if (ecosystem !== "npm" && ecosystem !== "PyPI") throw Error();
      return {
        goal: "list global security advisories affecting a package version",
        provider: "github", route: "github:get:/advisories",
        args: { query: { type: r.filter, ecosystem: ecosystem === "PyPI" ? "pip" : "npm", affects: name + "@" + exact } },
      };
    }
    return {
      goal: "known vulnerabilities for a package version", provider: "osv", route: "osv:post:/v1/query",
      args: { body: { package: { ecosystem, name }, version: exact,
        ...(r.pageToken ? { page_token: r.pageToken } : {}) } },
    };
  }
  if (r.goal === "web") {
    const { ecosystem, name, version: exact } = r.dependency;
    return { goal: "search the web for package evidence", provider: "exa", route: "exa:post:/search",
      args: { body: { query: `${name} ${exact ?? ""} ${ecosystem === "npm" ? "npm" : "PyPI"} package compromised malware supply chain attack` } } };
  }
  if (r.goal === "project") return { goal: "search the web for a project description", provider: "exa", route: "exa:post:/search",
    args: { body: { query: `what is the open source project ${r.owner}/${r.repo}` } } };
  // Discovery only. Hacker News has no keyword search here.
  if ("dependency" in r) return { goal: "search stories by keyword", provider: "hackernews", route: null, args: {} };
  const list = r.goal !== "repository";
  return { goal: descriptions[r.goal], provider: "github",
    route: "github:get:/repos/{owner}/{repo}" + (list ? "/" + r.goal : ""),
    args: { path_params: { owner: r.owner, repo: r.repo }, ...(list ? { query: { per_page: 10 } } : {}) } };
}

export function searchTemplate({ goal, provider, route }: Plan) {
  // No repository names, manifest contents or dependency fields enter discovery.
  // Search ranks loosely and can omit our approved route, so look that one up by its ID.
  // approved() checks the answer either way.
  return `async () => {
    const {goal,provider,route} = ${JSON.stringify({ goal, provider, route })};
    const {candidates} = await produck.search(goal, {provider});
    const matches = candidates.filter(c => c.providerId === provider);
    const found = matches.find(c => c.routeId === route);
    if (!route || !matches.length) return {count:matches.length};
    let d;
    try { d = await produck.getRoute(route); } catch (error) { if (found) throw error; }
    if (!d) return {count:matches.length};
    return {count:matches.length, route:d.routeId, provider:d.providerId,
      method:d.method, path:d.path, auth:d.auth_status || found?.auth_status, authPolicy:d.auth_policy,
      params:(d.schema.parameters || []).map(p => ({name:p.name, location:p.in, required:!!p.required,
        values:p.schema?.enum})),
      body:Object.keys(d.card?.requestBody?.properties || {})};
  }`;
}

export const discovery = z.object({
  count: z.int().nonnegative(), route: z.string().optional(), provider: z.string().optional(),
  method: z.string().optional(), path: z.string().optional(), auth: z.string().optional(), authPolicy: z.string().optional(),
  params: z.array(z.object({ name: z.string(), location: z.string(), required: z.boolean(), values: z.array(z.string()).optional() })).optional(),
  body: z.array(z.string()).optional(),
});

export function approved(p: Plan, d: z.infer<typeof discovery>) {
  if (!p.route || !d.count || d.route !== p.route || d.provider !== p.provider ||
      !["public", "ready", ...(p.provider === "exa" ? ["instant"] : [])].includes(d.auth ?? "") || !d.params || !d.body ||
      [d.provider, d.method?.toLowerCase(), d.path].join(":") !== p.route) return false;
  const args = { path: p.args.path_params ?? {}, query: p.args.query ?? {} };
  for (const location of ["path", "query"] as const) {
    if (Object.keys(args[location]).some(k =>
      !d.params?.some(a => a.location === location && a.name === k))) return false;
  }
  for (const a of d.params) {
    if (a.location === "query" && a.values && Object.hasOwn(args.query, a.name) &&
        !a.values.includes(String(args.query[a.name]))) return false;
    if (a.required && !((a.location === "query" || a.location === "path") &&
        Object.hasOwn(args[a.location], a.name))) return false;
  }
  return Object.keys(p.args.body ?? {}).every(k => d.body?.includes(k));
}

export function executeTemplate(p: Plan, retry: boolean) {
  const args = { ...p.args };
  if (retry && args.query?.per_page === 10) args.query = { ...args.query, per_page: 1 };
  // The ID comes from the local allowlist, never from a tool response.
  const input = JSON.stringify({ route_id: p.route, ...args });
  // Search results carry whole pages. Only what the report can show leaves the sandbox.
  const body = p.provider === "exa"
    ? "{results:Array.isArray(x.body?.results) ? x.body.results.slice(0, 10).map(r => ({title:r?.title, url:r?.url, publishedDate:r?.publishedDate})) : null}" : "x.body";
  return `async () => {
    const x = await produck.call(${input});
    return {status:x.status, truncated:!!x.body_truncated, body:x.status === 200 ? ${body} : null};
  }`;
}

/** One call that repeats the approved read for each package inside Produck's sandbox and returns only the fields we use. */
export function groupTemplate(plans: Plan[]) {
  const inputs = JSON.stringify(plans.map(p => ({ route_id: p.route, ...p.args })));
  return `async () => {
    const inputs = ${inputs};
    return Promise.all(inputs.map(async input => {
      try {
        const x = await produck.call(input);
        if (x.status !== 200) return {status:x.status, truncated:!!x.body_truncated, rawBytes:0, body:null};
        const {vulns, ...rest} = x.body;
        return {status:200, truncated:!!x.body_truncated, rawBytes:JSON.stringify(x.body).length, body:{...rest,
          ...(vulns && {vulns:vulns.map(v => ({id:v.id, aliases:v.aliases, withdrawn:v.withdrawn, summary:v.summary,
            details:v.summary ? undefined : v.details?.slice(0, 600),
            database_specific:{severity:v.database_specific?.severity}, references:v.references,
            affected:v.affected?.map(a => ({package:a.package, ranges:a.ranges}))}))})}};
      } catch { return {status:0, truncated:false, rawBytes:0, body:null}; }
    }));
  }`;
}

export const execution = z.object({ status: z.int(), truncated: z.boolean(), body: z.unknown() });
export const groupExecution = z.array(execution.extend({ rawBytes: z.int().nonnegative() }));
export function validBody(p: Plan, body: unknown) {
  if (p.provider === "osv") {
    return z.object({ vulns: z.array(z.object({ id: z.string() }).passthrough()).optional(),
      next_page_token: z.string().optional() }).strict().safeParse(body).success;
  }
  if (p.provider === "exa") return z.object({ results: z.array(z.unknown()) }).safeParse(body).success;
  return p.route === "github:get:/repos/{owner}/{repo}"
    ? z.object({ full_name: z.string() }).safeParse(body).success
    : z.array(z.record(z.string(), z.unknown())).safeParse(body).success;
}
