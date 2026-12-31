import type { DependencyRiskReport, PackageFinding, Signal } from "../../lib/schemas/scan.ts";

type Verdict = PackageFinding["verdict"];

export const signalNames: Record<Signal["signalId"], string> = {
  LOST_TRUSTED_PUBLISHING: "Publishing method",
  NEW_YOUNG_DEPENDENCY: "Added dependency",
  PUBLISHER_CHANGED: "Publisher",
  NEW_INSTALL_SCRIPT: "Install script",
  NO_MATCHING_SOURCE: "Matching source",
  DORMANT_AWAKENING: "Time since last release",
  PATCH_BURST: "Release frequency",
};

export const actionNames: Record<PackageFinding["remediation"]["action"], string> = {
  UPGRADE: "Suggested upgrade, for review",
  REVIEW_PREVIOUS: "Compare with an earlier version, for review",
  AUDIT_BEFORE_MERGE: "Audit before merging, for review",
  NO_ACTION: "No change suggested",
};

export function verdictLabel(p: PackageFinding): string {
  switch (p.verdict) {
    case "RED_KNOWN_ADVISORY": return "Known advisory";
    case "ORANGE_SUSPICIOUS_RELEASE": return "Suspicious release";
    case "GREY_INCOMPLETE": return "Incomplete";
    case "GREEN_NO_SIGNALS": return p.takeoverRiskScore > 0 ? "Below alert threshold" : "No signals found";
  }
}

export function scoreLabel(p: PackageFinding): string | null {
  if (p.verdict === "GREY_INCOMPLETE")
    return p.takeoverRiskScore ? `Partial score ${p.takeoverRiskScore} of 100` : "No score: checks incomplete";
  return p.takeoverRiskScore ? `Triage score ${p.takeoverRiskScore} of 100` : null;
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function coverageLabel(p: PackageFinding): string {
  const state = { full: "Checks completed", limited: "Limited checks", failed: "Checks failed" }[p.checkCoverage];
  return p.couldNotCheck.length ? `${state}, ${plural(p.couldNotCheck.length, "gap")}` : state;
}

export function versionLabel(p: PackageFinding): string {
  if (p.declaration) return p.declaration;
  if (p.currentVersion !== null) return p.currentVersion;
  return p.declaredRange === null ? "No exact version" : `${p.declaredRange} (range, no exact version)`;
}

export function signalsByWeight(p: PackageFinding): Signal[] {
  return [...p.behavioralSignals].sort((a, b) => b.weight - a.weight);
}

export function topSignal(p: PackageFinding): Signal | undefined {
  return signalsByWeight(p)[0];
}

const sections: { label: string; verdicts: Verdict[] }[] = [
  { label: "Needs review", verdicts: ["RED_KNOWN_ADVISORY", "ORANGE_SUSPICIOUS_RELEASE"] },
  { label: "Incomplete", verdicts: ["GREY_INCOMPLETE"] },
  { label: "Below threshold", verdicts: ["GREEN_NO_SIGNALS"] },
];

export function groups(packages: PackageFinding[]) {
  return sections.map(({ label, verdicts }) => ({
    label,
    packages: packages.filter(p => verdicts.includes(p.verdict)).sort((a, b) =>
      verdicts.indexOf(a.verdict) - verdicts.indexOf(b.verdict) ||
      b.takeoverRiskScore - a.takeoverRiskScore || a.name.localeCompare(b.name)),
  })).filter(group => group.packages.length > 0);
}

// Width, height and depth of the smallest near-cube that fits every block.
export function blockGrid(count: number): [number, number, number] {
  const width = Math.max(1, Math.ceil(Math.cbrt(count)));
  const depth = Math.max(1, Math.ceil(Math.sqrt(count / width)));
  return [width, Math.max(1, Math.ceil(count / (width * depth))), depth];
}

export function headline(r: DependencyRiskReport): string {
  const flagged = r.summary.knownAdvisoryPackages + r.summary.suspiciousReleases;
  if (flagged) return `${plural(flagged, "package")} ${flagged === 1 ? "needs" : "need"} review`;
  if (!r.target.totalDependenciesScanned && !r.incompleteReasons.length) return "No dependencies found";
  const gaps = r.incompleteReasons.length > 0 || r.target.notChecked > 0 ||
    r.packages.length < r.target.totalDependenciesScanned || r.packages.some(p => p.checkCoverage !== "full");
  return gaps ? "No alerts, but the review is incomplete" : "No releases reached the alert threshold";
}

// The drawer covers the page banner, so it repeats this label.
export function modeLabel(sample: boolean, isReplay: boolean): string {
  return [sample && "SAMPLE", isReplay && "REPLAY"].filter(Boolean).join(", ");
}

export function safeLink(value: string | null): { href: string; host: string } | null {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  return { href: url.href, host: url.host };
}

/** Reads a list of "name <email>" entries and drops the addresses. */
export function publisherNames(value: string): string[] {
  const names = value.replace(/\s*<[^<>]*@[^<>]*>/g, "").replace(/[^\s<>,]+@[^\s<>,]+/g, "Email address hidden")
    .split(",").map(name => name.trim()).filter(Boolean);
  if (!names.length && value.trim()) return ["Name not recorded"];
  return [...new Set(names)];
}

/** The before and after values to display, or a sentence when only the address changed. */
export function changeValues(s: Signal): { before: string; after: string } | string {
  if (s.signalId !== "PUBLISHER_CHANGED") return s;
  const [before, after] = [publisherNames(s.before), publisherNames(s.after)];
  if (s.after.includes("@") && after.every(name => before.includes(name))) return "Same name, different email address";
  return { before: before.join(", "), after: after.join(", ") };
}

// Replay marks intentional skips and dated sources inside checksRun. The strings come from the scan API guide.
export function splitChecks(checksRun: string[]) {
  const result = { completed: [] as string[], cutoff: null as string | null, advisoriesOff: false,
    sources: [] as { text: string; url: string }[] };
  for (const check of checksRun) {
    const cutoff = check.match(/^REPLAY cutoff (\S+)$/)?.[1];
    const source = check.match(/^(.+) · (https?:\/\/\S+)$/);
    if (check === "Advisory checks disabled") result.advisoriesOff = true;
    else if (cutoff && !Number.isNaN(Date.parse(cutoff))) result.cutoff = cutoff;
    else if (source) result.sources.push({ text: source[1], url: source[2] });
    else result.completed.push(check);
  }
  return result;
}

// Package metadata can hide or reorder characters to imitate another name.
export function visibleText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g,
    c => `[U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}]`);
}

export function utcSeconds(instant: string): string {
  return new Date(instant).toISOString().slice(0, 19).replace("T", " ") + " UTC";
}

export function utc(instant: string): string {
  return new Date(instant).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}
