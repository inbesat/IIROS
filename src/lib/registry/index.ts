import { z } from "zod";
import { packageName, version as registryVersion } from "../mcp/io.ts";
import { NPM_EXACT, pythonName as normalize } from "../parsers/collector.ts";
import type { Dependency, Release, ReleaseEvidence, ScanContext } from "../schemas/ports.ts";
import type { RepoMetadata } from "../schemas/scan.ts";
import { compareVersions, parseVersion, resolveRange, selectBaseline, time } from "./versions.ts";

const DAY = 86400000;
const NEW_DEPENDENCY_LIMIT = 5;
// Produck asks GitHub for ten tags, or one after a rejected page size.
const TAG_PAGE = 10;
const HOOKS = ["preinstall", "install", "postinstall"];

const record = z.record(z.string(), z.unknown());
const npmDocument = z.object({ name: z.string(), time: z.record(z.string(), z.string()), versions: z.record(z.string(), record) });
const pypiFile = z.object({ filename: z.string(), yanked: z.union([z.boolean(), z.string()]).optional(), "upload-time": z.string().optional(), provenance: z.string().nullish() });
const pypiIndex = z.object({ name: z.string(), versions: z.array(z.string()), files: z.array(pypiFile) });
const pypiVersion = z.object({ info: record.and(z.object({ name: z.string(), version: z.string(), requires_dist: z.array(z.string()).nullish() })) });
const tagList = z.array(z.object({ name: z.string() }));

const objectOf = (value: unknown) => record.safeParse(value).data ?? null;
const textOf = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const isoDate = (value: string | null | undefined) => {
  const date = time(value);
  return date === null ? null : new Date(date).toISOString();
};
const earliest = (dates: (string | null | undefined)[]) => dates.map(isoDate).filter(d => d !== null).sort()[0] ?? null;

type Project = {
  /** Every version with a date, including removed ones. */
  distributions?(version: string): NonNullable<RepoMetadata["distributions"]>;
  dates: { version: string; publishedAt: string | null }[];
  /** An outline skips anything that needs a request of its own. */
  read(version: string, outline?: boolean): Promise<Release | null>;
  repoUrl(version: string): string | null;
  maintainerCount(version: string): number | null;
  removed(version: string): boolean;
  /** Install hooks of the version a range resolves to on a date, or null when that cannot be told. */
  hasInstallHook(range: string, before: string | null): boolean | null;
};

function githubUrl(value: unknown): string | null {
  const match = /^(?:git\+)?(?:https?|git|ssh):\/\/(?:git@)?github\.com\/([\w-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?].*)?$/
    .exec(textOf(value) ?? "");
  return match ? `https://github.com/${match[1]}/${match[2]}` : null;
}

const clean = (value: unknown) => textOf(value)?.replace(/[<>\p{Cc}]/gu, "").trim().slice(0, 200) || null;

function npmRelease(version: string, publishedAt: string | null, data: Record<string, unknown>): Release {
  const user = objectOf(data._npmUser);
  const name = clean(user?.name);
  const email = clean(user?.email);
  const dist = objectOf(data.dist);
  // The registry leaves out fields that do not apply, so absence counts only in a complete record.
  const isComplete = !!textOf(dist?.tarball);
  const scripts = objectOf(data.scripts) ?? {};
  const dependencies = { ...objectOf(data.optionalDependencies), ...objectOf(data.dependencies) };
  return {
    version, publishedAt, publisher: name && email ? `${name} <${email}>` : name,
    trustedPublisher: name ? !!user?.trustedPublisher : null,
    provenance: isComplete ? !!dist?.attestations : null,
    gitHead: /^[0-9a-f]{40,64}$/.exec(textOf(data.gitHead) ?? "")?.[0] ?? null, matchingSource: null,
    dependencies: isComplete ? Object.fromEntries(Object.entries(dependencies).map(([k, v]) => [k, textOf(v) ?? "*"])) : null,
    dependencyFirstPublishedAt: {},
    installHooks: isComplete ? HOOKS.filter(hook => textOf(scripts[hook])) : null,
    dependenciesWithInstallHooks: null,
  };
}

