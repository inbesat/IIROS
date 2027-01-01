import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { containsSecret, Oversized, packageName, readDirect, readText, version } from "../../lib/mcp/io.ts";
import { newestRelease } from "../../lib/registry/index.ts";
import { markerOf } from "../../lib/parsers/marker.ts";
import { NPM_EXACT, pythonName } from "../../lib/parsers/collector.ts";
import { countsOf, outcomeHeadline, outcomeNotes, outcomeOf, supplementaryGaps } from "../../lib/report/outcome.ts";
import { Coverage, DependencyRiskReport, Ecosystem, ManifestFilename, ProduckTraceExport, RepoMetadata,
  ScanTranscript, VersionSource, type PackageFinding, type ScanRequest } from "../../lib/schemas/scan.ts";

type Settings = { scan: (request: Request) => Promise<Response>; get?: typeof fetch };
/** Its message is fixed text written here, so it is safe to return. */
class Refused extends Error {}
class UnavailableRelease extends Refused {}

type Selection = "manifest" | "exact" | "registry_latest";
const LISTED = 50;
const NOTE = "No alert is not proof that a package can be trusted. A person should review changes before installation. " +
  "Registry selection does not predict what your environment will install.";
const decisions = { RED_KNOWN_ADVISORY: "stop_and_review", ORANGE_SUSPICIOUS_RELEASE: "stop_and_review",
  GREY_INCOMPLETE: "incomplete", GREEN_NO_SIGNALS: "no_alert" } as const;
const Decision = z.enum(["stop_and_review", "incomplete", "no_alert"]);
const WebLead = z.object({
  publisher: z.string(), url: z.string(), publishedDate: z.string().nullable(),
  scope: z.enum(["version_mentioned", "other_version", "package"]), tone: z.enum(["reassuring", "unclear"]),
  verification: z.literal("unverified"),
});
const Checked = z.object({
  versionSource: VersionSource.or(z.literal("registry_latest")), sourceFiles: z.array(ManifestFilename),
  conditional: z.boolean(), entry: z.int(), coverage: Coverage, advisoryCoverage: Coverage, comparisonCoverage: Coverage,
  distributions: RepoMetadata.shape.distributions, installationVerified: z.literal(false),
  suggestedVersion: z.string().nullable(), suggestedVersionVerified: z.literal(false),
  humanReview: z.enum(["stop_before_install", "resolve_missing_evidence", "review_before_install"]),
  evidence: z.object({
    webStatus: z.enum(["leads", "no_results", "unavailable", "skipped"]),
    webReports: z.array(WebLead), unverifiedIssueUrls: z.array(z.string()),
  }),
  package: z.string(), ecosystem: Ecosystem, version: z.string().nullable(), decision: Decision, triageScore: z.int(),
  advisories: z.array(z.object({ id: z.string().regex(/^[\w.:-]{1,100}$/), severity: z.string(), fixedVersion: z.string().nullable(), url: z.string() })),
  signals: z.array(z.object({ id: z.string(), weight: z.int() })), evidenceUrls: z.array(z.string()), notChecked: z.array(z.string()),
  // Newer fields are optional, so replies saved earlier still parse.
  supplementaryGaps: z.array(z.string()).optional(),
});
const Output = { packages: z.array(Checked), counts: z.object({ stop_and_review: z.int(), incomplete: z.int(), no_alert: z.int() }),
  unlisted: z.int(), truncation: z.string().nullable(), incompleteReasons: z.array(z.string()), note: z.string(),
  coverage: DependencyRiskReport.shape.target.shape.coverage,
  outcome: z.object({ state: z.string(), coverage: z.enum(["complete", "partial", "none"]),
    advisoryChecks: z.enum(["complete", "partial", "none", "disabled"]),
    supplementaryEvidence: z.enum(["no_gaps", "gaps"]).optional(), headline: z.string(), notes: z.array(z.string()) }).optional(),
  totals: z.object({ entries: z.int(), uniquePackages: z.int(), resolvedReleases: z.int(), unresolvedEntries: z.int(), unsupportedEntries: z.int(),
    checkedReleases: z.int(), comparedReleases: z.int(), affectedReleases: z.int(), affectedPackages: z.int(), incompletePackages: z.int(),
    undecidedPackages: z.int().optional(), coreGapPackages: z.int().optional(), affectedCoreGapPackages: z.int().optional(),
    coreCheckedPackages: z.int().optional(), supplementaryGapPackages: z.int().optional(), disabledCheckPackages: z.int().optional(),
    advisoryMatches: z.int().optional(), changedEntries: z.int().optional(), quietEntries: z.int().optional() }).optional(),
  error: z.literal("registry_release_unavailable").optional(),
  telemetry: ProduckTraceExport.shape.summaryMetrics.pick({
    servicesDiscovered: true, searchCalls: true, executeCalls: true, activity: true,
  }).extend({ scanId: z.uuid(), registrySelectionRead: z.boolean() }).optional(),
};

