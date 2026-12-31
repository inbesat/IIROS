// Runs both offline replays and the 20 frozen comparison releases. See eval/README.md.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { detection } from "../src/lib/agent/detection.ts";
import { scan, type Detection } from "../src/lib/agent/pipeline.ts";
import { createSession, type Session } from "../src/lib/mcp/client.ts";
import { createContext } from "../src/lib/mcp/context.ts";
import { containsSecret } from "../src/lib/mcp/io.ts";
import type { AdvisoryCheck, ReleaseEvidence } from "../src/lib/schemas/ports.ts";
import { DependencyRiskReport, type PackageFinding, type ScanRequest } from "../src/lib/schemas/scan.ts";
import { createRecorder } from "./recorder.ts";
import { maskEmails, outcomeOf, recheck, summarize, type CaseResult, type Review } from "./summary.ts";
import type { FrozenCase } from "./versions.ts";

const TIMEOUT = 45000; // Keep the original comparison deadline. Interactive scans now allow 60 seconds.
type Transport = { get: typeof fetch; open?: () => Session };
type Evidence = { name: string; evidence: ReleaseEvidence; check: AdvisoryCheck };
type SavedCase = CaseResult & Pick<PackageFinding, "verdict" | "behavioralSignals" | "couldNotCheck"> & { version: string };
type Run = { label: string; reason: string | null; cases: SavedCase[]; summary: ReturnType<typeof summarize> };
type Results = { reviews: Review[]; runs: Run[] };

const file = (name: string) => new URL(name, import.meta.url);
const load = (name: string) => JSON.parse(readFileSync(file(name), "utf8"));
const save = (name: string, value: unknown) => {
  const text = JSON.stringify(value, null, 2) + "\n";
  if (containsSecret(text)) throw Error("Refusing to save a configured secret");
  writeFileSync(file(name), text);
};
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const say = (line: string) => process.stdout.write(line + "\n");

async function runScan(input: ScanRequest, transport: Transport, offline: boolean) {
  let captured: { evidence?: ReleaseEvidence; check?: AdvisoryCheck } = {};
  const ports: Detection = { ...detection,
    async inspectRelease(d, ctx) { return captured.evidence = await detection.inspectRelease(d, ctx); },
    async checkAdvisories(d, ctx) {
      const checks = await detection.checkAdvisories(d, ctx);
      captured = { check: Object.values(checks)[0] };
      return checks;
    },
  };
  const start = performance.now();
  const scope = createContext(AbortSignal.timeout(TIMEOUT), () => {}, offline, { ...transport, softMs: TIMEOUT * 0.75 });
  try {
    const report = DependencyRiskReport.parse(await scan(input, scope, ports));
    return { report, captured, durationMs: Math.round(performance.now() - start) };
  } finally {
    await scope.close();
  }
}

/** Everything except the parts that are new on every scan. */
const stable = (report: DependencyRiskReport) => ({ ...report, scanId: null, scannedAt: null });

function inputFor({ ecosystem, name, version }: FrozenCase): ScanRequest {
  const options = { maxForensicPackages: 1, maxInvestigations: 0 };
  return ecosystem === "npm"
    ? { inputType: "manifest_text", manifestFilename: "package.json", manifestContent: JSON.stringify({ dependencies: { [name]: version } }), options }
    : { inputType: "manifest_text", manifestFilename: "requirements.txt", manifestContent: `${name}==${version}\n`, options };
}

async function replays() {
  let attempts = 0;
  const blocked: Transport = {
    get: async () => { attempts++; throw Error("offline"); },
    open: () => { attempts++; throw Error("offline"); },
  };
  const original = globalThis.fetch;
  globalThis.fetch = blocked.get;
  try {
    const input: ScanRequest = { inputType: "preset", presetId: "preset-axios-replay" };
    const [first, second] = [await runScan(input, blocked, true), await runScan(input, blocked, true)];
    return { networkAttempts: attempts, repeatable: isDeepStrictEqual(stable(first.report), stable(second.report)),
      cases: first.report.packages.map(p => ({ name: `${p.name}@${p.currentVersion}`, outcome: outcomeOf(p.verdict),
        verdict: p.verdict, score: p.takeoverRiskScore, behavioralSignals: p.behavioralSignals,
        couldNotCheck: p.couldNotCheck, action: p.remediation.action })) };
  } finally {
    globalThis.fetch = original;
  }
}

