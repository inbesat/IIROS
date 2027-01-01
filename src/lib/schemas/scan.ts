import { z } from "zod";

const text = z.string().trim().min(1);
const strings = z.array(text);
const count = z.int().nonnegative();
const instant = z.iso.datetime();
// abort: later checks call new URL, which throws on text that already failed.
const link = z.url({ protocol: /^https?$/, abort: true }).refine(value => {
  const u = new URL(value);
  return !u.username && !u.password;
});
const github = link.refine(value => {
  const u = new URL(value);
  return u.origin === "https://github.com" && !u.search && !u.hash &&
    /^\/[\w-]+\/[\w.-]+\/?$/.test(u.pathname);
});
const options = z.strictObject({
  maxForensicPackages: z.int().min(1).max(150).default(150),
  maxInvestigations: count.max(5).default(5),
}).optional();

export const PresetId = z.enum(["preset-axios-replay", "preset-vulnerable-stack", "preset-live-repo"]);
export type PresetId = z.infer<typeof PresetId>;
export const ManifestFilename = z.enum(["package.json", "package-lock.json", "requirements.txt",
  "yarn.lock", "pnpm-lock.yaml", "poetry.lock", "uv.lock", "Pipfile.lock"]);
export const ScanRequest = z.discriminatedUnion("inputType", [
  z.strictObject({ inputType: z.literal("github_url"), githubUrl: github, options }),
  z.strictObject({
    inputType: z.literal("manifest_text"), manifestFilename: ManifestFilename,
    manifestContent: z.string().refine(s => s.trim().length > 0), options,
  }),
  z.strictObject({ inputType: z.literal("preset"), presetId: PresetId, options }),
]);
export type ScanRequest = z.infer<typeof ScanRequest>;

export const Ecosystem = z.enum(["npm", "PyPI", "crates.io", "Go", "Maven", "NuGet", "Packagist", "RubyGems"]);
export const VersionSource = z.enum(["lock", "exact", "range", "replay", "inferred", "unresolved"]);
export const Confidence = z.enum(["verified", "declared", "inferred", "unresolved"]);
export type Confidence = z.infer<typeof Confidence>;
export const DiscoveryMethod = z.enum([
  "lockfile", "manifest", "python_static_import", "js_static_import", "config_reference", "shell_reference", "replay",
]);
export type DiscoveryMethod = z.infer<typeof DiscoveryMethod>;
export const DiscoverySummary = z.strictObject({
  mode: z.enum(["manifest", "static_inference", "hybrid", "replay"]),
  defaultBranch: text.nullable().optional(),
  truncated: z.boolean().optional(),
  rateLimited: z.boolean().optional(),
  rateLimitResetAt: text.nullable().optional(),
  detectedLanguages: strings,
  manifestPaths: strings,
  unsupportedManifests: strings.optional(),
  counts: z.strictObject({
    verified: count,
    declared: count,
    inferred: count,
    unresolved: count,
  }),
});
export type DiscoverySummary = z.infer<typeof DiscoverySummary>;
export const Verdict = z.enum([
  "RED_KNOWN_ADVISORY", "ORANGE_SUSPICIOUS_RELEASE", "GREEN_NO_SIGNALS", "GREY_INCOMPLETE",
]);
export const Advisory = z.strictObject({
  id: text, aliases: strings, severity: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN"]),
  summary: text, fixedVersion: text.nullable(), referenceUrl: link,
});
export type Advisory = z.infer<typeof Advisory>;

export const Signal = z.strictObject({
  signalId: z.enum(["LOST_TRUSTED_PUBLISHING", "NEW_YOUNG_DEPENDENCY", "PUBLISHER_CHANGED",
    "NEW_INSTALL_SCRIPT", "NO_MATCHING_SOURCE", "DORMANT_AWAKENING", "PATCH_BURST"]),
  weight: count, evidence: text, sourceUrl: link.nullable(), before: z.string(), after: z.string(),
});
export type Signal = z.infer<typeof Signal>;
export const RepoMetadata = z.strictObject({
  repoUrl: link.nullable(), lastReleaseDate: instant.nullable(), dormancyGapDays: z.number().nonnegative().nullable(),
  distributions: z.enum(["wheel_only", "source_only", "mixed", "unknown"]).optional(),
  repositoryGap: text.optional(), latestAuthor: text.nullable(), isArchived: z.boolean().nullable(), maintainerCount: count.nullable(),
});
export type RepoMetadata = z.infer<typeof RepoMetadata>;
export const Remediation = z.strictObject({
  action: z.enum(["UPGRADE", "REVIEW_PREVIOUS", "AUDIT_BEFORE_MERGE", "NO_ACTION"]),
  recommendedVersion: text.nullable(), rationale: text, patchDiff: z.string(),
});
export type Remediation = z.infer<typeof Remediation>;

