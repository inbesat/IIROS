import "server-only";
import { metadataKey, type AdvisoryCheck, type Dependency, type DetectionPorts, type Failure,
  type ReleaseEvidence, type ScoreResult } from "../schemas/ports.ts";
import { ManifestFilename, type DependencyRiskReport, type PackageFinding, type ScanRequest } from "../schemas/scan.ts";
import { now, type createContext } from "../mcp/context.ts";
import { githubGap, repositoryStatus } from "./repository.ts";
import { markerOf } from "../parsers/marker.ts";
import type { MergeNote } from "../parsers/reconcile.ts";
import { UnreadableRepository, type ParsedRepository } from "../parsers/index.ts";
import { INVESTIGATION_CALLS, investigate } from "./prompts.ts";
import { formatRepositoryProblem, repositoryProblems } from "../report/repository-problem.ts";
import { outcomeHeadline, outcomeNotes } from "../report/outcome.ts";

type Scope = ReturnType<typeof createContext>;
export type Detection = Omit<DetectionPorts, "parseInput"> & {
  parseInput(...input: Parameters<DetectionPorts["parseInput"]>): Promise<ParsedRepository>;
  isSuspicious(score: number): boolean;
};
const essential = /^(LOST_TRUSTED_PUBLISHING|NEW_YOUNG_DEPENDENCY|NEW_INSTALL_SCRIPT):/;
/** Its message is fixed text written here, so it is safe to show. */
export class UnreadableInput extends Error {}
const COMPARISONS = 6;
/** Comparisons stop here, so that flagged packages still get their evidence review. */
const COMPARISON_SHARE = 0.75;
/** A service that fails for two repositories in a row is probably down, so the others are not tried. */
const REPOSITORY_FAILURES = 2;
/** A missing or renamed repository says nothing about the next one. */
const serviceDown = ({ reason, detail }: Failure) => reason === "timeout" || reason === "unavailable" &&
  (!detail || /^(?:provider error|rate limited)/.test(detail));
const unique = (items: string[]) => [...new Set(items)];

export function verdict(exact: string | null, check: AdvisoryCheck | null, result: ScoreResult,
  suspicious: Detection["isSuspicious"]): PackageFinding["verdict"] {
  if (!exact) return "GREY_INCOMPLETE";
  if (check?.advisories.length) return "RED_KNOWN_ADVISORY";
  // null is reserved for deliberately disabled replay lookups.
  if ((check && check.coverage !== "full") || result.missingChecks.some(m => essential.test(m)))
    return "GREY_INCOMPLETE";
  return suspicious(result.score) ? "ORANGE_SUSPICIOUS_RELEASE" : "GREEN_NO_SIGNALS";
}

function unavailable(dependency: Dependency, reason: string): ReleaseEvidence {
  return { dependency, release: null, baseline: [], couldNotCheck: [reason],
    repoMetadata: { repoUrl: null, lastReleaseDate: null, dormancyGapDays: null,
      latestAuthor: null, isArchived: null, maintainerCount: null } };
}

function publicName(name: string | null) {
  return name && !/[<>@]/.test(name) ? name : null;
}

export function finding(ports: Detection, evidence: ReleaseEvidence, check: AdvisoryCheck | null,
  checksRun: string[], merge?: MergeNote): PackageFinding {
  const d = evidence.dependency;
  const result = ports.scoreRelease(evidence);
  const status = verdict(d.version, check, result, ports.isSuspicious);
  const advisories = d.version ? check?.advisories ?? [] : [];
  const gaps = unique([...result.missingChecks, ...evidence.couldNotCheck, ...(check?.couldNotCheck ?? [])]);
  if (check && check.coverage !== "full" && !check.couldNotCheck.length) gaps.push("Incomplete advisory lookup");
  if (!d.version) gaps.push("Exact version unknown");
  if (merge?.gap) gaps.push(merge.gap);
  const marker = markerOf(d);
  if (marker) gaps.push("Environment marker not evaluated, so this version may not be installed: " + marker);
  let remediation = ports.suggestFix(d, evidence, advisories);
  if ((gaps.length && remediation.action === "REVIEW_PREVIOUS") ||
      ((status === "GREY_INCOMPLETE" || merge?.gap) && remediation.action === "NO_ACTION")) {
    remediation = { action: "AUDIT_BEFORE_MERGE", recommendedVersion: null, patchDiff: "",
      rationale: "Resolve missing evidence before choosing a version." };
  }
  const file = ManifestFilename.safeParse(d.sourceFile);
  return {
    ...(file.success && { sourceFiles: merge?.declaredIn ? [file.data, merge.declaredIn] : [file.data] }),
    ...(check && { advisoryCoverage: check.coverage }),
    comparisonCoverage: !evidence.release ? "failed" : result.missingChecks.length || evidence.couldNotCheck.length ? "limited" : "full",
    name: d.name, ecosystem: d.ecosystem, currentVersion: d.version, ...(d.declaration && { declaration: d.declaration }), declaredRange: d.declaredRange,
    versionSource: d.versionSource, verdict: status, takeoverRiskScore: result.score,
    ...(d.confidence && { confidence: d.confidence }),
    ...(d.discoveryMethod && { discoveryMethod: d.discoveryMethod }),
    ...(d.sourcePath && { sourcePath: d.sourcePath }),
    ...(d.sourceLine !== undefined && { sourceLine: d.sourceLine }),
    ...(d.evidence && { evidence: d.evidence }),
    isDirect: d.isDirect,
    behavioralSignals: result.signals, vulnerabilities: advisories,
    repoMetadata: { ...evidence.repoMetadata, latestAuthor: publicName(evidence.repoMetadata.latestAuthor) },
    remediation, checksRun, couldNotCheck: unique(gaps),
    checkCoverage: !evidence.release && check?.coverage === "failed" ? "failed" : gaps.length ? "limited" : "full" };
}

