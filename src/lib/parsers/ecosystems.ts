import { Collector, entriesOf, isObject, pythonName, readJson, text, type Collected, type Json } from "./collector.ts";
import { readToml } from "./formats.ts";

const EXACT_SEMVER = /^[=^~]?v?(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)$/;
const STRICT_EXACT = /^={0,3}\s*v?(\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?)$/;
const CLEAN_EXACT = /^(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)$/;

const exactOf = (raw: string | null): string | null => {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/[,|<>!*]/.test(trimmed)) return null;
  const plain = /^={1,3}\s*(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)$/.exec(trimmed)?.[1]
    ?? (/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(trimmed) ? trimmed : null);
  return plain;
};

const addDep = (
  collector: Collector,
  ecosystem: Collected["dependencies"][number]["ecosystem"],
  name: string,
  version: string | null,
  declaredRange: string | null,
  isDirect: boolean,
  sourcePath: string,
  sourceLine?: number,
  evidence?: string,
  locked = false,
) => {
  const versionSource = locked ? "lock" : version ? "exact" : "range";
  collector.add({
    ecosystem, name, version, declaredRange, isDirect, versionSource,
    confidence: locked ? "verified" : "declared",
    discoveryMethod: locked ? "lockfile" : "manifest",
    sourcePath,
    ...(sourceLine !== undefined && { sourceLine }),
    ...(evidence && { evidence: evidence.slice(0, 300) }),
  });
};

// ── Python: pyproject.toml, Pipfile, setup.cfg ───────────────────────────────

function addPythonSpec(collector: Collector, rawSpec: string, sourcePath: string, isDirect = true) {
  const cleaned = rawSpec.replace(/#.*$/, "").trim();
  if (!cleaned) return;
  const [reqPart] = cleaned.split(";");
  const req = reqPart.trim();
  if (!req) return;
  if (/[@/]|:/.test(req)) { collector.exclude(pythonName(/^[\w.-]+/.exec(req)?.[0] ?? "")); return; }
  const match = /^([A-Za-z0-9](?:[\w.-]*[A-Za-z0-9])?)\s*(?:\[[^\]]*\])?\s*(.*)$/.exec(req);
  if (!match) { collector.result.invalid++; return; }
  const range = match[2].trim() || null;
  const pin = range ? /^={2,3}\s*([0-9][\w.+!-]*)$/.exec(range)?.[1] ?? null : null;
  addDep(collector, "PyPI", pythonName(match[1]), pin, range, isDirect, sourcePath, undefined, cleaned);
}

export function parsePyprojectToml(content: string, sourcePath = "pyproject.toml"): Collected {
  const data = readToml(content);
  const collector = new Collector(sourcePath);

  const project = isObject(data.project) ? data.project : null;
  if (project && Array.isArray(project.dependencies)) {
    for (const item of project.dependencies) {
      if (typeof item === "string") addPythonSpec(collector, item, sourcePath);
    }
  }
  if (project && isObject(project["optional-dependencies"])) {
    for (const list of Object.values(project["optional-dependencies"])) {
      if (Array.isArray(list)) for (const item of list) if (typeof item === "string") addPythonSpec(collector, item, sourcePath);
    }
  }
  if (isObject(data["dependency-groups"])) {
    for (const list of Object.values(data["dependency-groups"])) {
      if (Array.isArray(list)) for (const item of list) if (typeof item === "string") addPythonSpec(collector, item, sourcePath);
    }
  }

  const poetry = isObject(data.tool) && isObject(data.tool.poetry) ? data.tool.poetry : null;
  const readPoetryMap = (table: Json) => {
    for (const [name, spec] of Object.entries(table)) {
      if (name.toLowerCase() === "python") continue;
      if (typeof spec === "string") {
        const pin = exactOf(spec);
        addDep(collector, "PyPI", pythonName(name), pin, spec.trim() || null, true, sourcePath, undefined, `${name} = "${spec}"`);
      } else if (isObject(spec)) {
        if (spec.path || spec.git || spec.url) { collector.exclude(pythonName(name)); continue; }
        const ver = text(spec.version);
        const pin = exactOf(ver);
        addDep(collector, "PyPI", pythonName(name), pin, ver, true, sourcePath, undefined, `${name} (pyproject.toml)`);
      }
    }
  };
  if (poetry && isObject(poetry.dependencies)) readPoetryMap(poetry.dependencies);
  if (poetry && isObject(poetry["dev-dependencies"])) readPoetryMap(poetry["dev-dependencies"]);
  if (poetry && isObject(poetry.group)) {
    for (const group of Object.values(poetry.group)) {
      if (isObject(group) && isObject(group.dependencies)) readPoetryMap(group.dependencies);
    }
  }
  return collector.result;
}

