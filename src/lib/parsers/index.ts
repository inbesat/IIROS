import { LIVE_REPO_URL, loadPreset } from "../agent/presets.ts";
import { NOT_FOUND } from "../mcp/io.ts";
import { packageKey } from "../schemas/ports.ts";
import type { Dependency, ParsedInput, ScanContext } from "../schemas/ports.ts";
import type { ScanRequest } from "../schemas/scan.ts";
import { Collector, entriesOf, isObject, NPM_EXACT, pythonName, readJson, REGISTRY, resolveAlias, text,
  type Collected, type Filename, type Json } from "./collector.ts";
import { reconcile, type MergeNotes } from "./reconcile.ts";
import { parsePipfileLock, parsePnpmLock, parsePoetryLock, parseUvLock, parseYarnLock } from "./lockfiles.ts";

/** unreadable names repository files that exist or may exist but could not be used. */
export type ParsedRepository = ParsedInput & { unreadable?: string[]; merge?: MergeNotes };

const ENTRY_LIMIT = 500;

function parsePackageJson(content: string): Collected {
  const manifest = readJson("package.json", content);
  const collector = new Collector("package.json");
  for (const group of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [key, value] of entriesOf(manifest[group])) {
      const raw = text(value);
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
    for (const group of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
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
  const unique = new Map<string, Dependency>();
  for (const dependency of parts.flatMap(p => p.dependencies)) {
    const key = packageKey(dependency);
    const known = unique.get(key);
    if (!known || dependency.isDirect) unique.set(key, dependency);
  }
  const all = [...unique.values()].sort((a, b) => Number(b.isDirect) - Number(a.isDirect));
  const total = (field: "unsupported" | "invalid") => parts.reduce((sum, p) => sum + p[field], 0);
  return { dependencies: all.slice(0, ENTRY_LIMIT), skipped: { unsupported: total("unsupported"),
    invalid: total("invalid"), truncated: Math.max(0, all.length - ENTRY_LIMIT) } };
}

async function parseRepository(url: string, ctx: ScanContext): Promise<ParsedRepository> {
  const unreadable: string[] = [];
  const [, owner, name] = new URL(url).pathname.split("/");
  const read = async (filename: Filename): Promise<Collected | null> => {
    const result = await ctx.readMetadata({ source: "raw.githubusercontent.com", owner,
      repo: name.replace(/\.git$/, ""), ref: "HEAD", filename });
    ctx.signal.throwIfAborted();
    if (!result.ok && result.message === NOT_FOUND) return null;
    try { if (result.ok && typeof result.data === "string") return parsers[filename](result.data); } catch { /* Listed below. */ }
    unreadable.push(filename);
    return null;
  };
  /** The first file in this order that could be used. */
  const first = async (...files: Filename[]) => (await Promise.all(files.map(read))).find(part => part !== null) ?? null;
  const npm = async () => await read("package-lock.json") ?? await first("yarn.lock", "pnpm-lock.yaml");
  const [javascript, manifest, python, requirements] = await Promise.all([
    npm(), read("package.json"), first("uv.lock", "poetry.lock", "Pipfile.lock"), read("requirements.txt"),
  ]);
  const merge: MergeNotes = new Map();
  if (javascript && manifest) reconcile(javascript, manifest, merge);
  if (python && requirements) reconcile(python, requirements, merge);
  const found = [javascript, manifest, python, requirements].filter(part => part !== null);
  if (!found.length) throw new Error("No supported manifest could be read from the repository");
  return { ...finish(...found), unreadable: unreadable.sort(), merge };
}

export async function parseInput(request: ScanRequest, ctx: ScanContext): Promise<ParsedRepository> {
  ctx.signal.throwIfAborted();
  if (request.inputType === "manifest_text")
    return finish(parsers[request.manifestFilename](request.manifestContent));
  if (request.inputType === "github_url") return parseRepository(request.githubUrl, ctx);
  if (request.presetId === "preset-live-repo") return parseRepository(LIVE_REPO_URL, ctx);
  const preset = loadPreset(request.presetId);
  if (preset.inputType === "manifest_text") return finish(parsers[preset.manifestFilename](preset.manifestContent));
  if (preset.inputType === "replay")
    return finish({ dependencies: preset.cases.map(c => c.evidence.dependency), unsupported: 0, invalid: 0 });
  throw new Error("Unsupported preset");
}