/**
 * Fills in whether each repository is archived. This is context for the reader and never affects a verdict,
 * so it runs last, for five seconds at most, on calls that no later investigation could need.
 */
async function markArchived(packages: PackageFinding[], scope: Scope, maxInvestigations: number) {
  const open = packages.filter(p => !p.investigation).length;
  const slots = Math.max(0, maxInvestigations - (packages.length - open));
  const spare = scope.budget.remaining - INVESTIGATION_CALLS * Math.min(slots, open);
  // The first answer takes two calls, a route search and the lookup itself.
  const provider = scope.hasProvider();
  let failed = 0;
  if (provider && spare >= 2) await scope.optional(spare, 5000, async () => {
    const known = new Map<string, ReturnType<typeof repositoryStatus>>();
    for (const p of packages) {
      const url = p.repoMetadata.repoUrl;
      if (!url) continue;
      const [owner, repo] = new URL(url).pathname.slice(1).split("/");
      const key = (owner + "/" + repo).toLowerCase();
      // Ask nothing new, but keep going, since a later package can share an earlier answer.
      if (!known.has(key) && failed >= REPOSITORY_FAILURES) continue;
      if (!known.has(key)) {
        const result = await scope.ctx.callDiscovered({ goal: "repository", owner, repo });
        failed = !result.ok && serviceDown(result) ? failed + 1 : 0;
        known.set(key, result.ok ? repositoryStatus(result.data, key) :
          { archived: null, gap: githubGap("repository", result) });
      } else {
        scope.recordCacheHit();
      }
      const { archived, gap } = known.get(key)!;
      p.repoMetadata = { ...p.repoMetadata, isArchived: archived, ...(gap && { repositoryGap: gap }) };
    }
  });
  const reason = !provider ? "Produck is not connected" : failed >= REPOSITORY_FAILURES ? "earlier repository lookups in this scan failed"
    : "the scan had no calls or time left";
  for (const p of packages) if (p.repoMetadata.repoUrl && p.repoMetadata.isArchived === null && !p.repoMetadata.repositoryGap)
    p.repoMetadata = { ...p.repoMetadata, repositoryGap: `GitHub repository not checked, because ${reason}.` };
}

