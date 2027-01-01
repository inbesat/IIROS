import type { DependencyRiskReport, PackageFinding, Signal } from "../../lib/schemas/scan.ts";
import { countsOf, hasChanges, hasOpenGaps, outcomeOf, uniquePackages } from "../../lib/report/outcome.ts";
import { groups, noKnownAdvisories, plural, signalsByWeight } from "./view.ts";

/** Fixed sentences for readers who do not work with packages. They restate the report and add no judgement. */
const changes: Record<Signal["signalId"], string> = {
  LOST_TRUSTED_PUBLISHING: "Earlier releases came with proof of where they were built. This one does not.",
  NEW_YOUNG_DEPENDENCY: "It now brings in another package that first appeared less than a week before.",
  PUBLISHER_CHANGED: "The name or email address behind this release is different from before.",
  NEW_INSTALL_SCRIPT: "Installing it now runs a script that the previous release did not run.",
  NO_MATCHING_SOURCE: "Earlier releases could be matched to their public source code. This one could not.",
  DORMANT_AWAKENING: "It came out after more than a year without any release.",
  PATCH_BURST: "Three or more releases came out within 24 hours, which had not happened before.",
};

export function simpleLabel(p: PackageFinding): string {
  return { RED_KNOWN_ADVISORY: "Known security problem", ORANGE_SUSPICIOUS_RELEASE: "Needs a closer look",
    GREY_INCOMPLETE: "Not fully checked", GREEN_NO_SIGNALS: hasChanges(p) ? "Small change noticed" : "No warning signs in finished checks" }[p.verdict];
}

const partial = (leftOut: boolean) => "Partial results: " + (leftOut ? "some packages could not be checked" : "some checks did not finish");

export function simpleHeadline(r: DependencyRiskReport): string {
  const o = outcomeOf(r);
  const known = uniquePackages(r.packages.filter(p => p.verdict === "RED_KNOWN_ADVISORY"));
  // One package can have a version in each group. It counts once.
  const unusual = countsOf(r).affectedPackages - known;
  const look = unusual === 1 ? "needs a closer look" : "need a closer look";
  switch (o.state) {
    case "known_advisories": return (known === 1 ? "1 package has a known security problem" : `${known} packages have known security problems`) +
      (unusual ? `, and ${unusual} more ${look}` : "");
    case "suspicious_changes": return `${plural(unusual, "package")} ${look}`;
    case "below_threshold": return o.belowThreshold === 1 ? "We noticed a small change, below our alert level" : "We noticed small changes, below our alert level";
    case "no_signals": return "No warning signs in the checks we finished";
    case "no_advisories": return "No known security problems in the releases we checked";
    case "partial": return partial(o.leftOut);
    case "insufficient": return r.packages.length ? "We could not check enough to tell" : "We could not check this project";
    case "empty": return "No packages found to check";
  }
}

/** The same notes as the Developer view, in plainer words. */
export function simpleNotes(r: DependencyRiskReport): string[] {
  const { affectedCoreGapPackages: both, supplementaryGapPackages: extra } = countsOf(r);
  return [...simpleCoverageNotes(r),
    ...(both ? [`${plural(both, "package")} that ${both === 1 ? "needs attention also has" : "need attention also have"} unfinished checks.`] : []),
    ...(extra ? [`Extra details could not be fetched for ${plural(extra, "package")}. This does not change the result.`] : [])];
}

export function simpleCoverageNotes(r: DependencyRiskReport): string[] {
  const o = outcomeOf(r);
  const flagged = o.state === "known_advisories" || o.state === "suspicious_changes";
  return [
    flagged && o.belowThreshold && `${o.belowThreshold} more ${o.belowThreshold === 1 ? "package has a small change" : "packages have small changes"}, below our alert level.`,
    hasOpenGaps(r, o) && o.state !== "partial" && partial(o.leftOut) + ".",
    o.advisoryChecks === "disabled" && "This replay did not look up known security problems.",
  ].filter(note => typeof note === "string");
}

const malicious = (p: PackageFinding) => p.vulnerabilities.some(v => [v.id, ...v.aliases].some(id => id.startsWith("MAL-")));

function knownProblem(p: PackageFinding): string {
  const count = p.vulnerabilities.length;
  if (malicious(p)) return "This version has been publicly reported as malicious.";
  const worst = (["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const).find(s => p.vulnerabilities.some(v => v.severity === s))?.toLowerCase();
  const text = `This version has ${count} publicly reported security ${count === 1 ? "problem" : "problems"}`;
  if (!worst) return `${text}. The report does not say how serious ${count === 1 ? "it is" : "they are"}.`;
  return count === 1 ? `${text}, rated ${worst}.` : `${text}. The most serious is rated ${worst}.`;
}

function advice({ verdict, remediation: { action, recommendedVersion: version } }: PackageFinding): string {
  if (verdict === "RED_KNOWN_ADVISORY") return version
    ? `Ask a developer to move to version ${version}, which is listed as fixed, and test the project. We did not check that version.`
    : "Ask a developer whether the project uses the affected part, and whether a fixed version is available.";
  return action === "REVIEW_PREVIOUS" && version
    ? `Wait before installing it. Ask a developer to compare it with version ${version}.`
    : "Wait before installing it, and ask a developer to look at the details.";
}

export function simpleCard(p: PackageFinding): { found: string[]; why: string; action: string } {
  const found = signalsByWeight(p).map(s => changes[s.signalId]);
  if (p.vulnerabilities.length) found.unshift(knownProblem(p));
  if (malicious(p)) return { found,
    why: "Malicious code can steal passwords and keys from any computer that installs it.",
    action: "Do not install it. If it is already installed, ask a developer to remove it and replace any passwords and keys that computer could reach." };
  const why = p.verdict === "RED_KNOWN_ADVISORY"
    ? "Attackers can read about reported problems too. Whether this one affects you depends on how your project uses the package."
    : p.verdict === "GREY_INCOMPLETE" ? "We noticed this, but too many checks are missing, so it is not enough to decide."
    : "Changes like these can be normal. They also happen when someone takes over a package, so a person should look.";
  return { found, why, action: advice(p) };
}

export function simpleGap(p: PackageFinding): string {
  if (p.currentVersion === null) return "The project does not name an exact version, so we could not look it up.";
  if (p.couldNotCheck.some(g => /advisor/i.test(g))) return "The search for known security problems did not finish.";
  const start = noKnownAdvisories(p) ? "No known security problem. " : "";
  return start + (p.couldNotCheck.some(g => /fewer than two/.test(g)) ? "There were too few earlier releases to compare it with."
    : "Some checks of this release did not finish.");
}

/** Cards for packages with something to say, then the groups that only need a line. Most urgent first. */
export function simpleGroups(packages: PackageFinding[]) {
  const sorted = groups(packages).flatMap(g => g.packages);
  const small = sorted.filter(p => p.verdict === "GREEN_NO_SIGNALS" && hasChanges(p));
  const quiet = sorted.filter(p => p.verdict === "GREEN_NO_SIGNALS" && !hasChanges(p));
  const unfinished = sorted.filter(p => p.verdict === "GREY_INCOMPLETE" && !p.behavioralSignals.length);
  return { cards: sorted.filter(p => !quiet.includes(p) && !small.includes(p) && !unfinished.includes(p)), unfinished, small, quiet };
}
