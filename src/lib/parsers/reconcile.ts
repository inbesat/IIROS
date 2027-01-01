import { compareVersions, parseVersion, resolveRange } from "../registry/versions.ts";
import { metadataKey, type Dependency } from "../schemas/ports.ts";
import type { Collected, Filename } from "./collector.ts";
import { markerOf } from "./marker.ts";

export type MergeNote = { declaredIn?: Filename; gap?: string };
export type MergeNotes = Map<Dependency, MergeNote>;

/** Deliberately small subset. Unsupported syntax must never count as a match. */
function compatible(declaration: Dependency, version: string): boolean | undefined {
  if (declaration.version === version) return true;
  const range = declaration.ecosystem === "PyPI" ? declaration.declaredRange?.split(";")[0].trim() : declaration.declaredRange;
  const plain = /^\d+(?:\.\d+)*$/;
  const numeric = (s: string) => plain.test(s) && s.split(".").every(n => Number.isSafeInteger(Number(n)));
  if (declaration.ecosystem === "npm") {
    if (declaration.version) return false;
    if (!numeric(version)) return undefined;
    if (range === "*") return true;
    if (!range || !numeric(range.replace(/^[~^]v?/, ""))) return undefined;
    const resolved = resolveRange(range, [version]);
    return resolved === undefined ? undefined : resolved !== null;
  }
  if (!range) return true;
  const match = /^(>=|<=|>|<|==|!=)\s*([\d.]+)$/.exec(range);
  if (!match || !numeric(match[2]) || !numeric(version)) return undefined;
  const order = compareVersions(parseVersion(version)!, parseVersion(match[2])!);
  switch (match[1]) {
    case "==": return order === 0;
    case "!=": return order !== 0;
    case "<": return order < 0;
    case ">": return order > 0;
    case "<=": return order <= 0;
    case ">=": return order >= 0;
  }
}

/** Join only a single proven resolution. Keep the declaration on every uncertain branch. */
export function reconcile(lock: Collected, manifest: Collected, notes: MergeNotes) {
  const excluded = new Set([...lock.excluded, ...manifest.excluded]);
  const aliases = (part: Collected, d: Dependency) => part.rootNames.get(d) ?? [];
  for (const part of [lock, manifest]) {
    part.dependencies = part.dependencies.filter(d => {
      if (!excluded.has(d.name) && !aliases(part, d).some(name => excluded.has(name))) return true;
      part.unsupported++;
      return false;
    });
  }
  const roots = new Map<string, Dependency[]>();
  for (const d of lock.dependencies) {
    for (const key of d.ecosystem === "npm" ? aliases(lock, d) : [d.name]) {
      if (!roots.has(key)) roots.set(key, []);
      roots.get(key)!.push(d);
    }
  }
  const lockedKeys = new Set(lock.dependencies.map(metadataKey));
  const declarations = Map.groupBy(manifest.dependencies, d => d.name);
  const covered = new Set<Dependency>();
  const merged: Dependency[] = [];
  const unmatched: Dependency[] = [];
  const unresolved = "Lockfile compatibility is uncertain. Check this declaration against the resolved version.";
  for (const d of manifest.dependencies) {
    const key = aliases(manifest, d)[0] ?? d.name;
    // Several declarations can resolve to the same release. Their review keys must remain distinct.
    const identify = declarations.get(d.name)!.length > 1 || lockedKeys.has(metadataKey(d));
    if (identify && d.ecosystem === "npm" && !d.declaration && d.declaredRange) {
      const declaration = JSON.stringify(d.name) + ": " + JSON.stringify(d.declaredRange);
      if (declaration.length <= 512) d.declaration = declaration;
    }
    const choices = roots.get(key) ?? [];
    // Bound work per declaration even for many copies of one package.
    const candidates = choices.length > 64 ? [] : choices.filter(entry => entry.name === d.name && markerOf(entry) === markerOf(d));
    const possible = candidates.filter(entry => compatible(d, entry.version!) !== false);
    const match = possible[0];
    if (match && possible.every(entry => entry.version === match.version) && compatible(d, match.version!)) {
      for (const entry of possible) covered.add(entry);
      const combined = { ...d, sourceFile: match.sourceFile, version: match.version, versionSource: match.versionSource };
      notes.set(combined, { declaredIn: d.ecosystem === "npm" ? "package.json" : "requirements.txt" });
      merged.push(combined);
      continue;
    }
    const gap = !choices.length ? "Declaration missing from the selected lockfile. Check whether it is stale."
      : candidates.length && !possible.length ? "Version conflict between declaration and lockfile. The declared version is listed, but the lockfile does not install it. Review both files."
      : !candidates.length && choices.length <= 64 ? "No locked match for this name and condition. Verify which declaration applies."
      : unresolved;
    notes.set(d, { gap });
    unmatched.push(d);
  }
  lock.dependencies = lock.dependencies.filter(d => !covered.has(d));
  manifest.dependencies = [...merged, ...unmatched];
}
