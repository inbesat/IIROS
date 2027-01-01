import type { DependencyRiskReport, PackageFinding } from "../schemas/scan.ts";

/**
 * The one place that decides what a report may claim. Every page, receipt and agent answer reads it.
 * Findings and coverage are separate, so neither can hide the other. No state means that a package is safe.
 */
export type OutcomeState = "known_advisories" | "suspicious_changes" | "below_threshold" | "no_signals" |
  "no_advisories" | "partial" | "insufficient" | "empty";
export type Outcome = {
  state: OutcomeState;
  coverage: "complete" | "partial" | "none";
  advisoryChecks: "complete" | "partial" | "none" | "disabled";
  /** Dependencies are missing from the result, rather than only some checks of them. */
  leftOut: boolean;
  /** Unique packages that changed without reaching the threshold and have no other finding. */
  belowThreshold: number;
};

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export const isFlagged = (p: PackageFinding) => p.verdict === "RED_KNOWN_ADVISORY" || p.verdict === "ORANGE_SUSPICIOUS_RELEASE";
export const hasChanges = (p: PackageFinding) => p.takeoverRiskScore > 0 || p.behavioralSignals.length > 0;

const packageId = (p: PackageFinding) =>
  // PyPI treats these spellings as one package.
  p.ecosystem + ":" + (p.ecosystem === "PyPI" ? p.name.toLowerCase().replace(/[-_.]+/g, "-") : p.name);
const releaseId = (p: PackageFinding) => packageId(p) + "@" + p.currentVersion;
const distinct = (packages: PackageFinding[], id: (p: PackageFinding) => string) => new Set(packages.map(id)).size;
export const uniquePackages = (packages: PackageFinding[]) => distinct(packages, packageId);

/** True only when the advisory lookup for this exact release finished. */
export function advisoriesChecked(p: PackageFinding): boolean {
  if (p.currentVersion === null) return false;
  return p.advisoryCoverage ? p.advisoryCoverage === "full"
    : p.checksRun.includes("Advisories") && !p.couldNotCheck.some(g => /advisor/i.test(g));
}

const notACheck = /^(?:REPLAY cutoff |Advisory checks disabled$)| · https?:\/\//;
const anyCheck = (p: PackageFinding) => p.currentVersion !== null && p.checkCoverage !== "failed" && p.checksRun.some(c => !notACheck.test(c));

export type SupplementaryGap = { code: "REPOSITORY_STATUS" | "GITHUB_RELEASES" | "GITHUB_ISSUES" | "WEB_SEARCH"; text: string };
/** Extra evidence that a live scan could not read. It is context only, so it never makes a verdict incomplete. */
export function supplementaryGaps(p: PackageFinding): SupplementaryGap[] {
  const gaps: SupplementaryGap[] = [];
  if (p.repoMetadata.repositoryGap) gaps.push({ code: "REPOSITORY_STATUS", text: p.repoMetadata.repositoryGap });
  for (const text of p.investigation?.notFound ?? []) {
    const source = /^(GitHub releases|GitHub issues|Web search) (?:unavailable|not checked)\b/.exec(text)?.[1];
    if (source) gaps.push({ code: source === "Web search" ? "WEB_SEARCH" : source === "GitHub issues" ? "GITHUB_ISSUES" : "GITHUB_RELEASES", text });
  }
  return gaps;
}
/** A replay leaves advisories out on purpose, which is not a failed check. */
export const advisoriesDisabled = (p: PackageFinding) => p.checksRun.includes("Advisory checks disabled");

/** An entry is one line of the result. One release can have several entries, and one package several releases. */
export function countsOf(r: DependencyRiskReport) {
  const resolved = r.packages.filter(p => p.currentVersion !== null);
  const affected = r.packages.filter(isFlagged);
  const unfinished = r.packages.filter(p => p.checkCoverage !== "full");
  const unfinishedIds = new Set(unfinished.map(packageId));
  const undecided = uniquePackages(r.packages.filter(p => p.verdict === "GREY_INCOMPLETE"));
  const quiet = r.packages.filter(p => p.verdict === "GREEN_NO_SIGNALS" && !hasChanges(p)).length;
  return {
    entries: r.packages.length, uniquePackages: uniquePackages(r.packages), resolvedReleases: distinct(resolved, releaseId),
    unresolvedEntries: r.packages.length - resolved.length, unsupportedEntries: r.target.coverage?.unsupported ?? 0,
    checkedReleases: distinct(resolved.filter(advisoriesChecked), releaseId),
    comparedReleases: distinct(resolved.filter(p => p.checksRun.includes("Release comparison")), releaseId),
    affectedReleases: distinct(affected, releaseId), affectedPackages: uniquePackages(affected),
    // These groups overlap. A package can need review and also have unfinished checks. incompletePackages is the older name.
    incompletePackages: undecided, undecidedPackages: undecided,
    coreGapPackages: unfinishedIds.size, affectedCoreGapPackages: uniquePackages(affected.filter(p => unfinishedIds.has(packageId(p)))),
    coreCheckedPackages: uniquePackages(r.packages) - unfinishedIds.size,
    supplementaryGapPackages: uniquePackages(r.packages.filter(p => supplementaryGaps(p).length)),
    disabledCheckPackages: uniquePackages(r.packages.filter(advisoriesDisabled)),
    advisoryMatches: new Set(r.packages.flatMap(p => p.vulnerabilities.map(v => releaseId(p) + " " + v.id))).size,
    changedEntries: r.packages.filter(p => p.verdict === "GREEN_NO_SIGNALS").length - quiet, quietEntries: quiet,
  };
}