function npmProject(name: string, data: unknown): Project | null {
  const parsed = npmDocument.safeParse(data);
  if (!parsed.success || parsed.data.name !== name) return null;
  const { time: times, versions } = parsed.data;
  const dates = Object.entries(times).filter(([version]) => parseVersion(version))
    .map(([version, date]) => ({ version, publishedAt: isoDate(date) }));
  const release = (version: string) => {
    if (!Object.hasOwn(versions, version)) return null;
    const entry = versions[version];
    // The enclosing document and version key identify the release. Reject any conflicting nested identity.
    if (("name" in entry && entry.name !== name) || ("version" in entry && entry.version !== version)) return null;
    return npmRelease(version, isoDate(Object.hasOwn(times, version) ? times[version] : null), entry);
  };
  return {
    dates, read: async version => release(version),
    repoUrl(version) {
      const repository = Object.hasOwn(versions, version) ? versions[version].repository : null;
      return githubUrl(objectOf(repository)?.url ?? repository);
    },
    maintainerCount(version) {
      const list = Object.hasOwn(versions, version) ? versions[version].maintainers : null;
      return Array.isArray(list) ? list.length : null;
    },
    removed: version => Object.hasOwn(times, version) && !Object.hasOwn(versions, version),
    hasInstallHook(range, before) {
      const limit = time(before);
      const available = dates.filter(d => limit !== null && time(d.publishedAt)! <= limit).map(d => d.version);
      const version = resolveRange(range, available);
      const hooks = version ? release(version)?.installHooks : null;
      return hooks ? hooks.length > 0 : null;
    },
  };
}

/** Groups files by release. The index names each file but not its version, so take the longest listed version that fits. */
function pypiFiles(name: string, { versions, files }: z.infer<typeof pypiIndex>) {
  const releases = new Map(versions.map(v => [v, [] as z.infer<typeof pypiFile>[]]));
  const prefix = new RegExp("^" + normalize(name).split("-").join("[-_.]+") + "-", "i");
  for (const file of files) {
    if (!prefix.test(file.filename)) continue;
    const rest = file.filename.replace(prefix, "");
    // A different patch version cannot be credited to a shorter listed prefix.
    const standard = /^(.+?)\.(?:tar\.gz|zip)$/.exec(rest) ?? /^([^-]+)-.+\.whl$/.exec(rest);
    if (standard) {
      releases.get(standard[1])?.push(file);
      continue;
    }
    for (let end = rest.length; end > 0; end = Math.max(rest.lastIndexOf("-", end - 1), rest.lastIndexOf(".", end - 1))) {
      const release = releases.get(rest.slice(0, end));
      if (!release) continue;
      release.push(file);
      break;
    }
  }
  for (const list of releases.values()) list.sort((a, b) => (time(a["upload-time"]) ?? 0) - (time(b["upload-time"]) ?? 0));
  return releases;
}

function distributionKinds(files: z.infer<typeof pypiFile>[]): NonNullable<RepoMetadata["distributions"]> {
  if (!files.length) return "unknown";
  let wheels = 0;
  for (const { filename } of files) {
    if (filename.endsWith(".whl")) wheels++;
    else if (!/\.(?:tar\.gz|zip)$/.test(filename)) return "unknown";
  }
  return !wheels ? "source_only" : wheels === files.length ? "wheel_only" : "mixed";
}

/** Installers prefer a wheel. A universal one fits every Python 3 system, others leave some systems to build the source. */
function buildFromSource(files: z.infer<typeof pypiFile>[]): Release["buildFromSource"] {
  const kinds = distributionKinds(files);
  if (kinds === "unknown") return null;
  if (kinds === "source_only") return "required";
  return kinds === "wheel_only" || files.some(f => /-(?:py2\.)?py3-none-any\.whl$/.test(f.filename)) ? "not_needed" : "some_systems";
}

