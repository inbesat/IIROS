import type {
  Advisory, AlertApproval, AlertPreview, AlertRequest, ApiError, Confidence, Coverage, DiscoveryMethod,
  InvestigationRequest, InvestigationResponse, PackageFinding, PresetId, Remediation, RepoMetadata, ScanRequest,
  Signal, SSEStreamEvent,
} from "./scan.ts";

export type Dependency = {
  ecosystem: PackageFinding["ecosystem"];
  name: string;
  version: string | null;
  declaredRange: string | null;
  declaration?: string;
  sourceFile: string;
  isDirect: boolean;
  versionSource: PackageFinding["versionSource"];
  confidence?: Confidence;
  discoveryMethod?: DiscoveryMethod;
  sourcePath?: string;
  sourceLine?: number;
  evidence?: string;
};

export function metadataKey(d: Pick<Dependency, "ecosystem" | "name" | "version" | "declaredRange">): string {
  return JSON.stringify([d.ecosystem, d.name, d.version ?? d.declaredRange]);
}

/** Distinct Python declarations and npm aliases can share one exact release lookup. */
export function packageKey(d: Parameters<typeof metadataKey>[0] & { declaration?: string }): string {
  return d.ecosystem === "PyPI" || d.declaration
    ? JSON.stringify([d.ecosystem, d.name, d.version, d.declaration ?? d.declaredRange])
    : metadataKey(d);
}

export type Failure = {
  ok: false;
  reason: "unavailable" | "invalid" | "denied" | "timeout" | "cancelled" | "budget" | "expired";
  message: string;
  /** A fixed phrase that says more than reason, for example "provider error, HTTP 502". Never provider text. */
  detail?: string;
  /** Optional ISO UTC timestamp when a rate-limited quota resets. */
  resetAt?: string;
};
export type Result<T> = { ok: true; data: T } | Failure;
export type ApiFailure = { status: number; body: ApiError };
export type ParsedInput = {
  dependencies: Dependency[];
  skipped: { unsupported: number; invalid: number; truncated: number };
};

export type RepositoryTreeEntry = { path: string; type: "blob" | "tree"; size?: number };
export type RepositoryTree = {
  defaultBranch: string;
  truncated: boolean;
  entries: RepositoryTreeEntry[];
};

export type MetadataRequest =
  | { source: "npm registry" | "PyPI"; name: string; version?: string }
  | { source: "raw.githubusercontent.com"; owner: string; repo: string; ref: string;
      filename?: Extract<ScanRequest, { inputType: "manifest_text" }>["manifestFilename"] | "README.md" | "readme.md" | "README.rst";
      path?: string };
export type DiscoveryRequest =
  | { goal: "advisories"; dependency: Dependency; pageToken?: string; filter?: "reviewed" | "malware" }
  | { goal: "tags" | "releases" | "repository" | "issues" | "commits" | "project"; owner: string; repo: string }
  | { goal: "discussion" | "web"; dependency: Dependency };
export type ScanContext = {
  signal: AbortSignal;
  emit: (event: SSEStreamEvent) => void;
  readMetadata: (request: MetadataRequest) => Promise<Result<unknown>>;
  callDiscovered: (request: DiscoveryRequest) => Promise<Result<unknown>>;
  /** Optional bounded recursive GitHub tree reader. Falls back to root manifests when absent. */
  listRepositoryTree?: (owner: string, repo: string) => Promise<Result<RepositoryTree>>;
  /** First advisory pages for several exact versions, in order. Null marks one that must be looked up alone. */
  lookUpGroup?: (dependencies: Dependency[]) => Promise<Result<unknown[]>>;
};

export type AdvisoryCheck = { advisories: Advisory[]; coverage: Coverage; couldNotCheck: string[] };
export type AdvisoryResults = Record<string, AdvisoryCheck>;
export type Release = {
  version: string;
  publishedAt: string | null;
  publisher: string | null;
  trustedPublisher: boolean | null;
  provenance: boolean | null;
  gitHead: string | null;
  matchingSource: boolean | null;
  dependencies: Record<string, string> | null;
  dependencyFirstPublishedAt: Record<string, string | null>;
  installHooks: string[] | null; // Names only. Never include script bodies.
  dependenciesWithInstallHooks: string[] | null;
  /** PyPI only. How much an ordinary install relies on building the source archive, judged from the listed files. */
  buildFromSource?: "not_needed" | "some_systems" | "required" | null;
};
export type ReleaseEvidence = {
  dependency: Dependency;
  release: Release | null;
  baseline: Release[];
  repoMetadata: RepoMetadata;
  couldNotCheck: string[];
};
export type ScoreResult = { signals: Signal[]; score: number; missingChecks: string[] };
export type ReplayCase = {
  cutoff: string;
  evidence: ReleaseEvidence;
  sources: { url: string; kind: "contemporary" | "reconstruction"; publishedAt: string | null }[];
};
export type Preset = Extract<ScanRequest, { inputType: "manifest_text" | "github_url" }> |
  { inputType: "replay"; cases: ReplayCase[] };

export interface DetectionPorts {
  parseInput(request: ScanRequest, ctx: ScanContext): Promise<ParsedInput>;
  loadPreset(id: PresetId): Preset;
  checkAdvisories(dependencies: Dependency[], ctx: ScanContext): Promise<AdvisoryResults>;
  inspectRelease(dependency: Dependency, ctx: ScanContext): Promise<ReleaseEvidence>;
  scoreRelease(evidence: ReleaseEvidence): ScoreResult;
  suggestFix(dependency: Dependency, evidence: ReleaseEvidence, advisories: Advisory[]): Remediation;
}

export interface ReviewPorts {
  investigate(request: InvestigationRequest, ctx: ScanContext): Promise<Result<InvestigationResponse>>;
  preview(request: Extract<AlertRequest, { action: "preview" }>, ctx: ScanContext): Promise<Result<AlertPreview>>;
  approve(request: Extract<AlertRequest, { action: "approve" }>, ctx: ScanContext): Promise<Result<AlertApproval>>;
}
