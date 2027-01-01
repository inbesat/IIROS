import { LIVE_REPO_URL, loadPreset } from "../agent/presets.ts";
import { NOT_FOUND } from "../mcp/io.ts";
import { problemOf, type RepositoryProblem } from "../report/repository-problem.ts";
import { packageKey } from "../schemas/ports.ts";
import type { Dependency, Failure, ParsedInput, ScanContext } from "../schemas/ports.ts";
import type { DiscoverySummary, ScanRequest } from "../schemas/scan.ts";
import { Collector, entriesOf, isObject, NPM_EXACT, pythonName, readJson, REGISTRY, resolveAlias, text,
  type Collected, type Filename, type Json } from "./collector.ts";
import { planRepositoryTree, type DiscoveredManifest, type ManifestKind } from "./discovery.ts";
import { parseCargoLock, parseCargoToml, parseComposerJson, parseComposerLock, parseCsproj, parseGemfile,
  parseGemfileLock, parseGoMod, parseGoSum, parseGradle, parsePackagesConfig, parsePackagesLockJson,
  parsePipfile, parsePomXml, parsePyprojectToml, parseSetupCfg } from "./ecosystems.ts";
import { chooseLock, type LockCandidate } from "./lock-choice.ts";
import { reconcile, type MergeNotes } from "./reconcile.ts";
import { parsePipfileLock, parsePnpmLock, parsePoetryLock, parseUvLock, parseYarnLock } from "./lockfiles.ts";
import { inferConfigReferences, inferJsImports, inferPythonImports } from "./static-inference.ts";

/** unreadable names repository files that exist or may exist but could not be used. */
export type ParsedRepository = ParsedInput & { unreadable?: string[]; merge?: MergeNotes;
  /** How the input was read. Warnings make the result incomplete, and notes do not. */
  notes?: string[]; warnings?: string[]; discovery?: DiscoverySummary };

/** No dependency file of a repository could be used. The problem is one of our own fixed reasons. */
export class UnreadableRepository extends Error {
  readonly problem: RepositoryProblem;
  readonly resetAt: string | null;
  constructor(problem: RepositoryProblem, resetAt: string | null = null) {
    super("No supported manifest could be read from the repository");
    this.problem = problem;
    this.resetAt = resetAt;
  }
}
const causeOf = ({ reason, message, detail }: Failure): RepositoryProblem => / exceeds \d+ MiB$/.test(message) ? "oversized" :
  detail?.startsWith("rate limited") ? "rate_limited" :
  detail?.startsWith("access refused") ? "refused" : reason === "unavailable" || reason === "timeout" || reason === "budget" ? reason : "unclear";

const ENTRY_LIMIT = 500;

/** Corepack needs an exact version, for example "pnpm@9.1.0". Anything else is not used to choose a lockfile. */
const packageManager = (value: unknown) =>
  /^(npm|yarn|pnpm|bun)@\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.exec(text(value) ?? "")?.[1] as Collected["packageManager"];

function parsePackageJson(content: string): Collected {
  const manifest = readJson("package.json", content);
  const collector = new Collector("package.json");
  const optional = isObject(manifest.optionalDependencies) ? manifest.optionalDependencies : {};
  collector.result.packageManager = packageManager(manifest.packageManager);
  collector.result.workspaces = entriesOf(manifest.workspaces).length > 0 || (Array.isArray(manifest.workspaces) && manifest.workspaces.length > 0);
  for (const group of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [key, value] of entriesOf(manifest[group])) {
      const raw = text(value);
      // npm: "Entries in optionalDependencies will override entries of the same name in dependencies".
      if (group === "dependencies" && Object.hasOwn(optional, key) && text(optional[key]) !== null) {
        collector.result.overridden = (collector.result.overridden ?? 0) + 1;
        continue;
      }
      if (raw === null) { collector.result.invalid++; continue; }
      const [name, range] = resolveAlias(key, raw.trim());
      // Files, git, URLs, workspaces and GitHub shorthand do not come from the registry.
      if (/[:/]/.test(range)) { collector.exclude(key, name); continue; }
      const exact = NPM_EXACT.exec(range)?.[1] ?? null;
      const declaration = !raw.trim().startsWith("npm:") ? undefined : JSON.stringify(key) + ": " + JSON.stringify(raw);
      collector.add({ ecosystem: "npm", ...(declaration && { declaration }), name, version: exact, declaredRange: range || "*", isDirect: true,
        versionSource: exact ? "exact" : "range" }, [key]);
    }
  }
  return collector.result;
}