function pypiProjectOf(name: string, data: unknown, ctx: ScanContext): Project | null {
  const parsed = pypiIndex.safeParse(data);
  if (!parsed.success || normalize(parsed.data.name) !== normalize(name)) return null;
  const releases = pypiFiles(name, parsed.data);
  const dates = [...releases].filter(([, files]) => files.length)
    .map(([version, files]) => ({ version, publishedAt: earliest(files.map(f => f["upload-time"])) }));
  const links = new Map<string, string>();
  return {
    dates, repoUrl: version => links.get(version) ?? null, maintainerCount: () => null,
    removed: version => releases.get(version)?.length === 0,
    distributions: version => distributionKinds(releases.get(version) ?? []),
    hasInstallHook(range, before) {
      const limit = time(before);
      // An upper limit can select an older release, which this does not resolve.
      if (limit === null || /[<~]|==/.test(range)) return null;
      const newest = dates.flatMap(d => {
        const parts = parseVersion(d.version);
        const date = time(d.publishedAt);
        return parts?.stable && date !== null && date <= limit ? [{ version: d.version, parts }] : [];
      }).sort((a, b) => compareVersions(b.parts, a.parts))[0];
      return newest && buildFromSource(releases.get(newest.version)!) === "not_needed" ? false : null;
    },
    async read(version, outline = false) {
      const listed = dates.find(d => d.version === version);
      if (!listed) return null;
      const files = releases.get(version)!;
      const result = outline ? null : await ctx.readMetadata({ source: "PyPI", name, version });
      const parsedInfo = result?.ok ? pypiVersion.safeParse(result.data).data?.info : null;
      const info = parsedInfo?.version === version && normalize(parsedInfo.name) === normalize(name) ? parsedInfo : null;
      if (info) {
        const url = [...Object.values(objectOf(info.project_urls) ?? {}), info.home_page].map(githubUrl).find(Boolean);
        if (url) links.set(version, url);
      }
      // PyPI copies requirements from the first file. A wheel always records them, so null then means none.
      const fromWheel = files.every(f => f["upload-time"]) && files[0].filename.endsWith(".whl");
      const requires = info?.requires_dist === null && fromWheel ? [] : info?.requires_dist;
      // An upload proof exists only for trusted publishing. A trusted upload that skipped the proof counts as having none.
      const proof = files.every(f => f.provenance) ? true : files.every(f => f.provenance === null) ? false : null;
      return {
        version, publishedAt: listed.publishedAt, publisher: null, trustedPublisher: proof, provenance: proof,
        gitHead: null, matchingSource: null, dependencies: requires ? requirementNames(requires) : null,
        // The files listed cannot show what build code does, only how far an install relies on it.
        dependencyFirstPublishedAt: {}, installHooks: null, dependenciesWithInstallHooks: null, buildFromSource: buildFromSource(files),
      };
    },
  };
}

/** Registry choice only. Environment constraints and installer resolution are unknown. */
export function newestRelease(ecosystem: Dependency["ecosystem"], name: string, data: unknown): string | null {
  if (!packageName.safeParse(name).success) return null;
  if (ecosystem === "npm") {
    const entry = objectOf(data);
    if (entry?.name !== name) return null;
    const latest = registryVersion.safeParse(entry.version).data;
    return latest && NPM_EXACT.test(latest) ? latest : null;
  }
  if (!/^[A-Za-z0-9](?:[\w.-]*[A-Za-z0-9])?$/.test(name)) return null;
  const parsed = pypiIndex.safeParse(data);
  if (!parsed.success || normalize(parsed.data.name) !== normalize(name)) return null;
  const releases = [...pypiFiles(name, parsed.data)].filter(([, files]) => files.some(f => f.yanked === undefined || f.yanked === false))
    .flatMap(([text]) => { const parts = parseVersion(text); return parts?.stable && registryVersion.safeParse(text).success ? [{ text, parts }] : []; });
  return releases.sort((a, b) => compareVersions(b.parts, a.parts))[0]?.text ?? null;
}

function requirementNames(list: string[]): Record<string, string> {
  return Object.fromEntries(list.filter(r => !/;.*\bextra\s*==/.test(r)).flatMap(r => {
    const match = /^([A-Za-z0-9][\w.-]*)\s*(?:\[[^\]]*\])?\s*\(?([^;)]*)/.exec(r);
    return match ? [[normalize(match[1]), match[2].trim() || "*"]] : [];
  }));
}

const emptyRepo: RepoMetadata = { repoUrl: null, lastReleaseDate: null, dormancyGapDays: null, latestAuthor: null,
  isArchived: null, maintainerCount: null };

