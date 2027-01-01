import type { RepositoryTreeEntry } from "../schemas/ports.ts";

/** Directories containing generated artifacts, caches, or vendored dependencies. */
const EXCLUDED_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "out", ".next", ".nuxt", ".output",
  "target", "vendor", "__pycache__", ".venv", "venv", "env", ".tox",
  ".pytest_cache", ".mypy_cache", ".ruff_cache", "coverage", "bin", "obj",
  ".gradle", ".idea", ".vscode", "pods", "carthage", "deriveddata",
  "bower_components", "third_party", ".terraform", "site-packages", "eggs",
  ".eggs", ".cache", "storybook-static",
]);

export type ManifestKind =
  | "package.json" | "package-lock.json" | "yarn.lock" | "pnpm-lock.yaml"
  | "requirements.txt" | "pyproject.toml" | "Pipfile" | "Pipfile.lock" | "poetry.lock" | "uv.lock" | "setup.cfg"
  | "Cargo.toml" | "Cargo.lock"
  | "go.mod" | "go.sum"
  | "pom.xml" | "build.gradle" | "build.gradle.kts"
  | "csproj" | "packages.config" | "packages.lock.json"
  | "composer.json" | "composer.lock"
  | "Gemfile" | "Gemfile.lock";

export type ManifestEcosystem = "npm" | "PyPI" | "crates.io" | "Go" | "Maven" | "NuGet" | "Packagist" | "RubyGems";

export type DiscoveredManifest = {
  path: string;
  dir: string;
  basename: string;
  kind: ManifestKind;
  ecosystem: ManifestEcosystem;
  isLock: boolean;
  depth: number;
};

const EXACT_MANIFESTS: Record<string, { kind: ManifestKind; ecosystem: ManifestEcosystem; isLock: boolean }> = {
  "package.json": { kind: "package.json", ecosystem: "npm", isLock: false },
  "package-lock.json": { kind: "package-lock.json", ecosystem: "npm", isLock: true },
  "yarn.lock": { kind: "yarn.lock", ecosystem: "npm", isLock: true },
  "pnpm-lock.yaml": { kind: "pnpm-lock.yaml", ecosystem: "npm", isLock: true },
  "pyproject.toml": { kind: "pyproject.toml", ecosystem: "PyPI", isLock: false },
  "pipfile": { kind: "Pipfile", ecosystem: "PyPI", isLock: false },
  "pipfile.lock": { kind: "Pipfile.lock", ecosystem: "PyPI", isLock: true },
  "poetry.lock": { kind: "poetry.lock", ecosystem: "PyPI", isLock: true },
  "uv.lock": { kind: "uv.lock", ecosystem: "PyPI", isLock: true },
  "setup.cfg": { kind: "setup.cfg", ecosystem: "PyPI", isLock: false },
  "cargo.toml": { kind: "Cargo.toml", ecosystem: "crates.io", isLock: false },
  "cargo.lock": { kind: "Cargo.lock", ecosystem: "crates.io", isLock: true },
  "go.mod": { kind: "go.mod", ecosystem: "Go", isLock: false },
  "go.sum": { kind: "go.sum", ecosystem: "Go", isLock: true },
  "pom.xml": { kind: "pom.xml", ecosystem: "Maven", isLock: false },
  "build.gradle": { kind: "build.gradle", ecosystem: "Maven", isLock: false },
  "build.gradle.kts": { kind: "build.gradle.kts", ecosystem: "Maven", isLock: false },
  "packages.config": { kind: "packages.config", ecosystem: "NuGet", isLock: false },
  "packages.lock.json": { kind: "packages.lock.json", ecosystem: "NuGet", isLock: true },
  "composer.json": { kind: "composer.json", ecosystem: "Packagist", isLock: false },
  "composer.lock": { kind: "composer.lock", ecosystem: "Packagist", isLock: true },
  "gemfile": { kind: "Gemfile", ecosystem: "RubyGems", isLock: false },
  "gemfile.lock": { kind: "Gemfile.lock", ecosystem: "RubyGems", isLock: true },
};

