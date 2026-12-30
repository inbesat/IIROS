import { z } from "zod";
import type { Dependency, Release, ReleaseEvidence, ScanContext } from "../schemas/ports.ts";
import type { RepoMetadata } from "../schemas/scan.ts";
import { parseVersion, resolveRange, selectBaseline, time } from "./versions.ts";

const DAY = 86400000;
const NEW_DEPENDENCY_LIMIT = 5;
// Produck asks GitHub for ten tags, or one after a rejected page size.
const TAG_PAGE = 10;
const HOOKS = ["preinstall", "install", "postinstall"];

const record = z.record(z.string(), z.unknown());
const npmDocument = z.object({ name: z.string(), time: z.record(z.string(), z.string()), versions: z.record(z.string(), record) });
const pypiFile = z.object({ upload_time_iso_8601: z.string() });
const pypiProject = z.object({ info: record, releases: z.record(z.string(), z.array(pypiFile)) });
const pypiVersion = z.object({ info: z.object({ version: z.string(), requires_dist: z.array(z.string()).nullish() }) });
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
  dates: { version: string; publishedAt: string | null }[];
  read(version: string): Promise<Release | null>;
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
  const release = (version: string) => Object.hasOwn(versions, version)
    ? npmRelease(version, isoDate(Object.hasOwn(times, version) ? times[version] : null), versions[version]) : null;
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

function pypiProjectOf(name: string, data: unknown, ctx: ScanContext): Project | null {
  const parsed = pypiProject.safeParse(data);
  if (!parsed.success || normalize(textOf(parsed.data.info.name) ?? "") !== normalize(name)) return null;
  const { info, releases } = parsed.data;
  const dates = Object.entries(releases).filter(([, files]) => files.length)
    .map(([version, files]) => ({ version, publishedAt: earliest(files.map(f => f.upload_time_iso_8601)) }));
  const urls = [...Object.values(objectOf(info.project_urls) ?? {}), info.home_page];
  return {
    dates, repoUrl: () => urls.map(githubUrl).find(Boolean) ?? null, maintainerCount: () => null, hasInstallHook: () => null,
    removed: version => Object.hasOwn(releases, version) && !releases[version].length,
    async read(version) {
      const listed = dates.find(d => d.version === version);
      if (!listed) return null;
      const result = await ctx.readMetadata({ source: "PyPI", name, version });
      const detail = result.ok ? pypiVersion.safeParse(result.data).data?.info : null;
      // PyPI sends null both for "none" and for "not recorded".
      const requires = detail?.version === version ? detail.requires_dist : null;
      return {
        version, publishedAt: listed.publishedAt, publisher: null, trustedPublisher: null, provenance: null,
        gitHead: null, matchingSource: null, dependencies: requires ? requirementNames(requires) : null,
        dependencyFirstPublishedAt: {}, installHooks: null, dependenciesWithInstallHooks: null,
      };
    },
  };
}

const normalize = (name: string) => name.toLowerCase().replace(/[-_.]+/g, "-");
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
  // Only npm answers for every version at once. For PyPI, read the previous version and keep dates for the rest.
  const baseline = (await Promise.all(earlier.map(async (d, i): Promise<Release | null> =>
    ecosystem === "npm" || i === 0 ? project.read(d.version) : { ...release, ...d, dependencies: null, dependencyFirstPublishedAt: {} })))
    .filter(r => r !== null);
  ctx.signal.throwIfAborted();
  if (ecosystem === "PyPI") gaps.push("PyPI does not show who uploaded a release, its source commit or its install scripts");

  await inspectNewDependencies(release, baseline[0], ecosystem, load, gaps);
  const repoUrl = project.repoUrl(wanted);
  const isArchived = await inspectRepository(repoUrl, name, release, baseline, ctx, gaps);
  ctx.signal.throwIfAborted();

  const lastReleaseDate = baseline.map(r => r.publishedAt).filter(d => d !== null).sort().at(-1) ?? null;
  const gap = time(release.publishedAt) !== null && lastReleaseDate !== null
    ? Math.floor((time(release.publishedAt)! - time(lastReleaseDate)!) / DAY) : null;
  return {
    dependency, release, baseline, couldNotCheck: gaps,
    repoMetadata: { repoUrl, lastReleaseDate, dormancyGapDays: gap,
      latestAuthor: release.publisher?.split(" <")[0] ?? null, isArchived,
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
    if (hooked === null && ecosystem === "npm") gaps.push(`Install scripts of new dependency ${name} could not be checked`);
    return { name, hooked };
  }));
  if (ecosystem === "PyPI") return;
  const hooked = states.filter(s => s.hooked).map(s => s.name);
  // One known hook is enough to report. Otherwise any gap leaves the answer unknown.
  release.dependenciesWithInstallHooks = hooked.length || states.every(s => s.hooked !== null) ? hooked : null;
}

async function inspectRepository(url: string | null, name: string, release: Release, baseline: Release[],
  ctx: ScanContext, gaps: string[]): Promise<boolean | null> {
  const unsourced = [release, ...baseline].filter(r => !r.gitHead);
  const needsTags = !release.gitHead;
  if (!url) {
    if (needsTags) gaps.push("No GitHub repository is linked");
    return null;
  }
  const [owner, repo] = new URL(url).pathname.slice(1).split("/");
  if (needsTags) {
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
  const result = await ctx.callDiscovered({ goal: "repository", owner, repo });
  const archived = result.ok ? objectOf(result.data)?.archived : null;
  return typeof archived === "boolean" ? archived : null;
}
