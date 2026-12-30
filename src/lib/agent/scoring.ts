import type { Release, ReleaseEvidence, ScoreResult } from "../schemas/ports.ts";
import type { Signal } from "../schemas/scan.ts";

type SignalId = Signal["signalId"];
type Finding = Pick<Signal, "evidence" | "before" | "after">;
/** A finding fires, a string says why the check could not run, null means it ran and is clear. */
type Outcome = Finding | string | null;
type History = { release: Release; baseline: Release[] };

const HOUR = 3600000;
const DAY = 24 * HOUR;
const BASELINE_LIMIT = 10;
const ALERT_THRESHOLD = 40;
const INSTALL_HOOKS = ["preinstall", "install", "postinstall"];

export function isSuspicious(score: number): boolean {
  return score >= ALERT_THRESHOLD;
}

type Version = { parts: number[]; post: number; stable: boolean };

function parseVersion(text: string): Version | null {
  const match = /^(\d+(?:\.\d+)*)(?:\.post(\d+))?([^+]*)(?:\+.*)?$/.exec(text);
  if (!match) return null;
  return { parts: match[1].split(".").map(Number), post: match[2] ? Number(match[2]) : -1, stable: !match[3] };
}

function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
    const difference = (a.parts[i] ?? 0) - (b.parts[i] ?? 0);
    if (difference) return difference;
  }
  return a.post - b.post;
}

function time(date: string | null | undefined): number | null {
  const value = Date.parse(date ?? "");
  return Number.isNaN(value) ? null : value;
}

/** The nearest earlier stable releases on the same major line, newest version first. */
function selectBaseline(release: Release, candidates: Release[]): Release[] {
  const current = parseVersion(release.version);
  if (!current) return [];
  const published = time(release.publishedAt);
  const seen = new Set<string>();
  return candidates
    .flatMap(candidate => {
      const version = parseVersion(candidate.version);
      const date = time(candidate.publishedAt);
      if (!version?.stable || version.parts[0] !== current.parts[0] || compareVersions(version, current) >= 0 ||
          (date !== null && published !== null && date >= published) || seen.has(candidate.version)) return [];
      seen.add(candidate.version);
      return [{ candidate, version }];
    })
    .sort((a, b) => compareVersions(b.version, a.version))
    .slice(0, BASELINE_LIMIT)
    .map(entry => entry.candidate);
}

function either(a: boolean | null, b: boolean | null): boolean | null {
  if (a || b) return true;
  return a === false && b === false ? false : null;
}

const isProven = (r: Release) => either(r.trustedPublisher, r.provenance);

// A null gitHead alone does not say whether it was read, so absence needs a completed source check.
const isSourced = (r: Release) => (r.gitHead ? true : r.matchingSource);

/** Fires when at least two baseline releases had a property that this release lost. */
function lostProperty({ release, baseline }: History, has: (r: Release) => boolean | null,
  what: string): Outcome {
  const now = has(release);
  if (now) return null;
  if (baseline.length < 2) return "fewer than two earlier releases to compare";
  const states = baseline.map(has);
  const known = states.filter(s => s === true).length;
  const unknown = states.filter(s => s === null).length;
  if (known + unknown < 2) return null;
  if (known < 2) return `${what} unknown for ${unknown} earlier release(s)`;
  if (now === null) return `${what} unknown for this release`;
  return {
    evidence: `${known} of ${baseline.length} earlier releases had ${what}. This one does not.`,
    before: `${known} of ${baseline.length} releases`, after: "None",
  };
}

/** Dependency names missing from the previous release, or null when either list is unknown. */
function addedDependencies({ release, baseline: [previous] }: History): string[] | null {
  if (!release.dependencies) return null;
  const names = Object.keys(release.dependencies).sort();
  if (!names.length) return [];
  const old = previous?.dependencies;
  return old ? names.filter(name => !Object.hasOwn(old, name)) : null;
}

function youngDependency(history: History): Outcome {
  const added = addedDependencies(history);
  if (!added) return "dependency lists could not be compared";
  if (!added.length) return null;
  const published = time(history.release.publishedAt);
  if (published === null) return "publish time of this release unknown";
  const first = history.release.dependencyFirstPublishedAt;
  const ages = added.map(name => {
    const date = time(first[name]);
    return { name, age: date === null || date > published ? null : published - date };
  });
  const young = ages.filter(d => d.age !== null && d.age < 7 * DAY);
  if (young.length) return {
    evidence: "New dependency first published less than 7 days earlier: " +
      young.map(d => `${d.name} (${Math.floor(d.age! / HOUR)} hours)`).join(", ") + ".",
    before: "Not a dependency", after: young.map(d => d.name).join(", "),
  };
  const unknown = ages.filter(d => d.age === null).map(d => d.name);
  return unknown.length ? "first publish time unknown for " + unknown.join(", ") : null;
}

/** Reads "name <email>". Either half may be absent. */
function parsePublisher(text: string | null) {
  const match = /^([^<]*)(?:<([^>]*)>)?/.exec(text?.toLowerCase() ?? "");
  return { name: match?.[1].trim() || null, email: match?.[2]?.trim() || null };
}