export function parsePipfile(content: string, sourcePath = "Pipfile"): Collected {
  const data = readToml(content);
  const collector = new Collector(sourcePath);
  for (const section of ["packages", "dev-packages"]) {
    const map = isObject(data[section]) ? data[section] : null;
    if (!map) continue;
    for (const [name, spec] of Object.entries(map)) {
      if (typeof spec === "string") {
        const pin = exactOf(spec);
        addDep(collector, "PyPI", pythonName(name), pin, spec === "*" ? null : spec, true, sourcePath, undefined, `${name} = "${spec}"`);
      } else if (isObject(spec)) {
        if (spec.path || spec.git || spec.file) { collector.exclude(pythonName(name)); continue; }
        const ver = text(spec.version);
        const pin = exactOf(ver);
        addDep(collector, "PyPI", pythonName(name), pin, ver && ver !== "*" ? ver : null, true, sourcePath, undefined, `${name} (Pipfile)`);
      }
    }
  }
  return collector.result;
}

export function parseSetupCfg(content: string, sourcePath = "setup.cfg"): Collected {
  const collector = new Collector(sourcePath);
  let section = "";
  let inInstallRequires = false;
  for (const raw of content.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    const secMatch = /^\[([^\]]+)\]$/.exec(trimmed);
    if (secMatch) {
      section = secMatch[1].trim().toLowerCase();
      inInstallRequires = false;
      continue;
    }
    if (section === "options") {
      if (/^install_requires\s*=/.test(trimmed)) {
        inInstallRequires = true;
        const inline = trimmed.slice(trimmed.indexOf("=") + 1).trim();
        if (inline) addPythonSpec(collector, inline, sourcePath);
      } else if (inInstallRequires && /^\s+/.test(raw)) {
        addPythonSpec(collector, trimmed, sourcePath);
      } else if (/^[A-Za-z0-9_.-]+\s*=/.test(trimmed)) {
        inInstallRequires = false;
      }
    } else if (section === "options.extras_require" && /^\s+/.test(raw)) {
      addPythonSpec(collector, trimmed, sourcePath);
    }
  }
  return collector.result;
}

// ── Rust: Cargo.toml, Cargo.lock ─────────────────────────────────────────────

export function parseCargoToml(content: string, sourcePath = "Cargo.toml"): Collected {
  const data = readToml(content);
  const collector = new Collector(sourcePath);
  const tables = [
    data.dependencies,
    data["dev-dependencies"],
    data["build-dependencies"],
    isObject(data.workspace) ? data.workspace.dependencies : null,
  ];
  for (const table of tables) {
    if (!isObject(table)) continue;
    for (const [name, spec] of Object.entries(table)) {
      if (typeof spec === "string") {
        const pin = CLEAN_EXACT.exec(spec.trim())?.[1] ?? null;
        addDep(collector, "crates.io", name, pin, spec.trim() || null, true, sourcePath, undefined, `${name} = "${spec}"`);
      } else if (isObject(spec)) {
        if (spec.path || spec.git || spec.workspace === "true") { collector.exclude(name); continue; }
        const ver = text(spec.version);
        const pin = ver ? CLEAN_EXACT.exec(ver.trim())?.[1] ?? null : null;
        const pkgName = text(spec.package) ?? name;
        addDep(collector, "crates.io", pkgName, pin, ver, true, sourcePath, undefined, `${name} (Cargo.toml)`);
      }
    }
  }
  return collector.result;
}

export function parseCargoLock(content: string, sourcePath = "Cargo.lock"): Collected {
  const data = readToml(content);
  const collector = new Collector(sourcePath);
  const pkgs = Array.isArray(data.package) ? data.package : [];
  for (const pkg of pkgs) {
    if (!isObject(pkg)) continue;
    const name = text(pkg.name);
    const version = text(pkg.version);
    const source = text(pkg.source);
    // Only crates from crates.io registry; skip local workspace crates and git dependencies.
    if (!source || !source.startsWith("registry+")) continue;
    if (!name || !version || !CLEAN_EXACT.test(version)) { collector.result.invalid++; continue; }
    addDep(collector, "crates.io", name, version, version, false, sourcePath, undefined, `${name} ${version}`, true);
  }
  return collector.result;
}