export function outcomeOf(r: DependencyRiskReport): Outcome {
  const { packages, target, incompleteReasons } = r;
  const c = target.coverage;
  const disabled = r.isReplay || packages.some(p => p.checksRun.includes("Advisory checks disabled"));
  const advised = packages.filter(advisoriesChecked).length;
  const leftOut = packages.length < target.totalDependenciesScanned || !!(c && (c.unsupported || c.invalid || c.truncated)) ||
    incompleteReasons.some(reason => /could not be read|limit: \d+$/.test(reason)) ||
    packages.some(p => p.currentVersion === null || p.checkCoverage === "failed");
  const gaps = leftOut || disabled || incompleteReasons.length > 0 || target.notChecked > 0 || packages.some(p => p.checkCoverage !== "full");
  const empty = !packages.length && !gaps;
  const flagged = packages.filter(isFlagged);
  const flaggedIds = new Set(flagged.map(packageId));
  const belowThreshold = uniquePackages(packages.filter(p => !isFlagged(p) && hasChanges(p) && !flaggedIds.has(packageId(p))));
  const none = !empty && !packages.some(anyCheck);
  const state: OutcomeState = flagged.some(p => p.vulnerabilities.length) ? "known_advisories" : flagged.length ? "suspicious_changes"
    : empty ? "empty" : none ? "insufficient" : belowThreshold ? "below_threshold"
    // A disabled lookup has its own note. Here it must not read as a failed check.
    : !leftOut && !incompleteReasons.length && packages.every(p => p.checkCoverage === "full") && !target.notChecked ? "no_signals"
    : !leftOut && !disabled && advised === packages.length ? "no_advisories" : "partial";
  return { state, leftOut, belowThreshold, coverage: empty ? "complete" : none ? "none" : gaps ? "partial" : "complete",
    advisoryChecks: disabled ? "disabled" : !advised && !empty ? "none" : advised < packages.length || leftOut ? "partial" : "complete" };
}

const partialText = (o: Outcome) => "Partial results: " + (o.leftOut ? "some dependencies could not be checked" : "some checks did not finish");

export function outcomeHeadline(r: DependencyRiskReport): string {
  const o = outcomeOf(r);
  switch (o.state) {
    case "known_advisories":
    case "suspicious_changes": {
      const { affectedPackages: n } = countsOf(r);
      return `${plural(n, "package")} ${n === 1 ? "needs" : "need"} review`;
    }
    case "below_threshold": return "Changes observed below the alert threshold";
    case "no_signals": return "No signals found in completed checks";
    case "no_advisories": return "No advisories found in the releases checked";
    case "partial": return partialText(o);
    case "insufficient": return "Insufficient evidence to assess this project";
    case "empty": return "No dependencies found";
  }
}

/** Gaps that limit the reader's conclusion, apart from checks that a replay leaves out on purpose. */
export function hasOpenGaps(r: DependencyRiskReport, o = outcomeOf(r)): boolean {
  return o.leftOut || r.incompleteReasons.length > 0 || r.target.notChecked > 0 || r.packages.some(p => p.checkCoverage !== "full");
}

/** Which packages have gaps, in numbers. The receipt shows the same numbers as rows. */
function gapNotes(r: DependencyRiskReport): string[] {
  const { affectedCoreGapPackages: both, supplementaryGapPackages: extra } = countsOf(r);
  return [
    both && `${plural(both, "package")} that ${both === 1 ? "needs review also has" : "need review also have"} unfinished checks.`,
    extra && `Extra evidence could not be retrieved for ${plural(extra, "package")}. This does not change any verdict.`,
  ].filter(note => typeof note === "string");
}

/** What the headline does not say. Show these beside it, whatever the headline is. */
export const outcomeNotes = (r: DependencyRiskReport): string[] => [...coverageNotes(r), ...gapNotes(r)];

export function coverageNotes(r: DependencyRiskReport): string[] {
  const o = outcomeOf(r);
  const notes: string[] = [];
  if (o.belowThreshold && (o.state === "known_advisories" || o.state === "suspicious_changes"))
    notes.push(`${o.belowThreshold} more ${o.belowThreshold === 1 ? "package" : "packages"} changed below the alert threshold.`);
  if (hasOpenGaps(r, o) && o.state !== "partial") notes.push(partialText(o) + ".");
  if (o.advisoryChecks === "disabled") notes.push("Advisory checks were unavailable in this reconstruction.");
  return notes;
}