function parsePackageLock(content: string): Collected {
  const lock = readJson("package-lock.json", content);
  const collector = new Collector("package-lock.json");
  if (isObject(lock.packages)) readLockPackages(lock.packages, collector);
  else if (isObject(lock.dependencies)) readLockTree(lock.dependencies, collector);
  else throw new Error("package-lock.json has no package list");
  return collector.result;
}

function readLockPackages(packages: Json, collector: Collector) {
  const marker = "node_modules/";
  const direct = new Map<string, string>();
  for (const [path, entry] of Object.entries(packages)) {
    if (path.includes(marker) || !isObject(entry)) continue;
    // The root and each workspace declare direct dependencies. npm looks for the nested copy first.
    // The first group wins here, and optionalDependencies overrides dependencies.
    for (const group of ["optionalDependencies", "dependencies", "devDependencies", "peerDependencies"]) {
      for (const [name, range] of entriesOf(entry[group])) {
        const nested = path + "/" + marker + name;
        const key = path && Object.hasOwn(packages, nested) ? nested : marker + name;
        if (!direct.has(key)) direct.set(key, text(range) ?? "*");
      }
    }
  }
  for (const [path, entry] of Object.entries(packages)) {
    const at = path.lastIndexOf(marker);
    if (at < 0) continue;
    if (!isObject(entry)) { collector.result.invalid++; continue; }
    const resolved = text(entry.resolved);
    const key = path.slice(at + marker.length);
    const [target] = resolveAlias(key, direct.get(path) ?? "");
    const name = text(entry.name) ?? target;
    if (entry.link === true || (resolved !== null && !resolved.startsWith(REGISTRY))) {
      collector.exclude(key, name);
      continue;
    }
    collector.addLocked(name, text(entry.version), direct.get(path) ?? null, direct.has(path), at === 0 ? [key] : []);
  }
}

function readLockTree(tree: Json, collector: Collector) {
  const all: { name: string; entry: unknown; top: boolean }[] = [];
  const queue = [{ tree, top: true }];
  const required = new Set<string>();
  for (const level of queue) {
    for (const [name, entry] of Object.entries(level.tree)) {
      all.push({ name, entry, top: level.top });
      if (!isObject(entry)) continue;
      for (const [needed] of entriesOf(entry.requires)) required.add(needed);
      if (isObject(entry.dependencies)) queue.push({ tree: entry.dependencies, top: false });
    }
  }
  for (const { name: key, entry, top } of all) {
    const raw = isObject(entry) ? text(entry.version) : null;
    if (raw === null || !isObject(entry)) { collector.result.invalid++; continue; }
    const [name, version] = resolveAlias(key, raw);
    const resolved = text(entry.resolved);
    if (/[:/]/.test(version) || (resolved !== null && !resolved.startsWith(REGISTRY))) {
      collector.exclude(key, name);
      continue;
    }
    // Version 1 does not list direct dependencies. A top-level package that nothing requires must be one.
    collector.addLocked(name, version, null, top && !required.has(key), top ? [key] : []);
  }
}