// ── Go: go.mod, go.sum ───────────────────────────────────────────────────────

export function parseGoMod(content: string, sourcePath = "go.mod"): Collected {
  const collector = new Collector(sourcePath);
  const lines = content.split(/\r?\n/);
  let inRequire = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const commentAt = raw.indexOf("//");
    const comment = commentAt >= 0 ? raw.slice(commentAt + 2) : "";
    const line = (commentAt >= 0 ? raw.slice(0, commentAt) : raw).trim();
    if (!line) continue;
    if (inRequire) {
      if (line === ")") { inRequire = false; continue; }
      const m = /^([A-Za-z0-9._~/-]+)\s+(v[0-9][^\s]*)$/.exec(line);
      if (m) {
        const ver = m[2].replace(/^v/, "").replace(/\+incompatible$/, "");
        const direct = !/\bindirect\b/i.test(comment);
        addDep(collector, "Go", m[1], ver, m[2], direct, sourcePath, i + 1, `${m[1]} ${m[2]}`);
      }
      continue;
    }
    if (/^require\s*\($/.test(line)) { inRequire = true; continue; }
    const single = /^require\s+([A-Za-z0-9._~/-]+)\s+(v[0-9][^\s]*)$/.exec(line);
    if (single) {
      const ver = single[2].replace(/^v/, "").replace(/\+incompatible$/, "");
      const direct = !/\bindirect\b/i.test(comment);
      addDep(collector, "Go", single[1], ver, single[2], direct, sourcePath, i + 1, `${single[1]} ${single[2]}`);
    }
  }
  return collector.result;
}

