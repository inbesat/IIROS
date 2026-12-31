import { DependencyRiskReport, PackageFinding } from "../../src/lib/schemas/scan.ts";

// Test-only states that the shared samples do not cover yet. Never import these into the app.
const link = "https://example.com/sample";
const markup = "<img src=x onerror=alert(1)><script>alert(1)</script>";

type Input = Partial<PackageFinding>;
function finding(input: Input): PackageFinding {
  return PackageFinding.parse({
    name: "test-package", ecosystem: "npm", currentVersion: "2.0.0", declaredRange: null, versionSource: "lock",
    verdict: "GREEN_NO_SIGNALS", takeoverRiskScore: 0, vulnerabilities: [], behavioralSignals: [],
    repoMetadata: { repoUrl: null, lastReleaseDate: null, dormancyGapDays: null, latestAuthor: null,
      isArchived: null, maintainerCount: null },
    remediation: { action: "NO_ACTION", recommendedVersion: null, rationale: "TEST rationale", patchDiff: "" },
    checkCoverage: "full", couldNotCheck: [], checksRun: ["Release comparison"], ...input,
  });
}
type Signal = PackageFinding["behavioralSignals"][number];
function signal(signalId: Signal["signalId"], weight: number, before: string, after: string,
  sourceUrl: string | null = link): Signal {
  return { signalId, weight, before, after, sourceUrl, evidence: "TEST evidence for " + signalId };
}
const limited: Input = { checkCoverage: "limited", couldNotCheck: ["TEST gap one", "TEST gap two"] };

export const findings = {
  advisory: finding({
    name: "advisory-full", verdict: "RED_KNOWN_ADVISORY",
    vulnerabilities: [{ id: "TEST-2026-1", aliases: ["TEST-ALIAS-1"], severity: "HIGH", summary: "TEST advisory",
      fixedVersion: "2.0.1", referenceUrl: link }],
    remediation: { action: "UPGRADE", recommendedVersion: "2.0.1", rationale: "TEST upgrade",
      patchDiff: "-  \"advisory-full\": \"2.0.0\"\n+  \"advisory-full\": \"2.0.1\"" },
  }),
  advisoryLimited: finding({
    name: "advisory-limited", verdict: "RED_KNOWN_ADVISORY", takeoverRiskScore: 10, ...limited,
    vulnerabilities: [{ id: "TEST-2026-2", aliases: [], severity: "UNKNOWN", summary: markup,
      fixedVersion: null, referenceUrl: link }],
    behavioralSignals: [signal("PATCH_BURST", 10, "1 release per day", "4 releases per day")],
  }),
  suspicious: finding({
    name: "suspicious-65", verdict: "ORANGE_SUSPICIOUS_RELEASE", takeoverRiskScore: 65,
    behavioralSignals: [
      signal("PUBLISHER_CHANGED", 25, "", markup, null),
      signal("LOST_TRUSTED_PUBLISHING", 40, "Trusted publisher", "Personal token"),
    ],
    repoMetadata: { repoUrl: link, lastReleaseDate: "2026-03-01T00:00:00Z", dormancyGapDays: 12,
      latestAuthor: "test-author", isArchived: true, maintainerCount: 1 },
    remediation: { action: "REVIEW_PREVIOUS", recommendedVersion: "1.9.0", rationale: "TEST review", patchDiff: "" },
    investigation: { innocentExplanation: "TEST explanation", evidenceFor: [{ text: "TEST for", url: link }],
      evidenceAgainst: [], notFound: ["TEST not found"] },
  }),
  threshold: finding({
    name: "suspicious-40", verdict: "ORANGE_SUSPICIOUS_RELEASE", takeoverRiskScore: 40, ...limited,
    behavioralSignals: [signal("LOST_TRUSTED_PUBLISHING", 40, "Trusted publisher", "Personal token")],
  }),
  below: finding({
    name: "two-versions", takeoverRiskScore: 25,
    behavioralSignals: [signal("NEW_INSTALL_SCRIPT", 25, "None", "postinstall")],
  }),
  clean: finding({ name: "two-versions", currentVersion: "1.0.0" }),
  pypi: finding({ name: "pypi-limited", ecosystem: "PyPI", ...limited }),
  partial: finding({
    name: "partial-score", verdict: "GREY_INCOMPLETE", takeoverRiskScore: 20, ...limited,
    behavioralSignals: [signal("NO_MATCHING_SOURCE", 20, "v1.9.0", "No tag")],
  }),
  failed: finding({ name: "a".repeat(214), verdict: "GREY_INCOMPLETE", ...limited, checkCoverage: "failed" }),
  range: finding({
    name: "range-only", verdict: "GREY_INCOMPLETE", currentVersion: null, declaredRange: "^1.0.0",
    versionSource: "range", ...limited,
  }),
};

export function report(packages: PackageFinding[], total = packages.length, notChecked = 0): DependencyRiskReport {
  const count = (v: PackageFinding["verdict"]) => packages.filter(p => p.verdict === v).length;
  return DependencyRiskReport.parse({
    scanId: "00000000-0000-4000-8000-000000000009", scannedAt: "2026-04-01T00:00:00Z",
    target: { label: "TEST target", sourceType: "manifest_text", ecosystems: ["npm", "PyPI"],
      totalDependenciesScanned: total, deepInspectedCount: 0, notChecked },
    summary: { knownAdvisoryPackages: count("RED_KNOWN_ADVISORY"),
      suspiciousReleases: count("ORANGE_SUSPICIOUS_RELEASE"), noSignalPackages: count("GREEN_NO_SIGNALS"),
      incompletePackages: count("GREY_INCOMPLETE"), brief: "TEST brief" },
    produckTelemetry: { mcpToolsLoaded: 2, servicesDynamicallyUsed: [], totalSearchCalls: 0, totalExecuteCalls: 0,
      quirksSelfHealedCount: 0, estimatedTokensSavedInSandbox: null, directServicesUsed: [] },
    packages, combinedPatchDiff: "", isReplay: false, replayCutoff: null, incompleteReasons: [],
  });
}
