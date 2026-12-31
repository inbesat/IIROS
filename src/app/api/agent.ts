import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { containsSecret, Oversized, packageName, readDirect, readText, version } from "../../lib/mcp/io.ts";
import { newestRelease } from "../../lib/registry/index.ts";
import { Ecosystem, ManifestFilename, ScanTranscript, type DependencyRiskReport, type PackageFinding, type ScanRequest } from "../../lib/schemas/scan.ts";

type Settings = { scan: (request: Request) => Promise<Response>; get?: typeof fetch };
/** Its message is fixed text written here, so it is safe to return. */
class Refused extends Error {}

const LISTED = 50;
const NOTE = "No alert is not proof that a package can be trusted.";
const decisions = { RED_KNOWN_ADVISORY: "stop_and_review", ORANGE_SUSPICIOUS_RELEASE: "stop_and_review",
  GREY_INCOMPLETE: "incomplete", GREEN_NO_SIGNALS: "no_alert" } as const;
const Decision = z.enum(["stop_and_review", "incomplete", "no_alert"]);
const Checked = z.object({
  package: z.string(), ecosystem: Ecosystem, version: z.string().nullable(), decision: Decision, triageScore: z.int(),
  advisories: z.array(z.object({ id: z.string(), severity: z.string(), fixedVersion: z.string().nullable(), url: z.string() })),
  signals: z.array(z.object({ id: z.string(), weight: z.int() })), evidenceUrls: z.array(z.string()), notChecked: z.array(z.string()),
});
const Output = { packages: z.array(Checked), counts: z.object({ stop_and_review: z.int(), incomplete: z.int(), no_alert: z.int() }),
  unlisted: z.int(), incompleteReasons: z.array(z.string()), note: z.string() };

/** An agent may act on what it reads, so registry, advisory and web prose stays out. It gets IDs, numbers and links. */
function forAgent(p: PackageFinding): z.infer<typeof Checked> {
  return { package: p.name, ecosystem: p.ecosystem, version: p.currentVersion, decision: decisions[p.verdict], triageScore: p.takeoverRiskScore,
    advisories: p.vulnerabilities.map(({ id, severity, fixedVersion, referenceUrl }) => ({ id, severity, fixedVersion, url: referenceUrl })),
    signals: p.behavioralSignals.map(({ signalId, weight }) => ({ id: signalId, weight })),
    evidenceUrls: p.investigation?.evidenceFor.map(e => e.url) ?? [],
    notChecked: [...new Set(p.couldNotCheck.flatMap(gap => /^([A-Z]+(?:_[A-Z]+)+):/.exec(gap)?.[1] ??
      (/advisor/i.test(gap) ? "ADVISORIES" : [])))] };
}

function answer(report: DependencyRiskReport, all: boolean) {
  const packages = report.packages.map(forAgent);
  const count = (decision: z.infer<typeof Decision>) => packages.filter(p => p.decision === decision).length;
  const counts = { stop_and_review: count("stop_and_review"), incomplete: count("incomplete"), no_alert: count("no_alert") };
  const wanted = all ? packages : packages.filter(p => p.decision !== "no_alert")
    .sort((a, b) => Decision.options.indexOf(a.decision) - Decision.options.indexOf(b.decision));
  const data = { packages: wanted.slice(0, LISTED), counts, unlisted: Math.max(0, wanted.length - LISTED),
    incompleteReasons: report.incompleteReasons, note: NOTE };
  const text = JSON.stringify(data);
  if (containsSecret(text)) throw Error();
  return { structuredContent: data, content: [{ type: "text" as const, text }] };
}

async function scanned(input: ScanRequest, { scan }: Settings, signal: AbortSignal) {
  const response = await scan(new Request("http://localhost/api/scan", { method: "POST", signal,
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }));
  if (response.status === 429) throw new Refused("PhantomSBOM is busy. Try again in a minute.");
  if (!response.ok) throw new Refused("The input was refused.");
  const events = ScanTranscript.safeParse((await response.text()).split("\n\n").filter(Boolean).map(frame => JSON.parse(frame.slice(6)))).data;
  const report = events?.find(e => e.type === "final_report");
  if (report?.type !== "final_report") throw new Refused("The scan did not finish, so nothing is known about this input.");
  return report.payload;
}

