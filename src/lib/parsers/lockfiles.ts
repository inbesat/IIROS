import { Collector, entriesOf, isObject, pythonName, readJson, REGISTRY, text,
  type Collected, type Filename, type Json } from "./collector.ts";
import { readIndented, readToml } from "./formats.ts";

/*
 * Each lockfile names exact versions. An entry is only kept when the file shows that it comes from the public
 * registry, or, where the format never says, when nothing shows otherwise.
 */
const PYPI = /^https:\/\/pypi\.org\/simple\/?$/;
const NPM_REGISTRIES = [REGISTRY, "https://registry.yarnpkg.com/"];
const NAMED = /^((?:@[^/@]+\/)?[^/@]+)@(.+)$/;

function collect(filename: Filename, fill: (collector: Collector) => void): Collected {
  const collector = new Collector(filename);
  // A reader's own message can quote the file.
  try { fill(collector); } catch { throw new Error(filename + " could not be read as a lockfile"); }
  return collector.result;
}

/** "npm:^1.0.0" and "npm:real@^1.0.0" both ask for ^1.0.0. */
const plainRange = (range: string) => /^npm:(?:(?:@[^/@]+\/)?[^/@]+@)?(.*)$/.exec(range)?.[1] ?? range;

export function parseYarnLock(content: string): Collected {
  return collect("yarn.lock", collector => {
    if (/^__metadata:/m.test(content)) readBerry(readIndented(content, "yaml"), collector);
    else readYarnClassic(readIndented(content, "yarn 1"), collector);
  });
}

function descriptors(heading: string): [name: string, range: string][] {
  return (heading.match(/"[^"]*"|[^\s,"][^,"]*/g) ?? []).flatMap(part => {
    const named = NAMED.exec(part.replaceAll('"', "").trim());
    return named ? [[named[1], named[2]] as [string, string]] : [];
  });
}

function readYarnClassic(lock: Json, collector: Collector) {
  const required = new Set<string>();
  for (const [, entry] of Object.entries(lock)) {
    if (!isObject(entry)) throw new Error();
    for (const group of ["dependencies", "optionalDependencies"])
      for (const [name, range] of entriesOf(entry[group])) required.add(name + "@" + range);
  }
  for (const [heading, entry] of Object.entries(lock)) {
    const wanted = descriptors(heading);
    if (!wanted.length || !isObject(entry)) { collector.result.invalid++; continue; }
    const resolved = text(entry.resolved);
    if (wanted.some(([, range]) => /[:/]/.test(plainRange(range))) ||
        (resolved !== null && !NPM_REGISTRIES.some(registry => resolved.startsWith(registry)))) {
      collector.exclude(...wanted.flatMap(([name, range]) => [name, /^npm:((?:@[^/@]+\/)?[^/@]+)@/.exec(range)?.[1] ?? ""]));
      continue;
    }
    const alias = /^npm:((?:@[^/@]+\/)?[^/@]+)@/.exec(wanted[0][1])?.[1];
    // Yarn 1 does not list direct dependencies. A range that no other package asks for must be one.
    const direct = wanted.find(([name, range]) => !required.has(name + "@" + range));
    collector.addLocked(alias ?? wanted[0][0], text(entry.version), direct ? plainRange(direct[1]) : null, !!direct, wanted.map(([name]) => name));
  }
}

function readBerry(lock: Json, collector: Collector) {
  const entries = Object.entries(lock).filter(([heading]) => heading !== "__metadata");
  const resolutionOf = (entry: unknown) => NAMED.exec((isObject(entry) && text(entry.resolution)) || "");
  const direct = new Set<string>();
  const root = new Set<string>();
  for (const [, entry] of entries) {
    if (!isObject(entry) || !resolutionOf(entry)?.[2].startsWith("workspace:")) continue;
    // Older files leave out "npm:" here, but not in the headings.
    for (const [name, range] of entriesOf(entry.dependencies)) {
      const key = name + "@" + (/^[a-z]+:/.test(String(range)) ? range : "npm:" + range);
      direct.add(key);
      if (resolutionOf(entry)?.[2] === "workspace:.") root.add(key);
    }
  }
  for (const [heading, entry] of entries) {
    const resolution = resolutionOf(entry);
    if (!resolution) { collector.result.invalid++; continue; }
    const [, name, source] = resolution;
    if (source === "workspace:.") continue;
    const [, version, archive] = /^npm:([^:]+)(?:::__archiveUrl=(.+))?$/.exec(source) ?? [];
    const wanted = descriptors(heading);
    if (!version || (archive && !archive.startsWith(encodeURIComponent(REGISTRY)))) {
      collector.exclude(name, ...wanted.map(([key]) => key));
      continue;
    }
    const declared = wanted.find(([key, range]) => direct.has(key + "@" + range));
    const roots = wanted.filter(([key, range]) => root.has(key + "@" + range)).map(([key]) => key);
    collector.addLocked(name, version, declared ? plainRange(declared[1]) : null, !!declared, roots);
  }
}