function parseRequirements(content: string): Collected {
  const collector = new Collector("requirements.txt");
  let foreignIndex = false;
  for (const line of content.replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
    const entry = line.replace(/(^|\s)#.*$/, "").trim();
    if (!entry) continue;
    if (entry.startsWith("-")) {
      const index = /(?:^|\s)(?:-i|-f|--index-url|--extra-index-url|--find-links|--no-index)[\s=]*(.*)$/.exec(entry);
      if (index && /^https:\/\/pypi\.org\/simple\/?$/.test(index[1])) continue;
      if (index) foreignIndex = true;
      if (index || /^(?:-r|-c|-e|--requirement|--constraint|--editable)/.test(entry)) collector.result.unsupported++;
      continue;
    }
    if (/\s(?:--(?:no-index|index-url|extra-index-url|find-links)|-[if])(?:[\s=]|$)/.test(entry)) {
      foreignIndex = true;
      collector.exclude(pythonName(/^[\w.-]+/.exec(entry)?.[0] ?? ""));
      continue;
    }
    const [requirement, ...rest] = entry.replace(/\s--hash[=\s].*$/, "").split(";").map(part => part.trim());
    const marker = rest.join(";");
    if (/[@\p{Cc}]/u.test(marker) || /\s--(?!hash[=\s])/.test(requirement)) {
      collector.result.unsupported++;
      continue;
    }
    // Markers are opaque. Never turn an empty condition into an unconditional pin.
    if (rest.length && (!marker || marker.length > 400)) { collector.result.invalid++; continue; }
    if (/[@/]|:/.test(requirement)) {
      const name = /^([\w.-]+)(?:\[[^\]]*\])?\s*@/.exec(requirement)?.[1];
      collector.exclude(pythonName(name ?? ""));
      continue;
    }
    const match = /^([A-Za-z0-9](?:[\w.-]*[A-Za-z0-9])?)\s*(?:\[[^\]]*\])?\s*((?:[=<>!~]=?=?[^=<>!~].*)?)$/.exec(requirement);
    if (!match) { collector.result.invalid++; continue; }
    const pin = /^={2,3}\s*([0-9][\w.+!-]*)$/.exec(match[2].trim())?.[1] ?? null;
    collector.add({ ecosystem: "PyPI", declaration: requirement + (marker ? " ; " + marker : ""),
      name: pythonName(match[1]), version: pin,
      declaredRange: [match[2].trim(), marker && "; " + marker].filter(Boolean).join(" ") || null, isDirect: true, versionSource: pin ? "exact" : "range" });
  }
  // Names on a private index may be confidential, and PyPI may hold unrelated packages with the same names.
  if (foreignIndex) {
    for (const d of collector.result.dependencies) collector.exclude(d.name);
    collector.result.dependencies = [];
  }
  return collector.result;
}

const parsers: Record<Filename, (content: string) => Collected> = {
  "package.json": parsePackageJson, "package-lock.json": parsePackageLock, "requirements.txt": parseRequirements,
  "yarn.lock": parseYarnLock, "pnpm-lock.yaml": parsePnpmLock, "poetry.lock": parsePoetryLock, "uv.lock": parseUvLock,
  "Pipfile.lock": parsePipfileLock,
};

function finish(...parts: Pick<Collected, "dependencies" | "unsupported" | "invalid">[]): ParsedInput {
  const rankConfidence = (d: Dependency) =>
    d.confidence === "verified" ? 4 : d.confidence === "declared" ? 3 : d.confidence === "inferred" ? 2 : 1;
  const unique = new Map<string, Dependency>();
  const extraPaths = new Map<string, Set<string>>();
  for (const dependency of parts.flatMap(p => p.dependencies)) {
    const key = packageKey(dependency);
    const known = unique.get(key);
    if (!known) {
      unique.set(key, dependency);
    } else {
      const winner = (dependency.isDirect && !known.isDirect) ||
        (dependency.isDirect === known.isDirect && rankConfidence(dependency) > rankConfidence(known))
        ? dependency : known;
      const otherPath = (winner === dependency ? known : dependency).sourcePath ?? (winner === dependency ? known : dependency).sourceFile;
      if (otherPath && otherPath !== (winner.sourcePath ?? winner.sourceFile)) {
        const set = extraPaths.get(key) ?? new Set<string>();
        set.add(otherPath);
        extraPaths.set(key, set);
      }
      unique.set(key, winner);
    }
  }
  const all = [...unique.entries()].map(([key, d]) => {
    const also = extraPaths.get(key);
    if (!also?.size) return d;
    const suffix = ` (also in ${[...also].slice(0, 3).join(", ")}${also.size > 3 ? ` +${also.size - 3}` : ""})`;
    return { ...d, evidence: ((d.evidence ?? d.sourcePath ?? d.sourceFile) + suffix).slice(0, 300) };
  }).sort((a, b) => Number(b.isDirect) - Number(a.isDirect) || rankConfidence(b) - rankConfidence(a));
  const total = (field: "unsupported" | "invalid") => parts.reduce((sum, p) => sum + p[field], 0);
  return { dependencies: all.slice(0, ENTRY_LIMIT), skipped: { unsupported: total("unsupported"),
    invalid: total("invalid"), truncated: Math.max(0, all.length - ENTRY_LIMIT) } };
}