function changedPublisher({ release, baseline }: History): Outcome {
  if (release.trustedPublisher) return null;
  const now = parsePublisher(release.publisher);
  const known = baseline.map(r => parsePublisher(r.publisher));
  const isNew = (part: "name" | "email") => {
    if (!now[part]) return null;
    if (known.some(p => p[part] === now[part])) return false;
    return known.length && known.every(p => p[part]) ? true : null;
  };
  const changed = either(isNew("name"), isNew("email"));
  if (changed === false) return null;
  if (changed === null) return "publisher name or email could not be compared";
  if (release.trustedPublisher === null) return "publisher changed, but trusted publishing is unknown";
  return {
    evidence: "The publisher name or email does not appear in " + baseline.length + " earlier release(s).",
    before: [...new Set(baseline.map(r => r.publisher))].join(", "), after: release.publisher!,
  };
}

function installScript(history: History): Outcome {
  const { release, baseline: [previous] } = history;
  const hooks = release.installHooks?.filter(h => INSTALL_HOOKS.includes(h)).sort();
  const old = previous?.installHooks;
  const newHooks = hooks?.length ? old && hooks.filter(h => !old.includes(h)) : hooks;

  const added = addedDependencies(history);
  const hooked = release.dependenciesWithInstallHooks;
  const newHooked = added?.length === 0 || hooked?.length === 0 ? [] :
    added && hooked && added.filter(name => hooked.includes(name));

  const found = [
    ...(newHooks ?? []).map(h => `${h} in this release`),
    ...(newHooked ?? []).map(name => `install script in new dependency ${name}`),
  ];
  if (found.length) return {
    evidence: "New since the previous release: " + found.join(", ") + ".",
    before: old ? old.toSorted().join(", ") || "None" : "Unknown", after: found.join(", "),
  };
  return newHooks && newHooked ? null : "install scripts could not be compared";
}

function dormantAwakening({ release, baseline }: History): Outcome {
  const published = time(release.publishedAt);
  if (published === null) return "publish time of this release unknown";
  if (!baseline.length) return "no earlier release to compare";
  const dates = baseline.map(r => time(r.publishedAt));
  const latest = Math.max(...dates.map(d => d ?? -Infinity));
  if (published - latest <= 365 * DAY) return null;
  if (dates.includes(null)) return "publish time unknown for an earlier release";
  return {
    evidence: `${Math.floor((published - latest) / DAY)} days passed since the previous release.`,
    before: new Date(latest).toISOString(), after: new Date(published).toISOString(),
  };
}

function patchBurst({ release, baseline }: History): Outcome {
  const published = time(release.publishedAt);
  if (published === null) return "publish time of this release unknown";
  if (!baseline.length) return "no earlier release to compare";
  const dates = baseline.map(r => time(r.publishedAt)).filter(d => d !== null).sort((a, b) => a - b);
  if (dates.some((d, i) => i >= 2 && d - dates[i - 2] <= DAY)) return null;
  const recent = dates.filter(d => published - d <= DAY).length;
  const unknown = baseline.length - dates.length;
  if (recent + unknown < 2) return null;
  if (unknown) return `publish time unknown for ${unknown} earlier release(s)`;
  return {
    evidence: `${recent + 1} releases were published within 24 hours. The earlier releases never did that.`,
    before: "Fewer than 3 in any 24 hours", after: `${recent + 1} in 24 hours`,
  };
}

const RULES: { id: SignalId; weight: number; check: (history: History) => Outcome }[] = [
  { id: "LOST_TRUSTED_PUBLISHING", weight: 40, check: h => lostProperty(h, isProven, "trusted publishing or provenance") },
  { id: "NEW_YOUNG_DEPENDENCY", weight: 30, check: youngDependency },
  { id: "PUBLISHER_CHANGED", weight: 25, check: changedPublisher },
  { id: "NEW_INSTALL_SCRIPT", weight: 25, check: installScript },
  { id: "NO_MATCHING_SOURCE", weight: 20, check: h => lostProperty(h, isSourced, "a gitHead or matching tag") },
  { id: "DORMANT_AWAKENING", weight: 15, check: dormantAwakening },
  { id: "PATCH_BURST", weight: 10, check: patchBurst },
];

/** Missing checks read "SIGNAL_ID: reason", followed by any gaps the reader reported. */
export function scoreRelease({ release, baseline, couldNotCheck }: ReleaseEvidence): ScoreResult {
  const history = release && { release, baseline: selectBaseline(release, baseline) };
  const signals: Signal[] = [];
  const missing: string[] = [];
  for (const { id, weight, check } of RULES) {
    const outcome = history ? check(history) : "release metadata unavailable";
    if (typeof outcome === "string") missing.push(id + ": " + outcome);
    else if (outcome) signals.push({ signalId: id, weight, sourceUrl: null, ...outcome });
  }
  const total = signals.reduce((sum, signal) => sum + signal.weight, 0);
  return { signals, score: Math.min(100, total), missingChecks: [...new Set([...missing, ...couldNotCheck])] };
}
