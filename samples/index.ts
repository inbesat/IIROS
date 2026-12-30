import report from "./report.json" with { type: "json" };
import events from "./events.json" with { type: "json" };
import partial from "./incomplete-report.json" with { type: "json" };
import partialEvents from "./incomplete-events.json" with { type: "json" };
import replay from "./replay-report.json" with { type: "json" };
import replayEvents from "./replay-events.json" with { type: "json" };
import mixed from "./mixed-report.json" with { type: "json" };
import mixedEvents from "./mixed-events.json" with { type: "json" };
import empty from "./empty-report.json" with { type: "json" };
import emptyEvents from "./empty-events.json" with { type: "json" };
import suspicious from "./replay-suspicious-report.json" with { type: "json" };
import suspiciousEvents from "./replay-suspicious-events.json" with { type: "json" };
import { DependencyRiskReport, ScanTranscript } from "../src/lib/schemas/scan.ts";

const fixtures = {
  complete: [report, events],
  incomplete: [partial, partialEvents],
  replay: [replay, replayEvents],
  mixed: [mixed, mixedEvents],
  empty: [empty, emptyEvents],
  "replay-suspicious": [suspicious, suspiciousEvents],
} as const;

export function loadSample(name: keyof typeof fixtures) {
  const [input, stream] = fixtures[name];
  return {
    mode: "SAMPLE" as const, alertsEnabled: false, exportEnabled: false,
    report: DependencyRiskReport.parse(input), events: ScanTranscript.parse(stream),
  };
}