function parseManifestByKind(kind: ManifestKind, content: string, path: string): Collected {
  let result: Collected;
  switch (kind) {
    case "package.json": result = parsePackageJson(content); break;
    case "package-lock.json": result = parsePackageLock(content); break;
    case "yarn.lock": result = parseYarnLock(content); break;
    case "pnpm-lock.yaml": result = parsePnpmLock(content); break;
    case "requirements.txt": result = parseRequirements(content); break;
    case "poetry.lock": result = parsePoetryLock(content); break;
    case "uv.lock": result = parseUvLock(content); break;
    case "Pipfile.lock": result = parsePipfileLock(content); break;
    case "pyproject.toml": return parsePyprojectToml(content, path);
    case "Pipfile": return parsePipfile(content, path);
    case "setup.cfg": return parseSetupCfg(content, path);
    case "Cargo.toml": return parseCargoToml(content, path);
    case "Cargo.lock": return parseCargoLock(content, path);
    case "go.mod": return parseGoMod(content, path);
    case "go.sum": return parseGoSum(content, path);
    case "pom.xml": return parsePomXml(content, path);
    case "build.gradle":
    case "build.gradle.kts": return parseGradle(content, path);
    case "csproj": return parseCsproj(content, path);
    case "packages.config": return parsePackagesConfig(content, path);
    case "packages.lock.json": return parsePackagesLockJson(content, path);
    case "composer.json": return parseComposerJson(content, path);
    case "composer.lock": return parseComposerLock(content, path);
    case "Gemfile": return parseGemfile(content, path);
    case "Gemfile.lock": return parseGemfileLock(content, path);
  }
  // Attach repo-relative sourcePath for nested JS/Python manifests while keeping canonical sourceFile.
  for (const dep of result.dependencies) {
    if (!dep.sourcePath) dep.sourcePath = path;
  }
  return result;
}

function discoveryCounts(dependencies: Dependency[]) {
  const counts = { verified: 0, declared: 0, inferred: 0, unresolved: 0 };
  for (const d of dependencies) {
    const c = d.confidence ?? (d.versionSource === "lock" ? "verified"
      : d.versionSource === "inferred" ? "inferred"
      : d.versionSource === "unresolved" ? "unresolved" : "declared");
    counts[c]++;
  }
  return counts;
}

const READ_CONCURRENCY = 6;
async function mapBounded<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function manifestNotes(manifest: Collected | null | undefined): string[] {
  const n = manifest?.overridden;
  return n ? [`${n} ${n === 1 ? "package is" : "packages are"} in both dependencies and optionalDependencies. npm uses the optionalDependencies entry.`] : [];
}

function parseText(filename: Filename, content: string): ParsedRepository {
  const part = parsers[filename](content);
  return { ...finish(part), notes: manifestNotes(part) };
}