export function parsePnpmLock(content: string): Collected {
  return collect("pnpm-lock.yaml", collector => {
    // Newer versions put pnpm's own packages in a first document.
    const documents = content.split(/^---\s*$/m).filter(part => part.trim());
    if (!documents.length) throw new Error();
    for (const part of documents)
      readPnpm(part.trimStart().startsWith("{") ? readRelaxedJson(part) : readIndented(part, "yaml"), collector);
  });
}

/** Version 13 is JSON with a comma after every last item. */
function readRelaxedJson(content: string): Json {
  const value: unknown = JSON.parse(content.replace(/("[^"\\]*(?:\\.[^"\\]*)*")|,(?=\s*[}\]])/g, (_, string) => string ?? ""));
  if (!isObject(value)) throw new Error();
  return value;
}

function readPnpm(lock: Json, collector: Collector) {
  const major = parseInt(text(lock.lockfileVersion) ?? "", 10);
  if (!major) throw new Error();
  /** Null means that the package does not come from the default registry. */
  const locate = (path: string): [name: string, version: string] | null => {
    if (major < 9 && !path.startsWith("/")) return null;
    const found = major < 6 ? /^\/((?:@[^/]+\/)?[^/]+)\/([^/_]+)/.exec(path) : NAMED.exec(path.replace(/^\//, "").replace(/\(.*$/, ""));
    return found && !/[:/]/.test(found[2]) ? [found[1], found[2]] : null;
  };
  const importers = lock.importers ?? lock.projects;
  const direct = new Map<string, string | null>();
  const roots = new Map<string, string[]>();
  for (const [project, importer] of Object.entries(isObject(importers) ? importers : { ".": lock })) {
    if (!isObject(importer)) continue;
    for (const group of ["dependencies", "devDependencies", "optionalDependencies"]) {
      for (const [name, entry] of entriesOf(importer[group])) {
        const [version, range] = isObject(entry) ? [text(entry.version), text(entry.specifier)]
          : [text(entry), isObject(importer.specifiers) ? text(importer.specifiers[name]) : null];
        const found = version && (/^\d/.test(version) ? [name, version.replace(/[(_].*$/, "")] : locate(version));
        if (found) {
          const key = found.join("@");
          direct.set(key, range && plainRange(range));
          if (project === ".") {
            if (!roots.has(key)) roots.set(key, []);
            roots.get(key)!.push(name);
          }
        } else if (version) collector.result.excluded.add(name);
      }
    }
  }
  for (const [path, entry] of entriesOf(lock.packages)) {
    const resolution = isObject(entry) ? entry.resolution ?? entry : null;
    const field = (name: string) => isObject(resolution) ? text(resolution[name])
      : new RegExp("[{ ]" + name + ": ([^,}]+)").exec(text(resolution) ?? "")?.[1].replace(/^'|'$/g, "") ?? null;
    const tarball = field("tarball");
    const found = locate(path);
    if (!found || !field("integrity") || field("type") || (tarball && !tarball.startsWith(REGISTRY))) {
      collector.exclude(found?.[0] ?? text(isObject(entry) && entry.name) ??
        /(?:^|\/)((?:@[^/@]+\/)?[^/@]+)(?:@|\/)\d/.exec(path)?.[1] ?? "");
      continue;
    }
    const key = found.join("@");
    collector.addLocked(...found, direct.get(key) ?? null, direct.has(key), roots.get(key));
  }
}

function packagesOf(lock: Json): Json[] {
  if (!Array.isArray(lock.package)) throw new Error();
  return lock.package.filter(isObject);
}
const either = (conditions: string[]) => [...new Set(conditions)].join(" or ") || null;

export function parsePoetryLock(content: string): Collected {
  return collect("poetry.lock", collector => {
    const packages = packagesOf(readToml(content));
    const required = new Set(packages.flatMap(p => entriesOf(p.dependencies).map(([name]) => pythonName(name))));
    for (const entry of packages) {
      const source = entry.source;
      if (source !== undefined && !(isObject(source) && source.type === "legacy" && PYPI.test(text(source.url) ?? ""))) {
        collector.exclude(pythonName(text(entry.name) ?? ""));
        continue;
      }
      const name = text(entry.name);
      // Poetry does not list direct dependencies. A package that nothing requires must be one.
      for (const marker of poetryConditions(entry))
        collector.addLockedPython(name, text(entry.version), null, marker, name !== null && !required.has(pythonName(name)));
    }
  });
}

function poetryConditions({ markers, groups }: Json): (string | null)[] {
  if (!isObject(markers)) return [text(markers)];
  const conditions = Object.values(markers).map(text);
  if (Array.isArray(groups) && groups.some(group => !Object.hasOwn(markers, group))) conditions.push(null);
  return conditions.length ? conditions : [null];
}

/** A dependency list in uv.lock only repeats the version when the name alone is not enough. */
const edgeKeys = (name: string, version: string | null) => version === null ? [name] : [name, name + " " + version];

export function parseUvLock(content: string): Collected {
  return collect("uv.lock", collector => {
    const packages = packagesOf(readToml(content));
    const objects = (value: unknown) => (Array.isArray(value) ? value.filter(isObject) : []);
    const groups = (value: unknown) => entriesOf(value).flatMap(([, list]) => objects(list));
    const strings = (list: unknown[]) => list.filter(item => typeof item === "string");
    const sourceOf = (p: Json) => (isObject(p.source) ? p.source : {});
    const localPath = (p: Json) => text(sourceOf(p).editable) ?? text(sourceOf(p).virtual) ?? text(sourceOf(p).directory);

    const direct = new Set<string>();
    const edges: { key: string; marker: string | null }[] = [];
    const declared: Json[] = [];
    for (const p of packages) {
      const isProject = localPath(p) !== null;
      for (const edge of [...objects(p.dependencies), ...groups(p["optional-dependencies"]), ...groups(p["dev-dependencies"])]) {
        const key = edgeKeys(text(edge.name) ?? "", text(edge.version)).at(-1)!;
        edges.push({ key, marker: text(edge.marker) });
        if (isProject) direct.add(key);
      }
      if (isProject && isObject(p.metadata)) declared.push(...objects(p.metadata["requires-dist"]), ...groups(p.metadata["requires-dev"]));
    }
    // Worked out once per name, because a file can repeat a name thousands of times. The cut keeps a condition that is too long too long.
    const conditions = new Map([...Map.groupBy(edges, edge => edge.key)].map(([key, list]) =>
      [key, list.some(edge => !edge.marker) ? null : either(strings(list.map(edge => edge.marker)))!.slice(0, 1000)]));
    const ranges = new Map([...Map.groupBy(declared, entry => text(entry.name) ?? "")].map(([name, list]) =>
      [name, new Set(list.map(entry => text(entry.specifier))).size === 1 ? text(list[0].specifier) : null]));

    for (const entry of packages) {
      if (localPath(entry) === ".") continue;
      if (!PYPI.test(text(sourceOf(entry).registry) ?? "")) { collector.exclude(pythonName(text(entry.name) ?? "")); continue; }
      const name = text(entry.name) ?? "";
      const version = text(entry.version);
      const keys = edgeKeys(name, version);
      const incoming = keys.filter(key => conditions.has(key)).map(key => conditions.get(key) ?? null);
      const conditional = incoming.length > 0 && incoming.every(condition => condition !== null);
      const forks = entry["resolution-markers"];
      collector.addLockedPython(name, version, ranges.get(name) ?? null,
        either(conditional ? strings(incoming) : strings(Array.isArray(forks) ? forks : [])), keys.some(key => direct.has(key)));
    }
  });
}

export function parsePipfileLock(content: string): Collected {
  return collect("Pipfile.lock", collector => {
    const lock = readJson("Pipfile.lock", content);
    const groups = Object.entries(lock).filter(([key, group]) => key !== "_meta" && isObject(group));
    if (!groups.length || (!isObject(lock.default) && !isObject(lock.develop) && !isObject(lock._meta))) throw new Error();
    const sources = isObject(lock._meta) && Array.isArray(lock._meta.sources) ? lock._meta.sources.filter(isObject) : [];
    const [trusted, foreign] = [true, false].map(wanted => sources.filter(s => PYPI.test(text(s.url) ?? "") === wanted).map(s => text(s.name)));
    const official = new Set(trusted.filter(name => !foreign.includes(name)));
    const onlyOfficial = trusted.length > 0 && !foreign.length;
    for (const [name, entry] of groups.flatMap(([, group]) => entriesOf(group))) {
      if (!isObject(entry)) { collector.result.invalid++; continue; }
      const index = text(entry.index);
      // Without an index the package can come from any listed source, and a private name must not be looked up.
      if (["git", "hg", "svn", "bzr", "path", "file", "editable"].some(key => Object.hasOwn(entry, key)) ||
          !(index ? official.has(index) : onlyOfficial)) { collector.exclude(pythonName(name)); continue; }
      const version = /^==\s*([0-9][\w.+!-]*)$/.exec(text(entry.version) ?? "")?.[1] ?? null;
      // Pipenv records the index of direct dependencies only.
      collector.addLockedPython(name, version, null, text(entry.markers), index !== null);
    }
  });
}