const evidence = z.array(z.strictObject({ text, url: link }));
export const WebReport = z.strictObject({
  publisher: text, text: text.max(140), publishedDate: z.iso.date().nullable(),
  url: link.refine(value => new URL(value).protocol === "https:" && !new URL(value).port),
  verification: z.literal("unverified"), tone: z.enum(["reassuring", "unclear"]),
  scope: z.enum(["version_mentioned", "other_version", "package"]),
}).refine(r => {
  const { hostname } = new URL(r.url);
  return hostname === r.publisher || hostname.endsWith("." + r.publisher);
}, "Publisher must match the source domain");
export type WebReport = z.infer<typeof WebReport>;
export const Investigation = z.strictObject({
  webStatus: z.enum(["leads", "no_results", "unavailable", "skipped"]).optional(),
  webReports: z.array(WebReport).max(3).optional(), issueLeads: evidence.optional(),
  nextStep: text.optional(), stopReason: text.optional(),
  repositoryContext: evidence.optional(), innocentExplanation: text.nullable(), evidenceFor: evidence, evidenceAgainst: evidence, notFound: strings,
}).refine(i => (i.webStatus === "leads") === !!i.webReports?.length, "Web leads require matching status");
export type Investigation = z.infer<typeof Investigation>;
export const Coverage = z.enum(["full", "limited", "failed"]);
export type Coverage = z.infer<typeof Coverage>;

export const PackageFinding = z.strictObject({
  name: text, ecosystem: Ecosystem, currentVersion: text.nullable(), declaration: text.max(512).optional(), declaredRange: text.nullable(),
  sourceFiles: z.array(ManifestFilename).optional(), advisoryCoverage: Coverage.optional(), comparisonCoverage: Coverage.optional(),
  versionSource: VersionSource, verdict: Verdict, takeoverRiskScore: count.max(100),
  confidence: Confidence.optional(),
  discoveryMethod: DiscoveryMethod.optional(),
  sourcePath: z.string().max(512).optional(),
  sourceLine: z.int().min(1).optional(),
  evidence: z.string().max(300).optional(),
  isDirect: z.boolean().optional(),
  vulnerabilities: z.array(Advisory), behavioralSignals: z.array(Signal),
  repoMetadata: RepoMetadata, remediation: Remediation, checkCoverage: Coverage,
  couldNotCheck: strings, investigation: Investigation.optional(), checksRun: strings,
}).refine(p => (p.currentVersion === null) === (p.versionSource === "range" || p.versionSource === "inferred" || p.versionSource === "unresolved"), "Inconsistent version source")
  .refine(p => p.currentVersion !== null || (p.verdict === "GREY_INCOMPLETE" &&
    !p.vulnerabilities.length && !p.behavioralSignals.length && !p.takeoverRiskScore &&
    !p.remediation.recommendedVersion), "An unresolved range cannot support release claims")
  .refine(p => (p.verdict === "RED_KNOWN_ADVISORY") === (p.vulnerabilities.length > 0),
    "Advisories take priority")
  .refine(p => p.checkCoverage === "full" || (p.couldNotCheck.length > 0 &&
    p.remediation.action !== "REVIEW_PREVIOUS"), "Explain incomplete coverage and avoid rollback")
  .refine(p => p.verdict !== "GREY_INCOMPLETE" || p.checkCoverage !== "full", "Missing coverage required")
  .refine(p => p.verdict !== "GREEN_NO_SIGNALS" || p.takeoverRiskScore < 40, "Above threshold")
  .refine(p => p.verdict !== "ORANGE_SUSPICIOUS_RELEASE" || p.takeoverRiskScore >= 40, "Below threshold");
export type PackageFinding = z.infer<typeof PackageFinding>;

const activityMetrics = z.strictObject({
  selected: strings, attempted: strings, successful: strings,
  failed: count, recovered: count, direct: count, mediated: count,
  skippedAuth: count.optional(),
  skippedBudget: count.optional(),
  cached: count.optional(),
});