const EXTRA_ROOT_MANIFESTS: { path: string; kind: ManifestKind; ecosystem: "PyPI" | "crates.io" | "Go" | "Maven" | "Packagist" | "RubyGems"; isLock: boolean }[] = [
  { path: "pyproject.toml", kind: "pyproject.toml", ecosystem: "PyPI", isLock: false },
  { path: "Pipfile", kind: "Pipfile", ecosystem: "PyPI", isLock: false },
  { path: "setup.cfg", kind: "setup.cfg", ecosystem: "PyPI", isLock: false },
  { path: "Cargo.toml", kind: "Cargo.toml", ecosystem: "crates.io", isLock: false },
  { path: "Cargo.lock", kind: "Cargo.lock", ecosystem: "crates.io", isLock: true },
  { path: "go.mod", kind: "go.mod", ecosystem: "Go", isLock: false },
  { path: "go.sum", kind: "go.sum", ecosystem: "Go", isLock: true },
  { path: "pom.xml", kind: "pom.xml", ecosystem: "Maven", isLock: false },
  { path: "build.gradle", kind: "build.gradle", ecosystem: "Maven", isLock: false },
  { path: "build.gradle.kts", kind: "build.gradle.kts", ecosystem: "Maven", isLock: false },
  { path: "composer.json", kind: "composer.json", ecosystem: "Packagist", isLock: false },
  { path: "composer.lock", kind: "composer.lock", ecosystem: "Packagist", isLock: true },
  { path: "Gemfile", kind: "Gemfile", ecosystem: "RubyGems", isLock: false },
  { path: "Gemfile.lock", kind: "Gemfile.lock", ecosystem: "RubyGems", isLock: true },
];

async function parseRootManifests(owner: string, repo: string, ref: string, ctx: ScanContext,
  extra: { rateLimited?: boolean; rateLimitResetAt?: string | null; defaultBranch?: string | null } = {}): Promise<ParsedRepository> {
  const unreadable: string[] = [];
  const causes: RepositoryProblem[] = [];
  /** Undefined means that the file does not exist, and null that it could not be used. */
  const read = async (filename: Filename): Promise<Collected | null | undefined> => {
    const result = await ctx.readMetadata({ source: "raw.githubusercontent.com", owner, repo, ref, filename });
    ctx.signal.throwIfAborted();
    if (!result.ok && result.message === NOT_FOUND) return undefined;
    try { if (result.ok && typeof result.data === "string") return parseManifestByKind(filename, result.data, filename); } catch { /* Listed as unreadable. */ }
    causes.push(result.ok ? "malformed" : causeOf(result));
    return null;
  };
  // Every lockfile is read, so that a competing one is never dropped silently.
  const locks = async (...files: Filename[]): Promise<LockCandidate[]> =>
    (await Promise.all(files.map(async file => ({ file, part: await read(file) })))).flatMap(({ file, part }) => part === undefined ? [] : [{ file, part }]);
  const project = async (file: Filename, ...order: Filename[]) => {
    const [candidates, manifest] = await Promise.all([locks(...order), read(file)]);
    return { file, candidates, manifest };
  };
  const projects = await Promise.all([project("package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"),
    project("requirements.txt", "uv.lock", "poetry.lock", "Pipfile.lock")]);
  const merge: MergeNotes = new Map();
  const notes: string[] = [];
  const warnings: string[] = [];
  const found: Collected[] = [];
  const manifestPaths: string[] = [];
  for (const { file, candidates, manifest } of projects) {
    if (manifest) manifestPaths.push(file);
    for (const c of candidates) if (c.part) manifestPaths.push(c.file);
    const choice = chooseLock(candidates, manifest ?? null, file);
    if (manifest === null) unreadable.push(file);
    unreadable.push(...choice.unreadable);
    notes.push(...choice.notes, ...manifestNotes(manifest));
    warnings.push(...choice.warnings);
    if (choice.lock && manifest) reconcile(choice.lock, manifest, merge);
    found.push(...[choice.lock, manifest].filter(part => !!part));
  }

  // When GitHub REST tree discovery is rate-limited, also check non-npm/Python root manifests
  // directly via raw.githubusercontent.com (does not consume the REST API quota).
  if (extra.rateLimited) {
    const extraLoaded = await mapBounded(EXTRA_ROOT_MANIFESTS, READ_CONCURRENCY, async m => {
      const result = await ctx.readMetadata({ source: "raw.githubusercontent.com", owner, repo, ref, path: m.path });
      ctx.signal.throwIfAborted();
      if (!result.ok && result.message === NOT_FOUND) return null;
      if (result.ok && typeof result.data === "string") {
        try { return { meta: m, part: parseManifestByKind(m.kind, result.data, m.path) }; } catch {
          causes.push("malformed");
          unreadable.push(m.path);
          return null;
        }
      }
      causes.push(result.ok ? "malformed" : causeOf(result));
      unreadable.push(m.path);
      return null;
    });
    const present = extraLoaded.filter((item): item is NonNullable<typeof item> => item !== null);
    for (const eco of ["PyPI", "crates.io", "Go", "Maven", "Packagist", "RubyGems"] as const) {
      const ecoItems = present.filter(i => i.meta.ecosystem === eco);
      if (!ecoItems.length) continue;
      for (const i of ecoItems) manifestPaths.push(i.meta.path);
      const ecoLocks = ecoItems.filter(i => i.meta.isLock);
      const ecoManifests = ecoItems.filter(i => !i.meta.isLock);
      if (ecoLocks.length && ecoManifests.length) {
        const directNames = new Set(ecoManifests.flatMap(m => m.part.dependencies.map(d => d.name)));
        for (const l of ecoLocks) {
          for (const d of l.part.dependencies) if (directNames.has(d.name)) d.isDirect = true;
          found.push(l.part);
        }
        const lockedNames = new Set(ecoLocks.flatMap(l => l.part.dependencies.map(d => d.name)));
        for (const m of ecoManifests) {
          const extras = m.part.dependencies.filter(d => !lockedNames.has(d.name));
          if (extras.length) found.push({ ...m.part, dependencies: extras });
        }
      } else {
        for (const i of ecoItems) found.push(i.part);
      }
    }
    const resetSuffix = extra.rateLimitResetAt ? ` (resets at ${extra.rateLimitResetAt})` : "";
    warnings.push(`GitHub API rate limit reached${resetSuffix}; inspected root manifests only.`);
  }

  if (!found.length) {
    if (extra.rateLimited && !causes.some(c => c !== "rate_limited")) throw new UnreadableRepository("rate_limited", extra.rateLimitResetAt ?? null);
    throw new UnreadableRepository(problemOf(causes), extra.rateLimitResetAt ?? null);
  }
  const finished = finish(...found);
  const discovery: DiscoverySummary = {
    mode: "manifest",
    defaultBranch: extra.defaultBranch ?? null,
    ...(extra.rateLimited && { rateLimited: true }),
    ...(extra.rateLimitResetAt && { rateLimitResetAt: extra.rateLimitResetAt }),
    detectedLanguages: [],
    manifestPaths: [...new Set(manifestPaths)].sort(),
    counts: discoveryCounts(finished.dependencies),
  };
  return { ...finished, unreadable: unreadable.sort(), merge, notes, warnings, discovery };
}