async function latest(ecosystem: z.infer<typeof Ecosystem>, name: string, get: typeof fetch, signal: AbortSignal) {
  try {
    const found = newestRelease(ecosystem, name, await readDirect(
      ecosystem === "npm" ? { source: "npm registry", name, version: "latest" } : { source: "PyPI", name },
      AbortSignal.any([signal, AbortSignal.timeout(8000)]), get));
    if (found) return found;
  } catch (error) {
    if (error instanceof Oversized) throw new Refused("The registry record is too large to find the latest version. Pass an exact version.");
  }
  throw new Refused("The latest version could not be read. Check the name, or pass an exact version.");
}

async function guarded<T>(run: () => Promise<T>) {
  try { return await run(); } catch (error) {
    return { isError: true, content: [{ type: "text" as const, text: error instanceof Refused ? error.message : "The check could not be completed." }] };
  }
}

function server(settings: Settings, signal: AbortSignal) {
  const mcp = new McpServer({ name: "phantomsbom", version: "1.0.0" }, { instructions:
    "Call check_package before you add or upgrade an npm or PyPI dependency. On stop_and_review, do not install it. Show the person the advisories, signals and links, and let them decide. " +
    "On incomplete, say what was not checked. " + NOTE });
  const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
  mcp.registerTool("check_package", { title: "Check a package before installing it", annotations, outputSchema: Output,
    description: "Checks one npm or PyPI release for known advisories and for signs that its publishing changed. Uses the latest version when none is given. " + NOTE,
    inputSchema: { ecosystem: Ecosystem, name: packageName, version: version.optional().describe("An exact version, not a range") },
  }, ({ ecosystem, name, version: exact }) => guarded(async () => {
    const wanted = exact ?? await latest(ecosystem, name, settings.get ?? fetch, signal);
    return answer(await scanned({ inputType: "manifest_text", ...(ecosystem === "npm"
      ? { manifestFilename: "package.json", manifestContent: JSON.stringify({ dependencies: { [name]: wanted } }) }
      : { manifestFilename: "requirements.txt", manifestContent: name + "==" + wanted }) }, settings, signal), true);
  }));
  mcp.registerTool("check_manifest", { title: "Check a dependency file", annotations, outputSchema: Output,
    description: "Checks the text of a dependency file: " + ManifestFilename.options.join(", ") + ". Lists packages that need review or are incomplete, and counts the rest. " + NOTE,
    inputSchema: { filename: ManifestFilename, content: z.string().min(1).max(1000000) },
  }, ({ filename, content }) => guarded(async () =>
    answer(await scanned({ inputType: "manifest_text", manifestFilename: filename, manifestContent: content }, settings, signal), false)));
  return mcp;
}

const refuse = (status: number, message: string, headers = {}) =>
  Response.json({ message }, { status, headers: { "Cache-Control": "no-store", ...headers } });

/** An MCP endpoint without sessions. Each request gets its own server, so nothing is kept between calls. */
export function createAgentHandler(settings: Settings) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") return refuse(405, "Use POST.", { Allow: "POST" });
    const origin = request.headers.get("origin");
    const host = request.headers.get("host") ?? new URL(request.url).host;
    if (origin && (!URL.canParse(origin) || new URL(origin).host !== host)) return refuse(403, "Cross-site request refused.");
    let body: unknown;
    try { body = JSON.parse(await readText(request, 1100000, AbortSignal.any([request.signal, AbortSignal.timeout(5000)]))); }
    catch (error) { return error instanceof Oversized ? refuse(413, "Request too large.") : refuse(400, "Invalid request."); }
    // One message for each request. A batch could start many scans at once.
    if (Array.isArray(body)) return refuse(400, "Batches are not supported.");
    const mcp = server(settings, request.signal);
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    try {
      await mcp.connect(transport);
      const response = await transport.handleRequest(request, { parsedBody: body });
      response.headers.set("Cache-Control", "no-store");
      return response;
    } finally { await mcp.close(); }
  };
}