const EXT_LANGUAGES: Record<string, string> = {
  ".ts": "TypeScript", ".tsx": "TypeScript", ".mts": "TypeScript", ".cts": "TypeScript",
  ".js": "JavaScript", ".jsx": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript",
  ".py": "Python", ".pyw": "Python",
  ".rs": "Rust",
  ".go": "Go",
  ".java": "Java", ".kt": "Kotlin", ".kts": "Kotlin",
  ".cs": "C#", ".fs": "F#",
  ".php": "PHP",
  ".rb": "Ruby",
  ".c": "C", ".h": "C/C++", ".cpp": "C++", ".cc": "C++", ".hpp": "C++",
  ".swift": "Swift", ".dart": "Dart", ".ex": "Elixir", ".exs": "Elixir",
  ".sh": "Shell", ".bash": "Shell",
};

/** Unsupported manifest files recognised so we can report honest ecosystem gaps. */
const UNSUPPORTED_MANIFEST_NAMES = new Set([
  "pubspec.yaml", "pubspec.lock", "mix.exs", "mix.lock", "package.swift", "podfile", "podfile.lock",
  "cmakeLists.txt", "cmakelists.txt", "build.sbt", "deps.edn", "project.clj", "shard.yml", "rebar.config",
  "conanfile.txt", "conanfile.py", "vcpkg.json", "bun.lock", "bun.lockb", "deno.json", "deno.jsonc",
]);

export const MAX_MANIFESTS = 24;
export const MAX_INFER_FILES = 30;
export const MAX_SOURCE_FILE_BYTES = 128 * 1024;
export const MAX_MANIFEST_DEPTH = 6;

export function isExcludedPath(path: string): boolean {
  const parts = path.split("/");
  // Ignore directories along the path, leaving the filename itself intact.
  for (let i = 0; i < parts.length - 1; i++) {
    if (EXCLUDED_DIRS.has(parts[i].toLowerCase())) return true;
  }
  return false;
}

const dirOf = (path: string) => {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
};
const baseOf = (path: string) => {
  const i = path.lastIndexOf("/");
  return i < 0 ? path : path.slice(i + 1);
};
const depthOf = (path: string) => path.split("/").length - 1;

export function classifyManifest(path: string): DiscoveredManifest | null {
  const base = baseOf(path);
  const lower = base.toLowerCase();
  const depth = depthOf(path);
  if (depth > MAX_MANIFEST_DEPTH) return null;

  const exact = EXACT_MANIFESTS[lower];
  if (exact) {
    return { path, dir: dirOf(path), basename: base, kind: exact.kind, ecosystem: exact.ecosystem, isLock: exact.isLock, depth };
  }
  // Match requirements*.txt (e.g. requirements-dev.txt, requirements/prod.txt, requirements_base.txt).
  if (/^requirements(?:[-_a-z0-9]*)?\.txt$/i.test(base) && !/test/i.test(dirOf(path))) {
    return { path, dir: dirOf(path), basename: base, kind: "requirements.txt", ecosystem: "PyPI", isLock: false, depth };
  }
  if (/\.csproj$/i.test(base)) {
    return { path, dir: dirOf(path), basename: base, kind: "csproj", ecosystem: "NuGet", isLock: false, depth };
  }
  // Also recognise requirements/*.txt folders.
  const dir = dirOf(path);
  if (dir.split("/").at(-1)?.toLowerCase() === "requirements" && /\.txt$/i.test(base) && !/constraint/i.test(base)) {
    return { path, dir, basename: base, kind: "requirements.txt", ecosystem: "PyPI", isLock: false, depth };
  }
  return null;
}

export type TreePlan = {
  languages: string[];
  manifests: DiscoveredManifest[];
  unsupportedManifests: string[];
  inferCandidates: { path: string; kind: "python" | "js" | "shell" | "config" }[];
  localPythonModules: Set<string>;
  manifestOverflow: number;
};

