import type { Dependency, DiscoveryRequest, Failure, MetadataRequest, Result, ScanContext } from "../src/lib/schemas/ports.ts";

type Answer = unknown | Failure["reason"][];
type Discovered = Partial<Record<DiscoveryRequest["goal"], (request: DiscoveryRequest) => Result<unknown>>>;

export const ok = (data: unknown): Result<unknown> => ({ ok: true, data });
export const fail = (reason: Failure["reason"]): Failure =>
  ({ ok: false, reason, message: "Metadata check unavailable (" + reason + ")" });

/**
 * A ScanContext that answers from memory. Metadata keys look like "npm registry:demo",
 * "PyPI:demo@1.0" or "raw:package.json". A Failure value is returned as is. Anything else is unavailable.
 */
export function fakeReads(metadata: Record<string, Answer> = {}, discovered: Discovered = {},
  signal = new AbortController().signal) {
  const reads: string[] = [];
  const calls: DiscoveryRequest[] = [];
  const key = (r: MetadataRequest) => r.source === "raw.githubusercontent.com" ? "raw:" + r.filename :
    r.source + ":" + r.name + (r.version ? "@" + r.version : "");
  const ctx: ScanContext = {
    signal, emit() {},
    async readMetadata(request) {
      signal.throwIfAborted();
      reads.push(key(request));
      const answer = Object.hasOwn(metadata, key(request)) ? metadata[key(request)] : fail("unavailable");
      const failed = answer && typeof answer === "object" && "ok" in answer && answer.ok === false;
      return failed ? answer as Failure : ok(answer);
    },
    async callDiscovered(request) {
      signal.throwIfAborted();
      calls.push(request);
      return discovered[request.goal]?.(request) ?? fail("denied");
    },
  };
  return { ctx, reads, calls };
}

export function dependency(name: string, version: string | null, changes: Partial<Dependency> = {}): Dependency {
  return { ecosystem: "npm", name, version, declaredRange: null, sourceFile: "package-lock.json", isDirect: true,
    versionSource: version ? "lock" : "range", ...changes };
}

type NpmVersion = Record<string, unknown>;
/** One version as the npm registry returns it. Pass undefined to drop a field. */
export function npmVersion(version: string, changes: NpmVersion = {}): NpmVersion {
  return {
    name: "demo", version, gitHead: "a".repeat(40), dependencies: { old: "^1.0.0" },
    _npmUser: { name: "ana", email: "ana@example.com" }, maintainers: [{ name: "ana" }, { name: "bo" }],
    dist: { tarball: "https://registry.npmjs.org/demo", integrity: "sha512-x" },
    repository: { type: "git", url: "git+https://github.com/acme/demo.git" }, ...changes,
  };
}
export function npmPackage(name: string, entries: [version: string, date: string, changes?: NpmVersion | null][]) {
  return {
    name, "dist-tags": {},
    time: { created: "2020-01-01T00:00:00.000Z", modified: "2026-06-01T00:00:00.000Z",
      ...Object.fromEntries(entries.map(([v, date]) => [v, date])) },
    // A null entry is a removed version. npm keeps its time but not its record.
    versions: Object.fromEntries(entries.filter(e => e[2] !== null)
      .map(([v, , changes]) => [v, npmVersion(v, { name, ...changes })])),
  };
}

export function osv(id: string, changes: Record<string, unknown> = {}) {
  return {
    id, aliases: [], summary: "Summary of " + id, database_specific: { severity: "HIGH" },
    affected: [{ package: { ecosystem: "npm", name: "demo" },
      ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "1.2.4" }] }] }],
    references: [{ type: "ADVISORY", url: "https://github.com/advisories/" + id }], ...changes,
  };
}