export async function scan(input: ScanRequest, scope: Scope, ports: Detection): Promise<DependencyRiskReport> {
  const { ctx, phase } = scope;
  const packages: PackageFinding[] = [];
  const reasons: string[] = [];
  const notes: string[] = [];
  const limit = input.options?.maxForensicPackages ?? 150;
  let deep = 0;
  let discovered = 0;
  let invalid = 0;
  let unsupported = 0;
  let truncated = 0;
  let checked = 0;
  let cutoff: string | null = null;
  let discovery: DependencyRiskReport["target"]["discovery"];
  let label = input.inputType === "manifest_text" ? input.manifestFilename : "Public repository";
  const source = input.inputType === "preset" && input.presetId === "preset-live-repo"
    ? ports.loadPreset(input.presetId) : input;
  if (source.inputType === "github_url")
    label = "github.com/" + new URL(source.githubUrl).pathname.split("/").slice(1, 3).join("/");
  if (input.inputType === "preset" && input.presetId === "preset-axios-replay") {
    const preset = ports.loadPreset(input.presetId);
    if (preset.inputType !== "replay" || !preset.cases.length) throw Error();
    label = "REPLAY · Axios · 31 March 2026";
    phase(1, "completed", "REPLAY · offline evidence only");
    phase(2, "completed", "Advisory checks disabled for replay");
    phase(3, "running", "Reconstructing releases at their individual UTC cutoffs");
    for (const c of preset.cases.slice(0, limit)) {
      const { evidence, sources } = c;
      if (!evidence.release || !Number.isFinite(Date.parse(c.cutoff)) ||
          [evidence.release, ...evidence.baseline].some(r => r.publishedAt &&
            !(Date.parse(r.publishedAt) <= Date.parse(c.cutoff)))) throw Error();
      // The frozen report has a single cutoff. Keep the case-specific times
      // and typed citations on each finding, never feed later sources to scoring.
      if (!cutoff || Date.parse(c.cutoff) > Date.parse(cutoff)) cutoff = c.cutoff;
      packages.push(finding(ports, evidence, null, [
        "REPLAY cutoff " + c.cutoff, "Advisory checks disabled", "Offline comparison",
        ...sources.map(s => s.kind + " · " + (s.publishedAt ?? "date unknown") + " · " + s.url),
      ]));
      deep++;
    }
    if (deep < preset.cases.length) reasons.push("Replay cases omitted by limit: " + (preset.cases.length - deep));
  } else {
    if (input.inputType === "preset" && input.presetId === "preset-vulnerable-stack") {
      label = "Old npm stack";
      notes.push("Scope: npm dependencies.");
    }
    const { dependencies, skipped, unreadable = [], merge, notes: inputNotes = [], warnings = [], discovery: parsedDiscovery } = await ports.parseInput(input, ctx).catch((error: unknown) => {
      ctx.signal.throwIfAborted();
      throw new UnreadableInput(source.inputType === "github_url"
        ? (error instanceof UnreadableRepository
          ? formatRepositoryProblem(error.problem, error.resetAt)
          : repositoryProblems.unclear)
        : "The manifest could not be read.");
    });
    discovery = parsedDiscovery;
    ({ unsupported, invalid, truncated } = skipped);
    discovered = dependencies.length + unsupported + invalid + truncated;
    for (const [kind, count] of Object.entries(skipped)) if (count) reasons.push(kind + " entries: " + count);
    for (const file of unreadable) reasons.push(file + " could not be read");
    reasons.push(...warnings);
    notes.push(...inputNotes);
    if (merge) for (const { gap } of merge.values()) if (gap) reasons.push(gap);
    const conditional = dependencies.filter(markerOf).length;
    if (conditional) reasons.push("Environment markers not evaluated: " + conditional);
    phase(0, "completed", dependencies.length + " dependency " + (dependencies.length === 1 ? "entry" : "entries"));
    const provider = scope.hasProvider();
    phase(1, provider ? "running" : "warning",
      provider ? "Discovering read routes on demand" : "Produck unavailable. Discovery skipped");
    phase(2, "running", "Checking exact versions");
    // Every entry needs an advisory lookup. Keep about three attempts for each
    // release review, or a large lockfile would leave none.
    const lookups = [...new Map(dependencies.map(d => [metadataKey(d), d])).values()];
    const exact = lookups.filter(d => d.version).length;
    const reviewReserve = Math.min(exact, input.options?.maxInvestigations ?? 5) * INVESTIGATION_CALLS;
    const reserved = Math.min(300, 3 * Math.min(limit, exact));
    const advisoryBudget = Math.max(1, scope.budget.remaining - reserved);
    const checks = await scope.bounded({ remaining: advisoryBudget },
      () => ports.checkAdvisories(lookups, ctx));
    checked = dependencies.filter(d => checks[metadataKey(d)]?.coverage === "full").length;
    const done = (count: number) => count === dependencies.length ? "completed" : "warning";
    phase(2, done(checked), "Advisory checks completed for " + checked + " of " + dependencies.length + " entries");
    phase(3, "running", "Comparing release metadata");
    const releases = new Map<string, ReleaseEvidence>();
    const metadata = new Map<string, ReturnType<typeof ctx.readMetadata>>();
    // Bound in-flight reads and cache only a small window of public records.
    const read: typeof ctx.readMetadata = request => {
      const key = JSON.stringify(request);
      const existing = metadata.get(key);
      if (existing) { scope.recordCacheHit(); return existing; }
      if (metadata.size >= COMPARISONS) metadata.delete(metadata.keys().next().value!);
      const pending = ctx.readMetadata(request);
      metadata.set(key, pending);
      return pending;
    };
    const remaining = Math.max(0, scope.budget.remaining - Math.min(INVESTIGATION_CALLS, reviewReserve));
    // The parser lists direct dependencies first, so a limit leaves out indirect ones.
    // Release-history comparison is currently implemented for npm and PyPI only.
    const queue = lookups.filter(d => d.version && (d.ecosystem === "npm" || d.ecosystem === "PyPI")).slice(0, limit);
    const compare = async () => {
      for (let d = queue.shift(); d && !scope.budgetExhausted(); d = queue.shift()) {
        ctx.signal.throwIfAborted();
        const extra: string[] = [];
        const evidence = await ports.inspectRelease(d, { ...ctx, async readMetadata(request) {
          const response = await read(request);
          if (!response.ok && response.message.includes("exceeds")) extra.push(response.message);
          return response;
        } });
        evidence.couldNotCheck.push(...extra);
        releases.set(metadataKey(d), evidence);
      }
    };
    await scope.bounded({ remaining, share: reviewReserve ? COMPARISON_SHARE : 1 }, async () => {
      await Promise.all(Array.from({ length: COMPARISONS }, compare));
      const stopped = scope.budgetExhausted();
      for (const d of dependencies) {
        ctx.signal.throwIfAborted();
        const check = checks[metadataKey(d)] ?? { advisories: [], coverage: "failed", couldNotCheck: ["Advisories not checked"] };
        const checksRun = d.version && check.coverage !== "failed" ? ["Advisories"] : [];
        let evidence: ReleaseEvidence;
        const compared = releases.get(metadataKey(d));
        if (compared) {
          evidence = { ...compared, dependency: d };
          if (evidence.release) checksRun.push("Release comparison");
        } else {
          const gap = !d.version
            ? (d.versionSource === "inferred" || d.versionSource === "unresolved"
              ? "Exact version unknown (discovered via static analysis)"
              : "Exact version unknown")
            : (d.ecosystem !== "npm" && d.ecosystem !== "PyPI")
              ? `Release-history comparison is not yet implemented for ${d.ecosystem}`
              : stopped ? "Scan budget exhausted" : "Deep review limit reached";
          evidence = unavailable(d, gap);
        }
        packages.push(finding(ports, evidence, check, checksRun, merge?.get(d)));
      }
    });
    deep = packages.filter(p => p.checksRun.includes("Release comparison")).length;
    phase(3, done(deep), "Release reviews completed for " + deep + " of " + packages.length + " entries");
    if (deep < packages.length) reasons.push("Entries without deep review: " + (packages.length - deep));
    const maxInvestigations = input.options?.maxInvestigations ?? 5;
    const candidates = [...new Map(packages.filter(p => p.verdict === "ORANGE_SUSPICIOUS_RELEASE")
      .map(p => [metadataKey({ ...p, version: p.currentVersion }), p])).values()].slice(0, maxInvestigations);
    if (candidates.length) phase(4, "running", "Reviewing independent evidence");
    for (const p of candidates) p.investigation = await investigate(p, scope);
    await markArchived(packages, scope, maxInvestigations);
  }
  const count = (v: PackageFinding["verdict"]) => packages.filter(p => p.verdict === v).length;
  const incomplete = count("GREY_INCOMPLETE");
  if (incomplete) reasons.push("Missing essential checks: " + incomplete);
  const replay = cutoff !== null;
  const report: DependencyRiskReport = {
    scanId: crypto.randomUUID(), scannedAt: now(), isReplay: replay, replayCutoff: cutoff,
    target: { label, sourceType: input.inputType, ecosystems: [...new Set(packages.map(p => p.ecosystem))],
      totalDependenciesScanned: packages.length, deepInspectedCount: deep, notChecked: packages.length - deep, ...(notes.length && { notes }),
      ...(discovery && { discovery }),
      coverage: { discovered: replay ? packages.length : discovered, parsed: packages.length + truncated,
        exact: packages.filter(p => p.currentVersion !== null).length, advisoryCompleted: checked,
        partial: packages.filter(p => p.checkCoverage === "limited").length,
        failed: packages.filter(p => p.checkCoverage === "failed").length, unsupported, invalid, truncated } },
    summary: { knownAdvisoryPackages: count("RED_KNOWN_ADVISORY"), suspiciousReleases: count("ORANGE_SUSPICIOUS_RELEASE"),
      noSignalPackages: count("GREEN_NO_SIGNALS"), incompletePackages: incomplete,
      brief: (replay ? "REPLAY · Advisory checks disabled. " : "Live metadata review. ") +
        (packages.length ? packages.length + " entries, " + incomplete + " without a final verdict. " +
          "Review signals and evidence gaps before changing versions."
          : "No supported dependencies found. No safety conclusion is possible.") },
    packages, combinedPatchDiff: packages.map(p => p.remediation.patchDiff).join(""),
    incompleteReasons: unique([...reasons, ...scope.gaps]),
    produckTelemetry: { mcpToolsLoaded: 0, totalSearchCalls: 0, totalExecuteCalls: 0, quirksSelfHealedCount: 0,
      servicesDynamicallyUsed: [], directServicesUsed: [], estimatedTokensSavedInSandbox: null },
  };
  // The downloaded summary says the same thing as the page.
  report.summary.brief = [outcomeHeadline(report) + ".", ...outcomeNotes(report), report.summary.brief].join(" ");
  return report;
}
