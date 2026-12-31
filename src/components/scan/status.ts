import type { ProduckTraceExport } from "../../lib/schemas/scan.ts";
import type { ScanState } from "./scanner-store.ts";

export function statusText(s: ScanState): string {
  const outcome = s.report ? "The report below has no trace." : "No report was produced.";
  switch (s.status) {
    case "connecting": return "Starting";
    case "running": {
      if (s.report) return "Report ready. Preparing the trace.";
      const phase = s.events.findLast(e => e.type === "phase_update")?.payload;
      return phase ? `${phase.label}: ${phase.detail}` : "Running";
    }
    case "complete": return s.report!.incompleteReasons.length ? "Finished with gaps. See why under What was covered." : "Finished";
    case "fatal": return `${s.message} ${outcome}`;
    case "stopped": return `Stopped. ${outcome}`;
    case "limited": return "Too many scans right now. Wait a minute, then try again.";
    case "unreachable": return `The scanner could not be reached. ${outcome}`;
    case "broken": return `The connection ended early or sent data that could not be read. ${outcome}`;
    default: return s.message;
  }
}

export function traceFilename(trace: ProduckTraceExport, replay: boolean): string {
  return `phantomsbom-${replay ? "replay-" : ""}trace-${trace.scanId}.json`;
}