export async function inspectRelease(dependency: Dependency, ctx: ScanContext): Promise<ReleaseEvidence> {
  ctx.signal.throwIfAborted();
  const gaps: string[] = [];
  const { ecosystem, name, version: wanted } = dependency;
  const unknown = (reason: string): ReleaseEvidence => ({ dependency, release: null, baseline: [],
    repoMetadata: emptyRepo, couldNotCheck: [...gaps, reason] });
  if (!wanted) return unknown("Exact version unknown");

  const load = async (target: string): Promise<Project | string> => {
    const result = await ctx.readMetadata({ source: ecosystem === "npm" ? "npm registry" : "PyPI", name: target });
    ctx.signal.throwIfAborted();
    if (!result.ok) return `could not be read (${result.reason})`;
    return (ecosystem === "npm" ? npmProject(target, result.data) : pypiProjectOf(target, result.data, ctx)) ??
      "had an unexpected format";
  };

  const project = await load(name);
  if (typeof project === "string") return unknown("Registry record " + project);
  const release = await project.read(wanted);
  if (!release) return unknown(project.removed(wanted)
    ? "This version was removed from the registry" : "This version is not listed in the registry");

  const earlier = selectBaseline(release, project.dates.filter(d => !project.removed(d.version)));
  // PyPI needs one request for each version's dependencies, and only the previous release is compared on those.
  const baseline = (await Promise.all(earlier.map((d, i) => project.read(d.version, i > 0)))).filter(r => r !== null);
  ctx.signal.throwIfAborted();
  const distributions = project.distributions?.(wanted);
  if (distributions) {
    gaps.push("PyPI does not show who uploaded a release or its source commit");
    gaps.push({
      wheel_only: "Only wheels are listed. Compatibility with the target Python environment is unknown.",
      source_only: "Only a source archive is listed. Its build code was not checked.",
      mixed: "Wheels and source archives are listed. The selected artifact and build behavior depend on the environment.",
      unknown: "Distribution metadata is incomplete. The selected artifact and build behavior are unknown.",
    }[distributions]);
    if (release.dependencies === null) gaps.push("Requirements for this PyPI release could not be verified");
    if (release.provenance === null) gaps.push("Upload proof is missing or inconsistent across distribution files");
  }

  await inspectNewDependencies(release, baseline[0], ecosystem, load, gaps);
  const repoUrl = project.repoUrl(wanted);
  await checkTags(repoUrl, name, release, baseline, ctx, gaps);
  ctx.signal.throwIfAborted();

  const lastReleaseDate = baseline.map(r => r.publishedAt).filter(d => d !== null).sort().at(-1) ?? null;
  const gap = time(release.publishedAt) !== null && lastReleaseDate !== null
    ? Math.floor((time(release.publishedAt)! - time(lastReleaseDate)!) / DAY) : null;
  return {
    dependency, release, baseline, couldNotCheck: gaps,
    repoMetadata: { ...(distributions && { distributions }), repoUrl, lastReleaseDate, dormancyGapDays: gap,
      latestAuthor: release.publisher?.split(" <")[0] ?? null,
      isArchived: null, // The scan fills this in at the end, if it has calls to spare.
      maintainerCount: project.maintainerCount(wanted) },
  };
}

async function inspectNewDependencies(release: Release, previous: Release | undefined, ecosystem: Dependency["ecosystem"],
  load: (name: string) => Promise<Project | string>, gaps: string[]) {
  const current = release.dependencies;
  const old = previous?.dependencies;
  if (!current || !old) return;
  const added = Object.keys(current).filter(name => !Object.hasOwn(old, name)).sort();
  const states = await Promise.all(added.map(async (name, i) => {
    release.dependencyFirstPublishedAt[name] = null;
    // Git, URL and alias ranges point somewhere other than the registry package of this name.
    const reason = i >= NEW_DEPENDENCY_LIMIT ? "was over the lookup limit" :
      ecosystem === "npm" && /[:/]/.test(current[name]) ? "does not come from the registry" : null;
    const project = reason ?? await load(name);
    if (typeof project === "string") {
      gaps.push(`New dependency ${name} ${project}`);
      return { name, hooked: null };
    }
    release.dependencyFirstPublishedAt[name] = earliest(project.dates.map(d => d.publishedAt));
    const hooked = project.hasInstallHook(current[name], release.publishedAt);
    if (hooked === null) gaps.push(`Install scripts of new dependency ${name} could not be checked`);
    return { name, hooked };
  }));
  const hooked = states.filter(s => s.hooked).map(s => s.name);
  // One known hook is enough to report. Otherwise any gap leaves the answer unknown.
  release.dependenciesWithInstallHooks = hooked.length || states.every(s => s.hooked !== null) ? hooked : null;
}

async function checkTags(url: string | null, name: string, release: Release, baseline: Release[],
  ctx: ScanContext, gaps: string[]) {
  if (release.gitHead) return;
  const unsourced = [release, ...baseline].filter(r => !r.gitHead);
  if (!url) {
    gaps.push("No GitHub repository is linked");
    return;
  }
  const [owner, repo] = new URL(url).pathname.slice(1).split("/");
  const result = await ctx.callDiscovered({ goal: "tags", owner, repo });
  const tags = result.ok ? tagList.safeParse(result.data).data : null;
  const names = new Set(tags?.map(t => t.name));
  // A full page may hide older tags, and a single tag may be a reduced page.
  const isWholeList = !!tags && tags.length < TAG_PAGE && tags.length !== 1;
  for (const r of unsourced) {
    const isTagged = ["", "v", name + "@", name + "@v", name + "-", name + "-v"].some(p => names.has(p + r.version));
    r.matchingSource = isTagged ? true : isWholeList ? false : null;
  }
  if (release.matchingSource === null) gaps.push("Source tags could not be checked completely");
}
