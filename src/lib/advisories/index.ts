import { z } from "zod";
import { metadataKey } from "../schemas/ports.ts";
import type { AdvisoryCheck, AdvisoryResults, Dependency, Result, ScanContext } from "../schemas/ports.ts";
import { Advisory } from "../schemas/scan.ts";
import { compareVersions, parseVersion } from "../registry/versions.ts";

const PAGE_LIMIT = 5;
const CONCURRENCY = 4;
// Above this many exact versions, one call for each package would use up the scan's calls.
const SINGLE_LIMIT = 10;
const GROUP_SIZE = 20;
const GROUP_CONCURRENCY = 2;
const SEVERITIES = ["UNKNOWN", "LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
type Severity = (typeof SEVERITIES)[number];

const osvPage = z.object({ vulns: z.array(z.unknown()).optional(), next_page_token: z.string().optional() });
const osvRecord = z.object({
  id: z.string().regex(/^[\w.:-]{1,100}$/), aliases: z.array(z.string()).nullish(), withdrawn: z.string().nullish(),
  summary: z.string().nullish(), details: z.string().nullish(),
  database_specific: z.object({ severity: z.unknown() }).partial().nullish(),
  affected: z.array(z.object({
    package: z.object({ ecosystem: z.string(), name: z.string() }).nullish(),
    ranges: z.array(z.object({ type: z.string(), events: z.array(z.record(z.string(), z.unknown())) })).nullish(),
  })).nullish(),
  references: z.array(z.object({ type: z.string(), url: z.string() })).nullish(),
});
const githubRecord = z.object({
  ghsa_id: z.string(), cve_id: z.string().nullish(), severity: z.unknown(), summary: z.string().nullish(),
  html_url: z.string().nullish(), withdrawn_at: z.string().nullish(),
  vulnerabilities: z.array(z.object({
    package: z.object({ name: z.string() }).nullish(), first_patched_version: z.unknown(),
  })).nullish(),
});

function severityOf(value: unknown): Severity {
  const name = typeof value === "string" ? value.toUpperCase().replace("MODERATE", "MEDIUM") : "";
  return SEVERITIES.find(s => s === name) ?? "UNKNOWN";
}
const shorten = (text: string | null | undefined) => text?.replace(/\s+/g, " ").trim().slice(0, 300) || null;
const stable = (text: unknown) => {
  const version = typeof text === "string" && /^[\w.!-]{1,100}$/.test(text) ? parseVersion(text) : null;
  return version?.stable ? { text: text as string, version } : null;
};
const normalize = (name: string) => name.toLowerCase().replace(/[-_.]+/g, "-");
const samePackage = (name: string | undefined, d: Dependency) => !!name &&
  (d.ecosystem === "PyPI" ? normalize(name) === normalize(d.name) : name === d.name);

function fixFor(dependency: Dependency, affected: z.infer<typeof osvRecord>["affected"]): string | null {
  const current = parseVersion(dependency.version!);
  if (!current) return null;
  for (const entry of affected ?? []) {
    if (entry.package?.ecosystem !== dependency.ecosystem || !samePackage(entry.package.name, dependency)) continue;
    for (const range of entry.ranges ?? []) {
      if (range.type !== "SEMVER" && range.type !== "ECOSYSTEM") continue;
      let isInside = false;
      for (const event of range.events) {
        if (typeof event.introduced === "string") {
          const start = parseVersion(event.introduced);
          isInside = !!start && compareVersions(start, current) <= 0;
        } else if ("fixed" in event && isInside) {
          const fixed = stable(event.fixed);
          if (fixed && compareVersions(fixed.version, current) > 0) return fixed.text;
          isInside = false;
        }
      }
    }
  }
  return null;
}

/** Keeps only values the shared schema accepts, with OSV's own page as the fallback link. */
function advisory(fields: Omit<Advisory, "referenceUrl">, urls: (string | null | undefined)[]): Advisory | null {
  for (const referenceUrl of [...urls, "https://osv.dev/vulnerability/" + encodeURIComponent(fields.id)]) {
    const parsed = Advisory.safeParse({ ...fields, referenceUrl });
    if (parsed.success) return parsed.data;
  }
  return null;
}

/** Null means unreadable. Withdrawn records return undefined. */
function fromOsv(dependency: Dependency, value: unknown): Advisory | null | undefined {
  const { data } = osvRecord.safeParse(value);
  if (!data) return null;
  if (data.withdrawn) return undefined;
  const links = data.references ?? [];
  return advisory({
    id: data.id, aliases: (data.aliases ?? []).filter(a => a.trim()), severity: severityOf(data.database_specific?.severity),
    summary: shorten(data.summary) ?? shorten(data.details) ?? data.id, fixedVersion: fixFor(dependency, data.affected),
  }, [...links.filter(l => l.type === "ADVISORY"), ...links].map(l => l.url));
}

function fromGitHub(dependency: Dependency, value: unknown): Advisory | null | undefined {
  const { data } = githubRecord.safeParse(value);
  if (!data) return null;
  if (data.withdrawn_at) return undefined;
  const current = parseVersion(dependency.version!);
  // Several affected ranges may each have a fix. Take the nearest one above this version.
  const fixes = (data.vulnerabilities ?? []).filter(v => samePackage(v.package?.name, dependency))
    .map(v => stable(v.first_patched_version)).filter(v => v !== null)
    .filter(v => current && compareVersions(v.version, current) > 0)
    .sort((a, b) => compareVersions(a.version, b.version));
  return advisory({
    id: data.ghsa_id, aliases: data.cve_id ? [data.cve_id] : [], severity: severityOf(data.severity),
    summary: shorten(data.summary) ?? data.ghsa_id, fixedVersion: fixes[0]?.text ?? null,
  }, [data.html_url]);
}

const rank = (id: string) => (id.startsWith("MAL-") ? 0 : id.startsWith("GHSA-") ? 1 : id.startsWith("CVE-") ? 2 : 3);

/** Joins records that share an ID or alias, directly or through another record. */
function merge(records: Advisory[]): Advisory[] {
  const groups: { ids: Set<string>; records: Advisory[] }[] = [];
  for (const item of records) {
    const joined = { ids: new Set([item.id, ...item.aliases]), records: [item] };
    for (let i = groups.length - 1; i >= 0; i--) {
      if (joined.ids.isDisjointFrom(groups[i].ids)) continue;
      const [group] = groups.splice(i, 1);
      group.ids.forEach(id => joined.ids.add(id));
      joined.records.push(...group.records);
    }
    groups.push(joined);
  }
  return groups.map(({ ids, records }) => {
    const [best, ...rest] = records.sort((a, b) => rank(a.id) - rank(b.id) || (a.id < b.id ? -1 : 1));
    const all = [best, ...rest];
    const fixes = all.map(r => stable(r.fixedVersion)).filter(v => v !== null)
      .sort((a, b) => compareVersions(b.version, a.version));
    return {
      ...best, aliases: [...ids].filter(id => id !== best.id).sort(),
      severity: SEVERITIES[Math.max(...all.map(r => SEVERITIES.indexOf(r.severity)))],
      // When databases disagree, only the later fix satisfies them all.
      fixedVersion: fixes[0]?.text ?? null,
    };
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
}

const failed = (reason: string): AdvisoryCheck => ({ advisories: [], coverage: "failed", couldNotCheck: [reason] });

/** A first page that a grouped call already returned is not requested again. */
async function lookUp(dependency: Dependency, ctx: ScanContext, first?: unknown): Promise<AdvisoryCheck> {
  const records: Advisory[] = [];
  const gaps: string[] = [];
  const collect = (values: unknown[], read: typeof fromOsv) => {
    for (const value of values) {
      const item = read(dependency, value);
      if (item) records.push(item);
      else if (item === null) gaps.push("An advisory record could not be read");
    }
  };
  const call = async (extra: { pageToken?: string; filter?: "reviewed" | "malware" }): Promise<Result<unknown>> => {
    const result = await ctx.callDiscovered({ goal: "advisories", dependency, ...extra });
    ctx.signal.throwIfAborted();
    return result;
  };

  let fallback = false;
  const tokens = new Set<string>();
  let pageToken: string | undefined;
  for (let page = 1; ; page++) {
    const result: Result<unknown> = page === 1 && first ? { ok: true, data: first } : await call(pageToken ? { pageToken } : {});
    const { data } = osvPage.safeParse(result.ok ? result.data : null);
    if (!data) {
      const reason = "Advisory lookup unavailable" + (result.ok || result.reason === "unavailable" ? "" : ` (${result.reason})`);
      if (page === 1) {
        // OSV is the only complete lookup. GitHub fallback covers npm and PyPI only.
        if ((dependency.ecosystem === "npm" || dependency.ecosystem === "PyPI") &&
            !result.ok && (result.reason === "denied" || result.reason === "unavailable")) {
          fallback = true;
          gaps.push(reason + ". GitHub results alone give partial coverage.");
          break;
        }
        return failed(reason);
      }
      gaps.push(reason + " after page " + (page - 1));
      break;
    }
    collect(data.vulns ?? [], fromOsv);
    pageToken = data.next_page_token;
    if (!pageToken) break;
    if (tokens.has(pageToken) || page === PAGE_LIMIT) {
      gaps.push("Not every advisory page could be read");
      break;
    }
    tokens.add(pageToken);
  }

  let advisories = merge(records);
  const supportsGitHubFallback = dependency.ecosystem === "npm" || dependency.ecosystem === "PyPI";
  if (supportsGitHubFallback && (fallback || advisories.some(a => a.severity === "UNKNOWN" && !a.id.startsWith("MAL-")))) {
    for (const filter of ["reviewed", "malware"] as const) {
      const result = await call({ filter });
      if (result.ok && Array.isArray(result.data)) collect(result.data, fromGitHub);
      else gaps.push(`GitHub ${filter} advisories unavailable`);
    }
    advisories = merge(records);
    if (fallback && !advisories.length) return failed(gaps.join(" "));
  }
  const couldNotCheck = [...new Set(gaps)];
  return { advisories, coverage: couldNotCheck.length ? "limited" : "full", couldNotCheck };
}

async function lookUpGroups(dependencies: Dependency[], ctx: ScanContext): Promise<Map<string, unknown>> {
  const pages = new Map<string, unknown>();
  if (!ctx.lookUpGroup || dependencies.length <= SINGLE_LIMIT) return pages;
  const groups = Array.from({ length: Math.ceil(dependencies.length / GROUP_SIZE) },
    (_, i) => dependencies.slice(i * GROUP_SIZE, (i + 1) * GROUP_SIZE));
  const next = async (): Promise<boolean> => {
    const group = groups.shift();
    if (!group) return false;
    const result = await ctx.lookUpGroup!(group);
    ctx.signal.throwIfAborted();
    if (result.ok) group.forEach((d, i) => { if (result.data[i]) pages.set(metadataKey(d), result.data[i]); });
    // Later groups would be refused for the same reason.
    else if (result.reason === "denied" || result.reason === "budget") groups.length = 0;
    return true;
  };
  // The first group discovers the service. The rest reuse that route.
  await next();
  await Promise.all(Array.from({ length: GROUP_CONCURRENCY }, async () => { while (await next()); }));
  return pages;
}

export async function checkAdvisories(dependencies: Dependency[], ctx: ScanContext): Promise<AdvisoryResults> {
  ctx.signal.throwIfAborted();
  const unique = new Map(dependencies.map(d => [metadataKey(d), d]));
  const results = new Map<string, AdvisoryCheck>();
  const pages = await lookUpGroups([...unique.values()].filter(d => d.version), ctx);
  const queue = [...unique];
  let isExhausted = false;
  const next = async (): Promise<boolean> => {
    const item = queue.shift();
    if (!item) return false;
    const [key, dependency] = item;
    if (!dependency.version) results.set(key, failed("Exact version unknown"));
    else if (isExhausted && !pages.has(key)) results.set(key, failed("Advisory lookup unavailable (budget)"));
    else {
      const check = await lookUp(dependency, ctx, pages.get(key));
      if (check.couldNotCheck.some(c => c.includes("(budget)"))) isExhausted = true;
      results.set(key, check);
    }
    return true;
  };
  // The first lookup discovers the service. The rest reuse that route.
  await next();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => { while (await next()); }));
  return Object.fromEntries([...unique.keys()].map(key => [key, results.get(key)!]));
}