async function parseRepository(url: string, ctx: ScanContext): Promise<ParsedRepository> {
  const [, owner, rawName] = new URL(url).pathname.split("/");
  const repo = rawName.replace(/\.git$/, "");
  if (!ctx.listRepositoryTree) return parseRootManifests(owner, repo, "HEAD", ctx);

  const treeResult = await ctx.listRepositoryTree(owner, repo);
  ctx.signal.throwIfAborted();
  if (!treeResult.ok) {
    const rateLimited = treeResult.detail?.startsWith("rate limited") ?? false;
    return parseRootManifests(owner, repo, "HEAD", ctx, { rateLimited, rateLimitResetAt: treeResult.resetAt ?? null });
  }
  const tree = treeResult.data;
  if (!tree.entries.length) throw new UnreadableRepository("empty");

  const plan = planRepositoryTree(tree.entries);
  const unreadable: string[] = [];
  const causes: RepositoryProblem[] = [];
  const merge: MergeNotes = new Map();
  const notes: string[] = [];
  const warnings: string[] = [];
  if (tree.truncated) warnings.push("Repository tree was truncated by GitHub. Some nested manifests or files may not have been inspected.");
  if (plan.manifestOverflow > 0) warnings.push(`${plan.manifestOverflow} additional manifest files exceeded the discovery limit and were skipped.`);

  const readPath = async (path: string): Promise<string | null | undefined> => {
    const result = await ctx.readMetadata({ source: "raw.githubusercontent.com", owner, repo, ref: tree.defaultBranch, path });
    ctx.signal.throwIfAborted();
    if (!result.ok && result.message === NOT_FOUND) return undefined;
    if (result.ok && typeof result.data === "string") return result.data;
    causes.push(result.ok ? "malformed" : causeOf(result));
    return null;
  };

  // Phase A: fetch and parse discovered manifests recursively across nested directories.
  const loaded = await mapBounded(plan.manifests, READ_CONCURRENCY, async (m: DiscoveredManifest) => {
    const content = await readPath(m.path);
    if (content === undefined || content === null) {
      if (content === null) unreadable.push(m.path);
      return { manifest: m, part: content };
    }
    try {
      return { manifest: m, part: parseManifestByKind(m.kind, content, m.path) };
    } catch {
      causes.push("malformed");
      unreadable.push(m.path);
      return { manifest: m, part: null };
    }
  });

  const manifestPaths: string[] = [];
  const found: Collected[] = [];

  // Group npm & Python lockfiles/manifests per directory so monorepos reconcile accurately.
  const byDir = new Map<string, { manifest: DiscoveredManifest; part: Collected | null }[]>();
  for (const item of loaded) {
    if (item.part === undefined) continue;
    if (item.part) manifestPaths.push(item.manifest.path);
    const key = item.manifest.dir;
    const list = byDir.get(key) ?? [];
    list.push({ manifest: item.manifest, part: item.part });
    byDir.set(key, list);
  }

  for (const [dir, items] of byDir) {
    const where = dir ? ` in ${dir}` : "";
    // npm per directory
    const npmPkg = items.find(i => i.manifest.kind === "package.json");
    const npmLocks: LockCandidate[] = items
      .filter(i => i.manifest.ecosystem === "npm" && i.manifest.isLock)
      .map(i => ({ file: i.manifest.kind as Filename, part: i.part }));
    if (npmPkg || npmLocks.length) {
      const choice = chooseLock(npmLocks, npmPkg?.part ?? null, "package.json");
      notes.push(...choice.notes.map(n => where ? `${n} (${dir})` : n), ...manifestNotes(npmPkg?.part));
      warnings.push(...choice.warnings.map(w => where ? `${w} (${dir})` : w));
      if (choice.lock && npmPkg?.part) reconcile(choice.lock, npmPkg.part, merge);
      found.push(...[choice.lock, npmPkg?.part].filter((p): p is Collected => !!p));
    }

    // Python per directory
    const pyReqs = items.filter(i => i.manifest.kind === "requirements.txt" && i.part);
    const pyOther = items.filter(i => ["pyproject.toml", "Pipfile", "setup.cfg"].includes(i.manifest.kind) && i.part);
    const pyLocks: LockCandidate[] = items
      .filter(i => i.manifest.ecosystem === "PyPI" && i.manifest.isLock)
      .map(i => ({ file: i.manifest.kind as Filename, part: i.part }));
    if (pyReqs.length || pyLocks.length || pyOther.length) {
      const primaryReq = pyReqs[0]?.part ?? null;
      if (pyLocks.length || primaryReq) {
        const choice = chooseLock(pyLocks, primaryReq, "requirements.txt");
        notes.push(...choice.notes.map(n => where ? `${n} (${dir})` : n));
        warnings.push(...choice.warnings.map(w => where ? `${w} (${dir})` : w));
        if (choice.lock && primaryReq) reconcile(choice.lock, primaryReq, merge);
        found.push(...[choice.lock, primaryReq].filter((p): p is Collected => !!p));
      }
      for (const extra of [...pyReqs.slice(1), ...pyOther]) if (extra.part) found.push(extra.part);
    }

    // Other ecosystems: prefer lockfiles when present, keeping declared direct flags from manifests.
    for (const eco of ["crates.io", "Go", "Maven", "NuGet", "Packagist", "RubyGems"] as const) {
      const ecoItems = items.filter(i => i.manifest.ecosystem === eco && i.part);
      if (!ecoItems.length) continue;
      const locks = ecoItems.filter(i => i.manifest.isLock);
      const manifests = ecoItems.filter(i => !i.manifest.isLock);
      if (locks.length && manifests.length) {
        const directNames = new Set(manifests.flatMap(m => m.part!.dependencies.map(d => d.name)));
        for (const l of locks) {
          for (const d of l.part!.dependencies) if (directNames.has(d.name)) d.isDirect = true;
          found.push(l.part!);
        }
        // Keep declared entries not covered by lockfile (e.g. unresolved or range-only).
        const lockedNames = new Set(locks.flatMap(l => l.part!.dependencies.map(d => d.name)));
        for (const m of manifests) {
          const extras = m.part!.dependencies.filter(d => !lockedNames.has(d.name));
          if (extras.length) found.push({ ...m.part!, dependencies: extras });
        }
      } else {
        for (const item of ecoItems) found.push(item.part!);
      }
    }
  }

  const hasManifestDeps = found.some(p => p.dependencies.length > 0);
  let mode: DiscoverySummary["mode"] = "manifest";

  // Phase B: manifest-free static dependency inference fallback when no manifest yielded dependencies.
  if (!hasManifestDeps && plan.inferCandidates.length > 0) {
    const inferredDeps: Dependency[] = [];
    await mapBounded(plan.inferCandidates, READ_CONCURRENCY, async candidate => {
      const content = await readPath(candidate.path);
      if (typeof content !== "string") return;
      if (candidate.kind === "python") inferredDeps.push(...inferPythonImports(content, candidate.path, plan.localPythonModules));
      else if (candidate.kind === "js") inferredDeps.push(...inferJsImports(content, candidate.path));
      else inferredDeps.push(...inferConfigReferences(content, candidate.path, candidate.kind));
    });
    if (inferredDeps.length > 0) {
      mode = manifestPaths.length > 0 ? "hybrid" : "static_inference";
      found.push({ dependencies: inferredDeps, unsupported: 0, invalid: 0, excluded: new Set(), rootNames: new Map() });
      notes.push(`No manifest yielded dependencies. Static source analysis inspected up to ${plan.inferCandidates.length} files and inferred ${inferredDeps.length} potential references without executing repository code.`);
      warnings.push("Inferred dependencies have no verified version and may not match exact registry package names.");
    }
  }

  if (!found.some(p => p.dependencies.length > 0) && !manifestPaths.length) {
    if (plan.unsupportedManifests.length > 0) throw new UnreadableRepository("unsupported_ecosystem");
    if (causes.length > 0 && !plan.inferCandidates.length) throw new UnreadableRepository(problemOf(causes));
    throw new UnreadableRepository("no_dependencies");
  }
  if (!found.length) throw new UnreadableRepository(problemOf(causes));

  const finished = finish(...found);
  const discovery: DiscoverySummary = {
    mode,
    defaultBranch: tree.defaultBranch,
    ...(tree.truncated && { truncated: true }),
    detectedLanguages: plan.languages,
    manifestPaths: [...new Set(manifestPaths)].sort(),
    ...(plan.unsupportedManifests.length > 0 && { unsupportedManifests: plan.unsupportedManifests }),
    counts: discoveryCounts(finished.dependencies),
  };
  return { ...finished, unreadable: unreadable.sort(), merge, notes, warnings, discovery };
}

export async function parseInput(request: ScanRequest, ctx: ScanContext): Promise<ParsedRepository> {
  ctx.signal.throwIfAborted();
  if (request.inputType === "manifest_text")
    return parseText(request.manifestFilename, request.manifestContent);
  if (request.inputType === "github_url") return parseRepository(request.githubUrl, ctx);
  if (request.presetId === "preset-live-repo") return parseRepository(LIVE_REPO_URL, ctx);
  const preset = loadPreset(request.presetId);
  if (preset.inputType === "manifest_text") return parseText(preset.manifestFilename, preset.manifestContent);
  if (preset.inputType === "replay")
    return finish({ dependencies: preset.cases.map(c => c.evidence.dependency), unsupported: 0, invalid: 0 });
  throw new Error("Unsupported preset");
}
