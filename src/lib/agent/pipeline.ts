import "server-only";
import { packageKey, type AdvisoryCheck, type Dependency, type DetectionPorts,
  type ReleaseEvidence, type ScoreResult } from "../schemas/ports.ts";
import { type DependencyRiskReport, type PackageFinding, type ScanRequest } from "../schemas/scan.ts";
import { now, type createContext } from "../mcp/context.ts";
import { markerOf } from "../parsers/marker.ts";
import type { ParsedRepository } from "../parsers/index.ts";
import { INVESTIGATION_CALLS, investigate } from "./prompts.ts";

type Scope = ReturnType<typeof createContext>;
export type Detection = Omit<DetectionPorts, "parseInput"> & {
  parseInput(...input: Parameters<DetectionPorts["parseInput"]>): Promise<ParsedRepository>;
  isSuspicious(score: number): boolean;
};
const essential = /^(LOST_TRUSTED_PUBLISHING|NEW_YOUNG_DEPENDENCY|NEW_INSTALL_SCRIPT):/;
/** Its message is fixed text written here, so it is safe to show. */
export class UnreadableInput extends Error {}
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

export function finding(ports: Detection, evidence: ReleaseEvidence, check: AdvisoryCheck | null,
  checksRun: string[]): PackageFinding {
  const d = evidence.dependency;
  const result = ports.scoreRelease(evidence);
  const status = verdict(d.version, check, result, ports.isSuspicious);
  const advisories = d.version ? check?.advisories ?? [] : [];
  const gaps = unique([...result.missingChecks, ...evidence.couldNotCheck, ...(check?.couldNotCheck ?? [])]);
  if (check && check.coverage !== "full" && !check.couldNotCheck.length) gaps.push("Incomplete advisory lookup");
  if (!d.version) gaps.push("Exact version unknown");
  const marker = markerOf(d);
  if (marker) gaps.push("Environment marker not evaluated, so this version may not be installed: " + marker);
  let remediation = ports.suggestFix(d, evidence, advisories);
  if ((gaps.length && remediation.action === "REVIEW_PREVIOUS") ||
      (status === "GREY_INCOMPLETE" && remediation.action === "NO_ACTION")) {
    remediation = { action: "AUDIT_BEFORE_MERGE", recommendedVersion: null, patchDiff: "",
      rationale: "Resolve missing evidence before choosing a version." };
  }
  return { name: d.name, ecosystem: d.ecosystem, currentVersion: d.version, declaredRange: d.declaredRange,
    versionSource: d.versionSource, verdict: status, takeoverRiskScore: result.score,
    behavioralSignals: result.signals, vulnerabilities: advisories, repoMetadata: evidence.repoMetadata,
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
  if (!scope.hasProvider() || spare < 2) return;
  await scope.optional(spare, 5000, async () => {
    const known = new Map<string, boolean | null>();
    for (const p of packages) {
      const url = p.repoMetadata.repoUrl;
      if (!url) continue;
      const [owner, repo] = new URL(url).pathname.slice(1).split("/");
      const key = (owner + "/" + repo).toLowerCase();
      if (!known.has(key)) {
        const result = await scope.ctx.callDiscovered({ goal: "repository", owner, repo });
        const archived = result.ok ? (result.data as { archived?: unknown } | null)?.archived : null;
        known.set(key, typeof archived === "boolean" ? archived : null);
      }
      p.repoMetadata = { ...p.repoMetadata, isArchived: known.get(key)! };
    }
  });
}

export async function scan(input: ScanRequest, scope: Scope, ports: Detection): Promise<DependencyRiskReport> {
  const { ctx, phase } = scope;
  const packages: PackageFinding[] = [];
  const reasons: string[] = [];
  const limit = input.options?.maxForensicPackages ?? 15;
  let deep = 0;
  let cutoff: string | null = null;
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
      reasons.push("Python manifest unavailable in this preset");
    }
    const { dependencies, skipped, unreadable = [] } = await ports.parseInput(input, ctx).catch(() => {
      ctx.signal.throwIfAborted();
      throw new UnreadableInput(source.inputType === "github_url"
        ? "No supported manifest could be read from this repository." : "The manifest could not be read.");
    });
    for (const [kind, count] of Object.entries(skipped)) if (count) reasons.push(kind + " entries: " + count);
    for (const file of unreadable) reasons.push(file + " could not be read");
    const conditional = dependencies.filter(markerOf).length;
    if (conditional) reasons.push("Environment markers not evaluated: " + conditional);
    phase(0, "completed", dependencies.length + " dependencies");
    const provider = scope.hasProvider();
    phase(1, provider ? "running" : "warning",
      provider ? "Discovering read routes on demand" : "Produck unavailable. Discovery skipped");
    phase(2, "running", "Checking exact versions");
    // Every entry needs an advisory lookup. Keep about three attempts for each
    // release review, or a large lockfile would leave none.
    const exact = dependencies.filter(d => d.version).length;
    const reserved = Math.min(40, 3 * Math.min(limit, exact));
    const checks = await scope.bounded({ remaining: Math.max(1, scope.budget.remaining - reserved) },
      () => ports.checkAdvisories(dependencies, ctx));
    const checked = dependencies.filter(d => checks[packageKey(d)]?.coverage === "full").length;
    const done = (count: number) => count === dependencies.length ? "completed" : "warning";
    phase(2, done(checked), "Advisory checks completed for " + checked + " of " + dependencies.length + " entries");
    phase(3, "running", "Comparing release metadata");
    let attempted = 0;
    for (const d of dependencies) {
      ctx.signal.throwIfAborted();
      const check = checks[packageKey(d)] ?? { advisories: [], coverage: "failed", couldNotCheck: ["Advisories not checked"] };
      const checksRun = d.version && check.coverage !== "failed" ? ["Advisories"] : [];
      let evidence: ReleaseEvidence;
      if (d.version && attempted < limit && !scope.budgetExhausted()) {
        attempted++;
        const extra: string[] = [];
        evidence = await ports.inspectRelease(d, { ...ctx, async readMetadata(request) {
          const response = await ctx.readMetadata(request);
          if (!response.ok && response.message.includes("exceeds")) extra.push(response.message);
          return response;
        } });
        evidence.couldNotCheck.push(...extra);
        if (evidence.release) {
          deep++;
          checksRun.push("Release comparison");
        }
      } else {
        evidence = unavailable(d, !d.version ? "Exact version unknown" :
          scope.budgetExhausted() ? "Scan budget exhausted" : "Deep review limit reached");
      }
      packages.push(finding(ports, evidence, check, checksRun));
    }
    phase(3, done(deep), "Release reviews completed for " + deep + " of " + packages.length + " entries");
    if (deep < packages.length) reasons.push("Entries without deep review: " + (packages.length - deep));
    const maxInvestigations = input.options?.maxInvestigations ?? 5;
    const candidates = packages.filter(p => p.verdict === "ORANGE_SUSPICIOUS_RELEASE").slice(0, maxInvestigations);
    if (candidates.length) phase(4, "running", "Reviewing independent evidence");
    for (const p of candidates) p.investigation = await investigate(p, scope);
    await markArchived(packages, scope, maxInvestigations);
  }
  const count = (v: PackageFinding["verdict"]) => packages.filter(p => p.verdict === v).length;
  const incomplete = count("GREY_INCOMPLETE");
  if (incomplete) reasons.push("Missing essential checks: " + incomplete);
  const replay = cutoff !== null;
  return {
    scanId: crypto.randomUUID(), scannedAt: now(), isReplay: replay, replayCutoff: cutoff,
    target: { label, sourceType: input.inputType, ecosystems: [...new Set(packages.map(p => p.ecosystem))],
      totalDependenciesScanned: packages.length, deepInspectedCount: deep, notChecked: packages.length - deep },
    summary: { knownAdvisoryPackages: count("RED_KNOWN_ADVISORY"), suspiciousReleases: count("ORANGE_SUSPICIOUS_RELEASE"),
      noSignalPackages: count("GREEN_NO_SIGNALS"), incompletePackages: incomplete,
      brief: (replay ? "REPLAY · Advisory checks disabled. " : "Live metadata review. ") +
        (packages.length ? packages.length + " entries, " + incomplete + " incomplete. " +
          "Review signals and evidence gaps before changing versions."
          : "No supported dependencies found. No safety conclusion is possible.") },
    packages, combinedPatchDiff: packages.map(p => p.remediation.patchDiff).join(""),
    incompleteReasons: unique([...reasons, ...scope.gaps]),
    produckTelemetry: { mcpToolsLoaded: 2, totalSearchCalls: 0, totalExecuteCalls: 0, quirksSelfHealedCount: 0,
      servicesDynamicallyUsed: [], directServicesUsed: [], estimatedTokensSavedInSandbox: null },
  };
}