export const DependencyRiskReport = z.strictObject({
  scanId: z.uuid(), scannedAt: instant,
  target: z.strictObject({
    label: text, sourceType: z.enum(["github_url", "manifest_text", "preset"]),
    ecosystems: z.array(Ecosystem), totalDependenciesScanned: count, deepInspectedCount: count.max(500),
    notChecked: count,
    /** What the scan covers and how it read the input. Unlike incompleteReasons, a note is not a gap. */
    notes: strings.optional(),
    discovery: DiscoverySummary.optional(),
    coverage: z.strictObject({
      discovered: count, parsed: count, exact: count, advisoryCompleted: count,
      partial: count, failed: count, unsupported: count, invalid: count, truncated: count,
    }).optional(),
  }),
  summary: z.strictObject({
    knownAdvisoryPackages: count, suspiciousReleases: count, noSignalPackages: count,
    incompletePackages: count, brief: text,
  }),
  produckTelemetry: z.strictObject({
    activity: activityMetrics.optional(), discovered: strings.optional(), mcpToolsLoaded: count.max(2), servicesDynamicallyUsed: strings, totalSearchCalls: count,
    totalExecuteCalls: count, quirksSelfHealedCount: count, estimatedTokensSavedInSandbox: count.nullable(),
    directServicesUsed: strings,
  }),
  packages: z.array(PackageFinding).max(500), combinedPatchDiff: z.string(), isReplay: z.boolean(),
  replayCutoff: instant.nullable(), incompleteReasons: strings,
}).refine(r => {
  const totals = (v: PackageFinding["verdict"]) => r.packages.filter(p => p.verdict === v).length;
  return r.summary.knownAdvisoryPackages === totals("RED_KNOWN_ADVISORY") &&
    r.summary.suspiciousReleases === totals("ORANGE_SUSPICIOUS_RELEASE") &&
    r.summary.noSignalPackages === totals("GREEN_NO_SIGNALS") &&
    r.summary.incompletePackages === totals("GREY_INCOMPLETE");
}, "Summary must count mutually exclusive findings")
  .refine(r => r.packages.length <= r.target.totalDependenciesScanned && r.target.totalDependenciesScanned <= 500 &&
    r.target.deepInspectedCount + r.target.notChecked <= r.target.totalDependenciesScanned,
    "Invalid dependency counts")
  .refine(({ target: t, packages }) => {
    const c = t.coverage;
    return !c || (packages.length === t.totalDependenciesScanned &&
      t.deepInspectedCount + t.notChecked === packages.length &&
      c.discovered === c.parsed + c.unsupported + c.invalid && c.parsed === packages.length + c.truncated &&
      c.exact === packages.filter(p => p.currentVersion !== null).length && c.advisoryCompleted <= c.exact &&
      c.partial === packages.filter(p => p.checkCoverage === "limited").length &&
      c.failed === packages.filter(p => p.checkCoverage === "failed").length);
  }, "Coverage must reconcile with the reported entries")
  .refine(r => r.isReplay === (r.replayCutoff !== null), "Only replay requires a UTC cutoff")
  .refine(({ isReplay, produckTelemetry: t }) => !isReplay ||
    !(t.totalSearchCalls || t.totalExecuteCalls || t.directServicesUsed.length || t.servicesDynamicallyUsed.length),
    "Replay must remain offline");
export type DependencyRiskReport = z.infer<typeof DependencyRiskReport>;

function event<T extends string, P extends z.ZodType>(type: T, payload: P) {
  return z.strictObject({ type: z.literal(type), payload });
}