/** Inspects a repository tree without fetching file contents, returning prioritized manifests and static inference candidates. */
export function planRepositoryTree(entries: RepositoryTreeEntry[]): TreePlan {
  const languageSet = new Set<string>();
  const manifests: DiscoveredManifest[] = [];
  const unsupportedManifests: string[] = [];
  const pythonFiles: string[] = [];
  const jsFiles: string[] = [];
  const configFiles: string[] = [];
  const shellFiles: string[] = [];
  const localPythonModules = new Set<string>();

  for (const entry of entries) {
    if (isExcludedPath(entry.path)) continue;
    const base = baseOf(entry.path);
    const lower = base.toLowerCase();
    const depth = depthOf(entry.path);

    if (entry.type === "tree") {
      if (depth <= 1) localPythonModules.add(base.replace(/[^a-zA-Z0-9_]/g, "_"));
      continue;
    }

    const dot = lower.lastIndexOf(".");
    if (dot >= 0) {
      const lang = EXT_LANGUAGES[lower.slice(dot)];
      if (lang) languageSet.add(lang);
    }

    if (lower.endsWith(".py") && (entry.size === undefined || entry.size <= MAX_SOURCE_FILE_BYTES)) {
      const stem = base.slice(0, -3);
      if (stem !== "__init__") localPythonModules.add(stem);
      if (depth <= 4 && !/(?:^|\/)(?:tests?|__tests__|fixtures|examples?)\//i.test(entry.path)) pythonFiles.push(entry.path);
      else if (depth <= 2) pythonFiles.push(entry.path);
    } else if (/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(lower) && !/\.d\.ts$/i.test(lower) &&
        !/\.(?:test|spec|min)\./i.test(lower) && (entry.size === undefined || entry.size <= MAX_SOURCE_FILE_BYTES)) {
      if (depth <= 4) jsFiles.push(entry.path);
    } else if (/^dockerfile(?:\.[a-z0-9_-]+)?$/i.test(base) ||
        (/\.github\/workflows\/.+\.ya?ml$/i.test(entry.path))) {
      if (entry.size === undefined || entry.size <= MAX_SOURCE_FILE_BYTES) configFiles.push(entry.path);
    } else if (/\.(?:sh|bash)$/i.test(lower) && depth <= 3 && (entry.size === undefined || entry.size <= MAX_SOURCE_FILE_BYTES)) {
      shellFiles.push(entry.path);
    }

    const manifest = classifyManifest(entry.path);
    if (manifest) {
      manifests.push(manifest);
    } else if (UNSUPPORTED_MANIFEST_NAMES.has(lower) && depth <= 3) {
      unsupportedManifests.push(entry.path);
    }
  }

  // Prioritize root manifests, then shallowest paths, then lockfiles before manifests.
  manifests.sort((a, b) => a.depth - b.depth || Number(b.isLock) - Number(a.isLock) || a.path.localeCompare(b.path));
  const manifestOverflow = Math.max(0, manifests.length - MAX_MANIFESTS);
  const selectedManifests = manifests.slice(0, MAX_MANIFESTS);

  // Sort inference candidates shallowest-first, capping total fetched files.
  const sortShallow = (list: string[]) => [...new Set(list)].sort((a, b) => depthOf(a) - depthOf(b) || a.localeCompare(b));
  const candidates: TreePlan["inferCandidates"] = [
    ...sortShallow(pythonFiles).slice(0, 16).map(path => ({ path, kind: "python" as const })),
    ...sortShallow(jsFiles).slice(0, 10).map(path => ({ path, kind: "js" as const })),
    ...sortShallow(configFiles).slice(0, 4).map(path => ({ path, kind: "config" as const })),
    ...sortShallow(shellFiles).slice(0, 4).map(path => ({ path, kind: "shell" as const })),
  ].slice(0, MAX_INFER_FILES);

  return {
    languages: [...languageSet].sort(),
    manifests: selectedManifests,
    unsupportedManifests: [...new Set(unsupportedManifests)].sort().slice(0, 12),
    inferCandidates: candidates,
    localPythonModules,
    manifestOverflow,
  };
}
