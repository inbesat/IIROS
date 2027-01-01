import { anyPackageName, packageName, version as versionText } from "../mcp/io.ts";
import type { Dependency } from "../schemas/ports.ts";
import type { ScanRequest } from "../schemas/scan.ts";

export type Filename = Extract<ScanRequest, { inputType: "manifest_text" }>["manifestFilename"];
export type Collected = {
  dependencies: Dependency[]; unsupported: number; invalid: number;
  // These indexes stay local to the parser. Never send excluded names to a provider.
  excluded: Set<string>; rootNames: Map<Dependency, string[]>;
  /** Only from package.json. */
  packageManager?: "npm" | "yarn" | "pnpm" | "bun"; workspaces?: boolean; overridden?: number;
};
type Entry = Pick<Dependency, "ecosystem" | "name" | "version" | "declaredRange" | "isDirect" | "versionSource" | "declaration"
  | "confidence" | "discoveryMethod" | "sourcePath" | "sourceLine" | "evidence">;
export type Json = Record<string, unknown>;

export const NPM_EXACT = /^=?v?(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)$/;
export const REGISTRY = "https://registry.npmjs.org/";

export const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const text = (value: unknown) => (typeof value === "string" ? value : null);
export const entriesOf = (value: unknown) => (isObject(value) ? Object.entries(value) : []);

export function readJson(filename: Filename, content: string): Json {
  let value: unknown;
  try { value = JSON.parse(content); } catch { /* The parser's message can quote the file. */ }
  if (!isObject(value)) throw new Error(filename + " is not a JSON object");
  return value;
}

/** PyPI treats these spellings as one package. */
export const pythonName = (name: string) => name.toLowerCase().replace(/[-_.]+/g, "-");

export class Collector {
  readonly result: Collected = { dependencies: [], unsupported: 0, invalid: 0, excluded: new Set(), rootNames: new Map() };
  readonly sourceFile: string;
  constructor(sourceFile: string) { this.sourceFile = sourceFile; }

  exclude(...names: string[]) {
    this.result.unsupported++;
    for (const name of names) if (name) this.result.excluded.add(name);
  }

  add(entry: Entry, rootNames: string[] = []) {
    const validName = entry.ecosystem === "npm" || entry.ecosystem === "PyPI"
      ? packageName.safeParse(entry.name).success && !entry.name.startsWith("_")
      : anyPackageName.safeParse(entry.name).success;
    if ((entry.declaration?.length ?? 0) > 512 || !validName ||
        (entry.version !== null && !versionText.safeParse(entry.version).success) ||
        (entry.declaredRange?.length ?? 0) > 512) this.result.invalid++;
    else {
      const confidence = entry.confidence ?? (entry.versionSource === "lock" ? "verified"
        : entry.versionSource === "inferred" ? "inferred"
        : entry.versionSource === "unresolved" ? "unresolved" : "declared");
      const discoveryMethod = entry.discoveryMethod ?? (entry.versionSource === "lock" ? "lockfile"
        : entry.versionSource === "replay" ? "replay" : "manifest");
      const dependency: Dependency = { ...entry, confidence, discoveryMethod, sourceFile: this.sourceFile };
      this.result.dependencies.push(dependency);
      if (rootNames.length) this.result.rootNames.set(dependency, rootNames);
    }
  }

  /** One exact Python version. A condition the lockfile states is kept as text and never evaluated. */
  addLockedPython(name: string | null, version: string | null, range: string | null, condition: string | null, isDirect: boolean) {
    if (condition && /[@\p{Cc}]/u.test(condition)) { this.result.unsupported++; return; }
    if (!name || !version || !/^[A-Za-z0-9](?:[\w.-]*[A-Za-z0-9])?$/.test(name)) { this.result.invalid++; return; }
    // Replacing different conditions with a common placeholder would merge their declarations.
    if (condition !== null && (!condition.trim() || condition.length > 400)) { this.result.invalid++; return; }
    this.add({ ecosystem: "PyPI", name: pythonName(name), version, isDirect, versionSource: "lock",
      declaredRange: [range, condition && "; " + condition].filter(Boolean).join(" ") || null });
  }

  addLocked(name: string, version: string | null, declaredRange: string | null, isDirect: boolean, rootNames: string[] = []) {
    const exact = version && NPM_EXACT.exec(version)?.[1];
    if (exact) this.add({ ecosystem: "npm", name, version: exact, declaredRange, isDirect, versionSource: "lock" }, rootNames);
    else this.result.invalid++;
  }
}

/** "npm:real@range" installs a different package under a local name. */
export function resolveAlias(name: string, range: string): [name: string, range: string] {
  const alias = /^npm:((?:@[^/@]+\/)?[^/@]+)(?:@(.*))?$/.exec(range);
  return alias ? [alias[1], alias[2] ?? "*"] : [name, range];
}

