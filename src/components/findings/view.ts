import { advisoriesDisabled, countsOf, hasChanges, outcomeHeadline, plural } from "../../lib/report/outcome.ts";
import type { DependencyRiskReport, PackageFinding, Signal } from "../../lib/schemas/scan.ts";

export { plural };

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
    case "GREEN_NO_SIGNALS": return hasChanges(p) ? "Below alert threshold" : "No signals found";
  }
}

export function scoreLabel(p: PackageFinding): string | null {
  if (p.verdict === "GREY_INCOMPLETE")
    return p.takeoverRiskScore ? `Partial score ${p.takeoverRiskScore} of 100` : "No score: checks incomplete";
  return p.takeoverRiskScore ? `Triage score ${p.takeoverRiskScore} of 100` : null;
}

const noRecord = /^[A-Z_]+: release metadata unavailable$/;
const plainGaps: Record<string, string> = {
  "Deep review limit reached": "Release history not compared. This scan had reached its limit for comparisons.",
  "Scan budget exhausted": "Release history not compared. The scan reached its call or time limit.",
  "Advisory lookup unavailable (budget)": "Known advisories not checked. The scan reached its call or time limit.",
  "Exact version unknown": "No exact version, so it could not be looked up.",
};

function gapText(gap: string): string {
  const [, code, rest] = /^([A-Z]+(?:_[A-Z]+)+): (.+)$/.exec(gap) ?? [];
  if (code) return (signalNames[code as Signal["signalId"]] ?? "Release check") + ": " + rest;
  return plainGaps[gap] ?? gap;
}

/** Without a release record every release check fails for one reason, so the reader sees that reason once. */
export function gapList(p: PackageFinding): string[] {
  const rest = p.couldNotCheck.filter(gap => !noRecord.test(gap));
  return [...new Set((rest.length ? rest : p.couldNotCheck.length ? ["Release metadata unavailable"] : []).map(gapText))];
}

/** The gap that explains most: advisories first, then a reason in words, then a single check. */
export function mainGap(p: PackageFinding): string {
  const coded = /^[A-Z]+(?:_[A-Z]+)+: /;
  const gap = p.couldNotCheck.find(g => /advisor/i.test(g)) ?? p.couldNotCheck.find(g => !coded.test(g));
  return gap ? gapText(gap) : gapList(p)[0] ?? "Some checks did not finish.";
}

/** True only when the advisory lookup finished and found nothing. */
export function noKnownAdvisories(p: PackageFinding): boolean {
  return !p.vulnerabilities.length && p.checksRun.includes("Advisories") && !p.couldNotCheck.some(g => /advisor/i.test(g));
}

export function coverageLabel(p: PackageFinding): string {
  const state = { full: advisoriesDisabled(p) ? "Release checks completed" : "Core checks completed", limited: "Partly checked", failed: "Not checked" }[p.checkCoverage];
  const gaps = gapList(p).length;
  return gaps ? `${state}, ${plural(gaps, "gap")}` : state;
}

/** The lockfile names another version, so this one is only what the project asks for. */
export const contradicted = (p: PackageFinding) => p.couldNotCheck.some(gap => gap.startsWith("Version conflict"));

export function versionLabel(p: PackageFinding): string {
  if (contradicted(p)) return (p.declaration ?? p.currentVersion ?? p.declaredRange ?? "No exact version") + " (declared, not in the lockfile)";
  if (p.currentVersion && p.versionSource === "lock") {
    const declared = p.declaration ?? p.declaredRange;
    if (declared && declared !== p.currentVersion) return p.currentVersion + " (locked) · " + declared;
  }
  if (p.declaration) return p.currentVersion ? p.declaration : p.declaration + " (no exact version)";
  if (p.currentVersion !== null) return p.currentVersion;
  return p.declaredRange === null ? "No exact version" : `${p.declaredRange} (range, no exact version)`;
}

export function signalsByWeight(p: PackageFinding): Signal[] {
  return [...p.behavioralSignals].sort((a, b) => b.weight - a.weight);
}

export function topSignal(p: PackageFinding): Signal | undefined {
  return signalsByWeight(p)[0];
}

const cleared = (p: PackageFinding) => p.verdict === "GREY_INCOMPLETE" && noKnownAdvisories(p);
const always = () => true;
const sections: { label: string; verdicts: Verdict[]; when: (p: PackageFinding) => boolean }[] = [
  { label: "Needs review", verdicts: ["RED_KNOWN_ADVISORY", "ORANGE_SUSPICIOUS_RELEASE"], when: always },
  { label: "Incomplete", verdicts: ["GREY_INCOMPLETE"], when: p => !cleared(p) },
  { label: "No known advisories, release check incomplete", verdicts: ["GREY_INCOMPLETE"], when: cleared },
  { label: "Changes below threshold", verdicts: ["GREEN_NO_SIGNALS"], when: hasChanges },
  { label: "No signals in completed checks", verdicts: ["GREEN_NO_SIGNALS"], when: p => !hasChanges(p) },
];

export function groups(packages: PackageFinding[]) {
  return sections.map(({ label, verdicts, when }) => ({
    label,
    packages: packages.filter(p => verdicts.includes(p.verdict) && when(p)).sort((a, b) =>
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

export const headline = outcomeHeadline;

export function summaryText(r: DependencyRiskReport): string {
  if (r.isReplay || !r.target.coverage || !r.packages.length) return r.summary.brief;
  const counts = countsOf(r);
  const text = `${counts.checkedReleases} of ${plural(counts.resolvedReleases, "resolved release")} checked for known advisories. ` +
    `Release history compared for ${counts.comparedReleases}.`;
  const open = counts.incompletePackages;
  return text + (open ? ` ${plural(open, "package")} ${open === 1 ? "has" : "have"} no final verdict because some checks did not finish.` : "");
}

/** Says what was counted. An entry is one line of the result, so one release can have several. */
export function countsText(r: DependencyRiskReport): string {
  const c = countsOf(r);
  const [entry, unresolved] = [(n: number) => `${n} dependency ${n === 1 ? "entry" : "entries"}`, c.unresolvedEntries];
  const advisories = c.advisoryMatches ? `, ${c.advisoryMatches} advisory ${c.advisoryMatches === 1 ? "match" : "matches"}` : "";
  return `${plural(c.uniquePackages, "unique package")}, ${plural(c.resolvedReleases, "resolved release")}, ${entry(c.entries)}` +
    (unresolved ? `, ${unresolved} without an exact version` : "") + advisories + ".";
}

export function reasonText(reason: string): string {
  const [, kind, digits] = /^(.+): (\d+)$/.exec(reason) ?? [];
  const count = Number(digits);
  const entries = `${count} ${count === 1 ? "entry" : "entries"}`;
  switch (kind ?? reason) {
    case "Entries without deep review": return "Release history not compared for " + entries;
    case "Missing essential checks": return "No final verdict for " + entries;
    case "unsupported entries": return `${entries} ${count === 1 ? "does" : "do"} not come from a public registry`;
    case "invalid entries": return entries + " could not be read";
    case "truncated entries": return entries + " over the limit of 500";
    case "Attempt budget exhausted": return "The scan reached its call limit";
    case "Scan time budget exhausted": return "The scan reached its time limit";
    default: return reason;
  }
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
