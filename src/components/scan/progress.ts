import type { ScanState } from "./scanner-store.ts";

// The pipeline reports stages 0 to 5. A running stage counts as half done, so the bar always moves forward.
// Each label starts where its stage starts running.
export const scanPhases = [
  { at: 0, label: "Starting" }, { at: 8, label: "Reading the manifest" }, { at: 25, label: "Finding sources" },
  { at: 41, label: "Checking versions" }, { at: 58, label: "Comparing releases" }, { at: 75, label: "Investigating" },
  { at: 91, label: "Writing the report" },
];

export function progressOf(s: Pick<ScanState, "report" | "status" | "events">): number {
  if (s.report) return 100;
  let best = s.status === "connecting" ? 3 : 6;
  for (const e of s.events) {
    if (e.type !== "phase_update") continue;
    const { stage, status } = e.payload;
    best = Math.max(best, ((stage + (status === "running" ? 0.5 : 1)) / 6) * 100);
  }
  return Math.min(98, best);
}