export const AgentResponse = z.object(Output);

/** An agent may act on what it reads, so registry, advisory and web prose stays out. It gets IDs, numbers and links. */
function forAgent(p: PackageFinding, index: number, source: Selection): z.infer<typeof Checked> {
  const decision = decisions[p.verdict];
  const investigation = p.investigation;
  // Markers are opaque caller input. Identify conditional entries without copying arbitrary marker text.
  const conditional = !!markerOf(p);
  const advisoryCoverage = p.advisoryCoverage ?? "failed";
  const comparisonCoverage = p.comparisonCoverage ?? "failed";
  const gaps = p.couldNotCheck.flatMap(gap => /^([A-Z]+(?:_[A-Z]+)+):/.exec(gap)?.[1] ?? []);
  if (!p.currentVersion) gaps.push("EXACT_VERSION");
  if (conditional) gaps.push("ENVIRONMENT_MARKER");
  if (advisoryCoverage !== "full") gaps.push("ADVISORIES");
  if (comparisonCoverage !== "full") gaps.push("RELEASE_COMPARISON");
  if (p.repoMetadata.repositoryGap) gaps.push("REPOSITORY_IDENTITY_OR_STATUS");
  return {
    package: p.name, ecosystem: p.ecosystem, version: p.currentVersion, decision, triageScore: p.takeoverRiskScore,
    entry: index + 1, conditional, versionSource: source === "manifest" ? p.versionSource : source,
    sourceFiles: source === "manifest" ? p.sourceFiles ?? [] : [],
    coverage: p.checkCoverage, advisoryCoverage, comparisonCoverage,
    distributions: p.repoMetadata.distributions, installationVerified: false,
    suggestedVersion: p.remediation.recommendedVersion, suggestedVersionVerified: false,
    humanReview: decision === "stop_and_review" ? "stop_before_install" :
      decision === "incomplete" || conditional || p.checkCoverage !== "full" ? "resolve_missing_evidence" : "review_before_install",
    advisories: p.vulnerabilities.map(({ id, severity, fixedVersion, referenceUrl }) => ({ id, severity, fixedVersion, url: referenceUrl })),
    signals: p.behavioralSignals.map(({ signalId, weight }) => ({ id: signalId, weight })),
    evidenceUrls: investigation?.evidenceFor.map(e => e.url) ?? [],
    evidence: {
      webStatus: investigation?.webStatus ?? "skipped",
      webReports: investigation?.webReports?.map(({ publisher, url, publishedDate, scope, tone, verification }) =>
        ({ publisher, url, publishedDate, scope, tone, verification })) ?? [],
      unverifiedIssueUrls: investigation?.issueLeads?.map(e => e.url) ?? [],
    },
    notChecked: [...new Set(gaps)], supplementaryGaps: supplementaryGaps(p).map(gap => gap.code),
  };
}

function answer(report: DependencyRiskReport, source: Selection) {
  const packages = report.packages.map((p, index) => forAgent(p, index, source));
  const count = (decision: z.infer<typeof Decision>) => packages.filter(p => p.decision === decision).length;
  const counts = { stop_and_review: count("stop_and_review"), incomplete: count("incomplete"), no_alert: count("no_alert") };
  const wanted = source === "manifest" ? packages.filter(p => p.decision !== "no_alert" || p.conditional || p.coverage !== "full" || p.signals.length)
    .sort((a, b) => Decision.options.indexOf(a.decision) - Decision.options.indexOf(b.decision)) : packages;
  const unlisted = Math.max(0, wanted.length - LISTED);
  const { discovered, totalSearchCalls, totalExecuteCalls, activity } = report.produckTelemetry;
  const telemetry = { scanId: report.scanId, registrySelectionRead: source === "registry_latest", servicesDiscovered: discovered ?? [],
    searchCalls: totalSearchCalls, executeCalls: totalExecuteCalls, activity };
  const { state, coverage, advisoryChecks } = outcomeOf(report);
  const totals = countsOf(report);
  const outcome = { state, coverage, advisoryChecks, supplementaryEvidence: totals.supplementaryGapPackages ? "gaps" as const : "no_gaps" as const,
    headline: outcomeHeadline(report), notes: outcomeNotes(report) };
  const data = { outcome, totals, packages: wanted.slice(0, LISTED), counts, unlisted, coverage: report.target.coverage, telemetry,
    truncation: unlisted ? "Only the first " + LISTED + " review entries are listed. Open this file in the dashboard to inspect all retained entries." : null,
    incompleteReasons: report.incompleteReasons, note: NOTE };
  const text = JSON.stringify(data);
  if (containsSecret(text)) throw Error();
  return { structuredContent: data, content: [{ type: "text" as const, text }] };
}

