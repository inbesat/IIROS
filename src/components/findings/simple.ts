import type { DependencyRiskReport, PackageFinding, Signal } from "../../lib/schemas/scan.ts";
import { groups, headline, noKnownAdvisories, plural, signalsByWeight } from "./view.ts";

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
    GREY_INCOMPLETE: "Not fully checked", GREEN_NO_SIGNALS: "Nothing found" }[p.verdict];
}

export function simpleHeadline(r: DependencyRiskReport): string {
  const { knownAdvisoryPackages: known, suspiciousReleases: unusual } = r.summary;
  const look = unusual === 1 ? "needs a closer look" : "need a closer look";
  if (known) return (known === 1 ? "1 package has a known security problem" : `${known} packages have known security problems`) +
    (unusual ? `, and ${unusual} more ${look}` : "");
  if (unusual) return `${plural(unusual, "package")} ${look}`;
  if (!r.packages.length && r.incompleteReasons.length) return "We could not check this project";
  switch (headline(r)) {
    case "No dependencies found": return "No packages found to check";
    case "No known advisories found": return "No known security problems found";
    case "No releases reached the alert threshold": return "Nothing found in the checks we ran";
    default: return "Nothing found so far, but some checks did not finish";
  }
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

/** Cards for packages with something to say, then the two groups that only need a line. Most urgent first. */
export function simpleGroups(packages: PackageFinding[]) {
  const sorted = groups(packages).flatMap(g => g.packages);
  const quiet = sorted.filter(p => p.verdict === "GREEN_NO_SIGNALS");
  const unfinished = sorted.filter(p => p.verdict === "GREY_INCOMPLETE" && !p.behavioralSignals.length);
  return { cards: sorted.filter(p => !quiet.includes(p) && !unfinished.includes(p)), unfinished, quiet };
}