async function comparison(frozen: FrozenCase) {
  const recorder = createRecorder(fetch, createSession);
  const { report, captured, durationMs } = await runScan(inputFor(frozen), recorder.live, false);
  const again = await runScan(inputFor(frozen), recorder.replay, false);
  const p = report.packages[0];
  if (report.packages.length !== 1 || p.name !== frozen.name || p.currentVersion !== frozen.version ||
      !captured.evidence || !captured.check) throw Error(frozen.name + ": the scan did not cover the frozen version");
  return {
    evidence: { name: frozen.name, evidence: captured.evidence, check: captured.check } satisfies Evidence,
    result: { name: frozen.name, version: frozen.version, ecosystem: frozen.ecosystem, publishedAt: frozen.publishedAt,
      outcome: outcomeOf(p.verdict), verdict: p.verdict, score: p.takeoverRiskScore, durationMs,
      knownMalware: p.vulnerabilities.some(v => [v.id, ...v.aliases].some(id => id.startsWith("MAL-"))),
      advisoryCoverage: captured.check.coverage, vulnerabilities: p.vulnerabilities, behavioralSignals: p.behavioralSignals,
      couldNotCheck: p.couldNotCheck, incompleteReasons: report.incompleteReasons, action: p.remediation.action,
      repeatable: isDeepStrictEqual(stable(report), stable(again.report)) },
  };
}

/** Offline. Scores the saved evidence of every run again, or of one run, and recounts with any human reviews. Writes nothing. */
function check(only?: string) {
  const results: Results = load("results.json");
  const runs = results.runs.filter(run => !only || run.label === only);
  if (!runs.length) throw Error("No saved run has that name");
  const evidence: Record<string, Evidence[]> = load("evidence.json");
  let total = 0;
  let same = 0;
  for (const run of runs) {
    const different = recheck(run.cases, evidence[run.label] ?? [], detection);
    const { completed, incomplete, flagged } = summarize(run.cases, results.reviews);
    const recounted = completed === run.summary.completed && incomplete === run.summary.incomplete && flagged === run.summary.flagged;
    total += run.cases.length;
    same += run.cases.length - different.length;
    say(`${run.label}: ${run.cases.length - different.length} of ${run.cases.length} the same. ${completed} completed, ${incomplete} incomplete, ${flagged} flagged.` +
      (different.length ? " Different: " + different.join("; ") : "") + (recounted ? "" : " The saved totals do not add up."));
    if (different.length || !recounted) process.exitCode = 1;
  }
  say(`${same} of ${total} saved observations give the same verdict, score, signals, gaps and advisory coverage.`);
  if (runs.length === 1) say(JSON.stringify(summarize(runs[0].cases, results.reviews), null, 2));
}

async function main(label: string, reason: string | null) {
  const results: Results = existsSync(file("results.json")) ? load("results.json") : { reviews: [], runs: [] };
  const evidence: Record<string, Evidence[]> = existsSync(file("evidence.json")) ? load("evidence.json") : {};
  if (results.runs.some(r => r.label === label)) throw Error(`A run named "${label}" is saved and is never replaced. Use --label and --reason.`);
  if (results.runs.length && !reason) throw Error("A later run needs --reason");
  if (!process.env.PRODUCK_API_KEY?.trim()) throw Error("PRODUCK_API_KEY is missing, so advisory results would not be real");
  const frozenText = readFileSync(file("versions.json"), "utf8");
  const frozen: FrozenCase[] = JSON.parse(frozenText).cases;
  const mask = maskEmails();
  const startedAt = new Date().toISOString();
  const replay = await replays();
  const cases = [];
  const saved: Evidence[] = [];
  // One at a time, so the durations do not affect each other.
  for (const item of frozen) {
    const { result, evidence: e } = await comparison(item);
    cases.push(mask(result));
    saved.push(mask(e));
    say(`${result.outcome.padEnd(16)} ${String(result.score).padStart(3)} ${String(result.durationMs).padStart(6)} ms  ${item.name}@${item.version}`);
  }
  const run = { label, reason, startedAt, testedCommit: git("rev-parse", "HEAD"),
    detectionCodeChangedSinceCommit: git("status", "--porcelain", "--", "src", "fixtures", "package-lock.json") !== "",
    node: process.version, frozenVersionsSha256: createHash("sha256").update(frozenText.replaceAll("\r\n", "\n")).digest("hex"),
    summary: summarize(cases, results.reviews), replays: mask(replay), cases };
  save("results.json", { ...results, runs: [...results.runs, run] });
  save("evidence.json", { ...evidence, [label]: saved });
  say(JSON.stringify(run.summary, null, 2));
  for (const c of replay.cases) say(`replay ${c.name}: ${c.outcome}, score ${c.score}`);
}

const { values } = parseArgs({ options: { check: { type: "boolean" }, run: { type: "string" }, label: { type: "string", default: "initial" }, reason: { type: "string" } } });
if (values.check) check(values.run);
else await main(values.label, values.reason ?? null);