async function scanned(input: ScanRequest, { scan }: Settings, signal: AbortSignal) {
  const response = await scan(new Request("http://localhost/api/scan", { method: "POST", signal,
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }));
  if (response.status === 429) throw new Refused("IIROS is busy. Try again in a minute.");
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
    throw new UnavailableRelease("Registry identity or latest version unavailable. Check the name or pass an exact version.");
  } catch (error) {
    if (error instanceof UnavailableRelease) throw error;
    if (error instanceof Oversized) throw new UnavailableRelease("The registry record is too large to find the latest version. Pass an exact version.");
  }
  throw new Refused("The registry could not be read. Check the name or pass an exact version.");
}

async function guarded<T>(run: () => Promise<T>) {
  try { return await run(); } catch (error) {
    if (error instanceof UnavailableRelease) {
      return { isError: true, structuredContent: { error: "registry_release_unavailable", packages: [],
        counts: { stop_and_review: 0, incomplete: 0, no_alert: 0 }, unlisted: 0, truncation: null,
        incompleteReasons: [error.message], note: NOTE }, content: [{ type: "text" as const, text: error.message }] };
    }
    return { isError: true, content: [{ type: "text" as const, text: error instanceof Refused ? error.message : "The check could not be completed." }] };
  }
}

function server(settings: Settings, signal: AbortSignal) {
  const mcp = new McpServer({ name: "phantomsbom", version: "1.0.0" }, { instructions:
    "Call check_package before you add or upgrade an npm or PyPI dependency. On stop_and_review, do not install it. Show the person the advisories, signals and links, and let them decide. " +
    "On incomplete, or when outcome.coverage is not complete, say what was not checked. A no_alert entry can still list signals below the threshold. " + NOTE });
  const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
  mcp.registerTool("check_package", { title: "Check a package before installing it", annotations, outputSchema: Output,
    description: "Checks one npm or PyPI release for known advisories and for signs that its publishing changed. When omitted, checks npm latest or the highest supported stable, non-yanked PyPI release. " + NOTE,
    inputSchema: { ecosystem: Ecosystem, name: packageName, version: version.optional().describe("An exact version, not a range") },
  }, ({ ecosystem, name, version: exact }) => guarded(async () => {
    if ((ecosystem === "npm" && (name.startsWith("_") || (exact && !NPM_EXACT.test(exact)))) ||
        (ecosystem === "PyPI" && !/^[A-Za-z0-9](?:[\w.-]*[A-Za-z0-9])?$/.test(name)))
      throw new Refused("Invalid package name or exact version.");
    const wanted = exact ?? await latest(ecosystem, name, settings.get ?? fetch, signal);
    const report = await scanned({ inputType: "manifest_text", ...(ecosystem === "npm"
      ? { manifestFilename: "package.json", manifestContent: JSON.stringify({ dependencies: { [name]: wanted } }) }
      : { manifestFilename: "requirements.txt", manifestContent: name + "==" + wanted }) }, settings, signal);
    const [entry] = report.packages;
    if (report.packages.length !== 1 || entry.name !== (ecosystem === "PyPI" ? pythonName(name) : name) ||
        entry.ecosystem !== ecosystem || entry.currentVersion !== wanted)
      throw new Refused("The requested release could not be checked.");
    return answer(report, exact ? "exact" : "registry_latest");
  }));
  mcp.registerTool("check_manifest", { title: "Check a dependency file", annotations, outputSchema: Output,
    description: "Checks the text of a dependency file: " + ManifestFilename.options.join(", ") + ". Lists up to 50 entries that need review, changed below the threshold, are incomplete or are conditional. Counts all retained entries. " + NOTE,
    inputSchema: { filename: ManifestFilename, content: z.string().min(1).max(1000000) },
  }, ({ filename, content }) => guarded(async () =>
    answer(await scanned({ inputType: "manifest_text", manifestFilename: filename, manifestContent: content }, settings, signal), "manifest")));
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