export function parseGoSum(content: string, sourcePath = "go.sum"): Collected {
  const collector = new Collector(sourcePath);
  const seen = new Set<string>();
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z0-9._~/-]+)\s+(v[0-9][^\s/]+)(?:\/go\.mod)?\s+h1:/.exec(lines[i].trim());
    if (!m) continue;
    const key = `${m[1]}@${m[2]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ver = m[2].replace(/^v/, "").replace(/\+incompatible$/, "");
    addDep(collector, "Go", m[1], ver, m[2], false, sourcePath, i + 1, `${m[1]} ${m[2]}`, true);
  }
  return collector.result;
}

// ── Java: pom.xml, build.gradle, build.gradle.kts ────────────────────────────

const stripXmlComments = (xml: string) =>
  xml.replace(/<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");

const xmlTag = (block: string, tag: string) => {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, "i").exec(block);
  return m ? m[1].trim() : null;
};

export function parsePomXml(content: string, sourcePath = "pom.xml"): Collected {
  const collector = new Collector(sourcePath);
  // Refuse XML with DTD/ENTITY declarations to avoid entity-expansion patterns.
  if (/<!(?:DOCTYPE|ENTITY)/i.test(content)) throw new Error("XML entity declarations are not supported");
  const clean = stripXmlComments(content);
  const props: Record<string, string> = Object.create(null);
  const propsBlock = /<properties(?:\s[^>]*)?>([\s\S]*?)<\/properties>/i.exec(clean)?.[1];
  if (propsBlock) {
    for (const m of propsBlock.matchAll(/<([A-Za-z0-9_.-]+)>([^<]+)<\/\1>/g)) {
      props[m[1]] = m[2].trim();
    }
  }
  const projectVersion = xmlTag(clean.replace(/<dependencies[\s\S]*?<\/dependencies>/gi, ""), "version");
  if (projectVersion) props["project.version"] = projectVersion;

  const resolveProp = (value: string | null) => {
    if (!value) return null;
    const m = /^\$\{([^}]+)\}$/.exec(value);
    return m ? (props[m[1]] ?? value) : value;
  };

  for (const depBlock of clean.matchAll(/<dependency(?:\s[^>]*)?>([\s\S]*?)<\/dependency>/gi)) {
    const groupId = resolveProp(xmlTag(depBlock[1], "groupId"));
    const artifactId = resolveProp(xmlTag(depBlock[1], "artifactId"));
    if (!groupId || !artifactId || /\$\{/.test(groupId) || /\$\{/.test(artifactId)) { collector.result.invalid++; continue; }
    const rawVer = resolveProp(xmlTag(depBlock[1], "version"));
    const isUnresolved = !rawVer || /\$\{/.test(rawVer);
    const pin = !isUnresolved && rawVer ? STRICT_EXACT.exec(rawVer)?.[1] ?? null : null;
    const name = `${groupId}:${artifactId}`;
    addDep(collector, "Maven", name, pin, rawVer, true, sourcePath, undefined, `${name}${rawVer ? ":" + rawVer : ""}`);
  }
  return collector.result;
}

export function parseGradle(content: string, sourcePath = "build.gradle"): Collected {
  const collector = new Collector(sourcePath);
  // Strip line and block comments safely without executing Gradle code.
  const stripped = content.replace(/\/\*[\s\S]*?\*\//g, m => "\n".repeat((m.match(/\n/g) ?? []).length));
  const lines = stripped.split(/\r?\n/);
  const configPattern = /\b(?:implementation|api|compileOnly|runtimeOnly|testImplementation|testRuntimeOnly|compile|annotationProcessor)\b/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\/\/.*$/, "").trim();
    if (!line || !configPattern.test(line) || /\bproject\s*\(/.test(line)) continue;
    // String notation: implementation("group:artifact:version") or implementation 'group:artifact:version'
    const strMatch = configPattern.source && /["']([A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+)(?::([^"'\s$]+))?["']/.exec(line);
    if (strMatch) {
      const name = strMatch[1];
      const ver = strMatch[2]?.trim() || null;
      const pin = ver ? STRICT_EXACT.exec(ver)?.[1] ?? null : null;
      addDep(collector, "Maven", name, pin, ver, true, sourcePath, i + 1, line.slice(0, 140));
      continue;
    }
    // Map notation: group: '...', name: '...', version: '...'
    const g = /\bgroup\s*[:=]\s*["']([A-Za-z0-9_.-]+)["']/.exec(line)?.[1];
    const n = /\bname\s*[:=]\s*["']([A-Za-z0-9_.-]+)["']/.exec(line)?.[1];
    const v = /\bversion\s*[:=]\s*["']([^"'\s$]+)["']/.exec(line)?.[1] ?? null;
    if (g && n) {
      const pin = v ? STRICT_EXACT.exec(v)?.[1] ?? null : null;
      addDep(collector, "Maven", `${g}:${n}`, pin, v, true, sourcePath, i + 1, line.slice(0, 140));
    }
  }
  return collector.result;
}

// ── .NET: *.csproj, packages.config, packages.lock.json ──────────────────────

function xmlAttr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attrs);
  return (m?.[1] ?? m?.[2] ?? "").trim() || null;
}

export function parseCsproj(content: string, sourcePath = "project.csproj"): Collected {
  const collector = new Collector(sourcePath);
  if (/<!(?:DOCTYPE|ENTITY)/i.test(content)) throw new Error("XML entity declarations are not supported");
  const clean = stripXmlComments(content);
  for (const m of clean.matchAll(/<PackageReference\b([^>]*?)(?:\/>|>([\s\S]*?)<\/PackageReference>)/gi)) {
    const id = xmlAttr(m[1], "Include");
    if (!id) continue;
    const ver = xmlAttr(m[1], "Version") ?? (m[2] ? xmlTag(m[2], "Version") : null);
    const pin = ver && !/\$\(/.test(ver) ? STRICT_EXACT.exec(ver)?.[1] ?? null : null;
    addDep(collector, "NuGet", id, pin, ver, true, sourcePath, undefined, `${id}${ver ? " " + ver : ""}`);
  }
  return collector.result;
}

export function parsePackagesConfig(content: string, sourcePath = "packages.config"): Collected {
  const collector = new Collector(sourcePath);
  if (/<!(?:DOCTYPE|ENTITY)/i.test(content)) throw new Error("XML entity declarations are not supported");
  const clean = stripXmlComments(content);
  for (const m of clean.matchAll(/<package\b([^>]*?)\/?>/gi)) {
    const id = xmlAttr(m[1], "id");
    const ver = xmlAttr(m[1], "version");
    if (!id) continue;
    const pin = ver ? STRICT_EXACT.exec(ver)?.[1] ?? null : null;
    addDep(collector, "NuGet", id, pin, ver, true, sourcePath, undefined, `${id}${ver ? " " + ver : ""}`);
  }
  return collector.result;
}

export function parsePackagesLockJson(content: string, sourcePath = "packages.lock.json"): Collected {
  const data = readJson("package-lock.json", content);
  const collector = new Collector(sourcePath);
  const deps = isObject(data.dependencies) ? data.dependencies : null;
  if (!deps) return collector.result;
  for (const framework of Object.values(deps)) {
    if (!isObject(framework)) continue;
    for (const [name, entry] of Object.entries(framework)) {
      if (!isObject(entry)) continue;
      if (entry.type === "Project") continue;
      const ver = text(entry.resolved);
      const pin = ver ? STRICT_EXACT.exec(ver)?.[1] ?? null : null;
      addDep(collector, "NuGet", name, pin, ver, entry.type === "Direct", sourcePath, undefined, `${name} ${ver ?? ""}`, true);
    }
  }
  return collector.result;
}

// ── PHP: composer.json, composer.lock ────────────────────────────────────────

const isPhpPlatformReq = (name: string) =>
  name === "php" || name === "php-64bit" || name.startsWith("ext-") || name.startsWith("lib-") || name.startsWith("composer-");

export function parseComposerJson(content: string, sourcePath = "composer.json"): Collected {
  const data = readJson("package.json", content);
  const collector = new Collector(sourcePath);
  for (const group of ["require", "require-dev"]) {
    for (const [name, value] of entriesOf(data[group])) {
      if (isPhpPlatformReq(name)) continue;
      const raw = text(value);
      if (!raw) { collector.result.invalid++; continue; }
      const pin = exactOf(raw);
      addDep(collector, "Packagist", name, pin, raw.trim() || null, true, sourcePath, undefined, `${name}: ${raw}`);
    }
  }
  return collector.result;
}

export function parseComposerLock(content: string, sourcePath = "composer.lock"): Collected {
  const data = readJson("package-lock.json", content);
  const collector = new Collector(sourcePath);
  for (const group of ["packages", "packages-dev"]) {
    const list = Array.isArray(data[group]) ? data[group] : [];
    for (const item of list) {
      if (!isObject(item)) continue;
      const name = text(item.name);
      const rawVer = text(item.version);
      if (!name || !rawVer || isPhpPlatformReq(name)) continue;
      const normalized = rawVer.replace(/^v/i, "");
      const pin = CLEAN_EXACT.exec(normalized)?.[1] ?? null;
      if (!pin) continue;
      addDep(collector, "Packagist", name, pin, rawVer, false, sourcePath, undefined, `${name} ${rawVer}`, true);
    }
  }
  return collector.result;
}

// ── Ruby: Gemfile, Gemfile.lock ──────────────────────────────────────────────

export function parseGemfile(content: string, sourcePath = "Gemfile"): Collected {
  const collector = new Collector(sourcePath);
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/#.*$/, "").trim();
    if (!line.startsWith("gem ")) continue;
    if (/\b(?:path|git|github)\s*:/.test(line)) { collector.result.unsupported++; continue; }
    const m = /^gem\s+["']([A-Za-z0-9_.-]+)["'](?:\s*,\s*["']([^"']+)["'])?/.exec(line);
    if (!m) continue;
    const range = m[2]?.trim() || null;
    const pin = range ? (EXACT_SEMVER.exec(range)?.[1] ?? null) : null;
    addDep(collector, "RubyGems", m[1], range && !/[~><!]/.test(range) ? pin : null, range, true, sourcePath, i + 1, line.slice(0, 140));
  }
  return collector.result;
}

export function parseGemfileLock(content: string, sourcePath = "Gemfile.lock"): Collected {
  const collector = new Collector(sourcePath);
  const direct = new Set<string>();
  const specs: { name: string; version: string; line: number }[] = [];
  let section = "";
  let inSpecs = false;
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) { if (section !== "GEM") inSpecs = false; continue; }
    if (!raw.startsWith(" ")) {
      section = trimmed;
      inSpecs = false;
      continue;
    }
    if (section === "GEM") {
      if (trimmed === "specs:") { inSpecs = true; continue; }
      if (inSpecs && /^ {4}[A-Za-z0-9_.-]+\s+\([^)]+\)$/.test(raw)) {
        const m = /^ {4}([A-Za-z0-9_.-]+)\s+\(([^)]+)\)$/.exec(raw);
        if (m) specs.push({ name: m[1], version: m[2], line: i + 1 });
      }
    } else if (section === "DEPENDENCIES") {
      const m = /^ {2}([A-Za-z0-9_.-]+)/.exec(raw);
      if (m) direct.add(m[1]);
    }
  }
  for (const s of specs) {
    const pin = CLEAN_EXACT.exec(s.version)?.[1] ?? null;
    if (!pin) continue;
    addDep(collector, "RubyGems", s.name, pin, s.version, direct.has(s.name), sourcePath, s.line, `${s.name} (${s.version})`, true);
  }
  return collector.result;
}
