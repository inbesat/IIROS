import { packageKey } from "../src/lib/schemas/ports.ts";
import type {
  Dependency, DetectionPorts, Failure, ReviewPorts, ScanContext,
} from "../src/lib/schemas/ports.ts";
import { loadSample } from "./index.ts";

const denied: Failure = { ok: false, reason: "denied", message: "Disabled in SAMPLE mode" };
export function fakeContext(signal = new AbortController().signal, emit: ScanContext["emit"] = () => {}): ScanContext {
  const disabled = async () => {
    signal.throwIfAborted();
    return denied;
  };
  return { signal, emit, readMetadata: disabled, callDiscovered: disabled };
}

export const fakeReview: ReviewPorts = {
  async investigate(_, ctx) { ctx.signal.throwIfAborted(); return denied; },
  async preview(_, ctx) { ctx.signal.throwIfAborted(); return denied; },
  async approve(_, ctx) { ctx.signal.throwIfAborted(); return denied; },
};

// Deliberately ignores user input. No parser, scoring engine or live provider.
export const fakeDetection: DetectionPorts = {
  async parseInput(_, ctx) {
    ctx.signal.throwIfAborted();
    const dependencies = loadSample("incomplete").report.packages.map((p): Dependency => ({
      ecosystem: p.ecosystem, name: p.name, version: p.currentVersion, declaredRange: p.declaredRange,
      sourceFile: "package.json", isDirect: true, versionSource: p.versionSource,
    }));
    return { dependencies, skipped: { invalid: 0, unsupported: 0, truncated: 0 } };
  },
  loadPreset(id) {
    if (id === "preset-axios-replay") return { inputType: "replay", cases: [] };
    return { inputType: "manifest_text", manifestFilename: "package.json",
      manifestContent: JSON.stringify({ dependencies: { "phantom-demo": "^1.0.0" } }) };
  },
  async checkAdvisories(dependencies, ctx) {
    ctx.signal.throwIfAborted();
    return Object.fromEntries(dependencies.map(d => [packageKey(d), {
      advisories: [], coverage: "failed", couldNotCheck: [denied.message],
    }]));
  },
  async inspectRelease(dependency, ctx) {
    ctx.signal.throwIfAborted();
    const [sample] = loadSample("incomplete").report.packages;
    return { dependency, release: null, baseline: [], repoMetadata: sample.repoMetadata,
      couldNotCheck: [denied.message] };
  },
  scoreRelease(evidence) { return { signals: [], score: 0, missingChecks: evidence.couldNotCheck }; },
  suggestFix() { return loadSample("incomplete").report.packages[0].remediation; },
};