const timed = { id: text, durationMs: z.number().nonnegative() };
const status = z.enum(["success", "failed"]);
const traceEvents = [
  event("phase_update", z.strictObject({
    stage: count.max(5), label: text, status: z.enum(["running", "completed", "warning"]),
    detail: z.string(), timestamp: instant,
  })),
  event("mcp_search", z.strictObject({
    ...timed, code: text.optional(), discoveredServices: strings, routesFound: count,
    quirksSurfaced: strings, goal: text, selectedService: text.nullable(), status,
  })),
  event("mcp_execute", z.strictObject({
    ...timed, statusCode: z.int().min(100).max(599).optional(), purpose: text, servicesCalled: strings, code: text.optional(), rawPayloadBytes: count.nullable(),
    compactPayloadBytes: count.nullable(), estimatedTokensSaved: count.nullable(),
    status: z.enum(["success", "error_retried", "failed"]), via: z.literal("produck"),
  })),
  event("direct_call", z.strictObject({
    ...timed, service: z.enum(["npm registry", "PyPI", "raw.githubusercontent.com", "other"]),
    purpose: text, status, via: z.literal("direct"),
  })),
  event("quirk_healed", z.strictObject({
    id: text, provider: text, httpStatus: z.int().min(100).max(599), originalError: text,
    appliedFix: text, retrySucceeded: z.literal(true), timestamp: instant,
  })),
] as const;
export const TraceEvent = z.discriminatedUnion("type", traceEvents);
export type TraceEvent = z.infer<typeof TraceEvent>;
export const ProduckTraceExport = z.strictObject({
  schemaVersion: z.literal("1.2"), project: z.literal("PhantomSBOM"),
  mcpServerUrl: z.literal("https://agentic.tryproduck.com/mcp"), scanId: z.uuid(), timestamp: instant,
  summaryMetrics: z.strictObject({
    activity: activityMetrics.optional(), toolsExposed: z.tuple([z.literal("search"), z.literal("execute")]),
    servicesDiscovered: strings, searchCalls: count, executeCalls: count, quirksHealed: count,
    tokensSavedEstimate: count.nullable(), totalDurationMs: z.number().nonnegative(),
  }),
  events: z.array(TraceEvent),
});
export type ProduckTraceExport = z.infer<typeof ProduckTraceExport>;
export const SSEStreamEvent = z.discriminatedUnion("type", [
  ...traceEvents,
  event("package_flagged", z.strictObject({
    packageName: text, ecosystem: Ecosystem, verdict: Verdict, headline: text, version: text.nullable(),
  })),
  event("final_report", DependencyRiskReport),
  event("trace_ready", ProduckTraceExport),
  event("error", z.strictObject({ message: text, recoverable: z.boolean() })),
]);
export type SSEStreamEvent = z.infer<typeof SSEStreamEvent>;

// Validate a complete transcript, including partial success and fatal termination.
export const ScanTranscript = z.array(SSEStreamEvent).min(2).refine(events => {
  if (events[0]?.type !== "phase_update") return false;
  const last = events.at(-1);
  const terminal = events.findIndex(e => e.type === "final_report" || e.type === "trace_ready" ||
    (e.type === "error" && !e.payload.recoverable));
  if (last?.type === "error" && !last.payload.recoverable) return terminal === events.length - 1;
  const report = events.at(-2);
  if (terminal !== events.length - 2 || report?.type !== "final_report" || last?.type !== "trace_ready" ||
      report.payload.scanId !== last.payload.scanId) return false;
  const trace = events.filter(e => TraceEvent.safeParse(e).success);
  return JSON.stringify(trace) === JSON.stringify(last.payload.events) &&
    (!report.payload.isReplay || trace.every(e => e.type === "phase_update"));
}, "Invalid stream order, trace or scan identity");

const selection = { scanId: z.uuid(), packageKey: text };
export const InvestigationRequest = z.strictObject(selection);
export type InvestigationRequest = z.infer<typeof InvestigationRequest>;
export const AboutRequest = z.strictObject({ githubUrl: github });
/** What a repository is for. Shown next to a scan and never used by one. */
export const AboutResponse = z.strictObject({
  summary: text.max(700).nullable(), writtenBy: z.enum(["model", "maintainers"]).nullable(), url: github,
  facts: z.strictObject({ language: text.nullable(), stars: count.nullable(), archived: z.boolean().nullable(), topics: strings }).nullable(),
  cached: z.literal(true).optional(), links: evidence, notFound: strings, events: z.array(TraceEvent),
}).refine(a => (a.summary === null) === (a.writtenBy === null), "A summary needs an author");
export type AboutResponse = z.infer<typeof AboutResponse>;
export const InvestigationResponse = z.strictObject({ investigation: Investigation, events: z.array(TraceEvent) });
export type InvestigationResponse = z.infer<typeof InvestigationResponse>;
export const AlertRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("preview"), ...selection }),
  z.strictObject({ action: z.literal("approve"), previewId: text }),
]);
export type AlertRequest = z.infer<typeof AlertRequest>;
export const AlertPreview = z.strictObject({ previewOnly: z.boolean().optional(), previewId: text, message: text, expiresAt: instant });
export type AlertPreview = z.infer<typeof AlertPreview>;
export const AlertApproval = z.strictObject({ status: text, via: text });
export type AlertApproval = z.infer<typeof AlertApproval>;
export const ApiError = z.strictObject({ message: text });
export type ApiError = z.infer<typeof ApiError>;
