import { isDeepStrictEqual } from "node:util";
import { finding, type Detection } from "../src/lib/agent/pipeline.ts";
import type { AdvisoryCheck, ReleaseEvidence } from "../src/lib/schemas/ports.ts";
import type { PackageFinding } from "../src/lib/schemas/scan.ts";

const OUTCOMES = {
  RED_KNOWN_ADVISORY: "known advisory", ORANGE_SUSPICIOUS_RELEASE: "flagged",
  GREEN_NO_SIGNALS: "below threshold", GREY_INCOMPLETE: "incomplete",
} as const;
const THRESHOLD = 40;

export type Outcome = (typeof OUTCOMES)[keyof typeof OUTCOMES];
export type CaseResult = { name: string; outcome: Outcome; durationMs: number; score: number; knownMalware: boolean };
/** Written by a person after looking at a flagged release. Never generated. */
export type Review = { name: string; reviewer: string; falseAlarm: boolean; reason: string };

export const outcomeOf = (verdict: PackageFinding["verdict"]): Outcome => OUTCOMES[verdict];

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return Math.round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2);
}

export function summarize(cases: CaseResult[], reviews: Review[]) {
  const count = (outcome: Outcome) => cases.filter(c => c.outcome === outcome).length;
  const completed = cases.filter(c => c.outcome !== "incomplete");
  const completedNormal = completed.filter(c => !c.knownMalware);
  const flags = completedNormal.filter(c => c.outcome === "flagged").map(c => c.name);
  return {
    total: cases.length, completed: completed.length, incomplete: count("incomplete"),
    knownAdvisory: count("known advisory"), flagged: count("flagged"), belowThreshold: count("below threshold"),
    potentialFalseAlarms: { count: flags.length, completedNormal: completedNormal.length,
      rate: completedNormal.length ? flags.length / completedNormal.length : null,
      ofAllCases: `${flags.length} of ${cases.length}`, names: flags },
    confirmedFalseAlarms: flags.filter(name => reviews.some(r => r.name === name && r.falseAlarm)),
    incompleteAtOrAboveThreshold: cases.filter(c => c.outcome === "incomplete" && c.score >= THRESHOLD).map(c => c.name),
    medianDurationMs: { value: median(completed.map(c => c.durationMs)), completedCases: completed.length },
  };
}

/** Replaces each address with a stable label. Equal addresses stay equal, so publisher comparisons still work. */
export function maskEmails() {
  const labels = new Map<string, string>();
  const label = (address: string) => {
    const key = address.toLowerCase();
    if (key.endsWith("@email.invalid")) return key;
    if (!labels.has(key)) labels.set(key, `person-${labels.size + 1}@email.invalid`);
    return labels.get(key)!;
  };
  return <T>(value: T): T => JSON.parse(JSON.stringify(value)
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z][\w-]*/gi, label));
}

/** Verdict and score from saved evidence, through the same code the app uses. */
export function rescore(evidence: ReleaseEvidence, check: AdvisoryCheck | null, ports: Detection) {
  const f = finding(ports, evidence, check, []);
  return { verdict: f.verdict, score: f.takeoverRiskScore, signals: f.behavioralSignals, couldNotCheck: f.couldNotCheck, advisoryCoverage: f.advisoryCoverage };
}

type SavedCase = { name: string; verdict: string; score: number; behavioralSignals: unknown; couldNotCheck: unknown; advisoryCoverage?: string };
type SavedEvidence = { name: string; evidence: ReleaseEvidence; check: AdvisoryCheck | null };

/** Names each saved case that today's code reads differently, with the fields that differ. */
export function recheck(cases: SavedCase[], saved: SavedEvidence[], ports: Detection): string[] {
  return cases.flatMap(c => {
    const e = saved.find(s => s.name === c.name);
    if (!e) return [c.name + ": no saved evidence"];
    const now = rescore(e.evidence, e.check, ports);
    const before = { verdict: c.verdict, score: c.score, signals: c.behavioralSignals, couldNotCheck: c.couldNotCheck, advisoryCoverage: c.advisoryCoverage };
    const fields = (Object.keys(before) as (keyof typeof before)[]).filter(field => !isDeepStrictEqual(now[field], before[field]));
    return fields.length ? [c.name + ": " + fields.join(", ")] : [];
  });
}
