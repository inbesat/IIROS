import { compareVersions, parseVersion, time } from "../src/lib/registry/versions.ts";

export const CUTOFF = "2026-12-30T00:00:00Z";
export const NAMES = {
  npm: ["express", "react", "lodash", "typescript", "vite", "zod", "commander", "semver", "esbuild", "sharp",
    "@babel/core", "@types/node", "prettier", "yargs", "uuid", "follow-redirects"],
  PyPI: ["requests", "flask", "numpy", "pydantic"],
} as const;

export type Candidate = { version: string; publishedAt: string | null; skip: string | null };
export type FrozenCase = { ecosystem: "npm" | "PyPI"; name: string; version: string; publishedAt: string;
  source: string; skippedHigher: { version: string; reason: string }[] };

type NpmRecord = { time: Record<string, string>; versions: Record<string, { deprecated?: unknown }> };
type PypiRecord = { releases: Record<string, { upload_time_iso_8601: string; yanked: boolean }[]> };

export function npmCandidates(record: NpmRecord): Candidate[] {
  return Object.entries(record.versions).map(([version, data]) => ({
    version, publishedAt: record.time[version] ?? null, skip: data.deprecated ? "deprecated" : null,
  }));
}

export function pypiCandidates(record: PypiRecord): Candidate[] {
  return Object.entries(record.releases).filter(([, files]) => files.length).map(([version, files]) => ({
    version, publishedAt: files.map(f => f.upload_time_iso_8601).sort()[0],
    skip: files.every(f => f.yanked) ? "yanked" : null,
  }));
}

/** The highest stable version published at or before the cutoff, with a reason for each higher one passed over. */
export function selectVersion(candidates: Candidate[], cutoff: string) {
  const ranked = candidates.flatMap(c => {
    const parsed = parseVersion(c.version);
    return parsed ? [{ ...c, parsed }] : [];
  }).sort((a, b) => compareVersions(b.parsed, a.parsed));
  const skippedHigher: { version: string; reason: string }[] = [];
  for (const { version, publishedAt, skip, parsed } of ranked) {
    const published = time(publishedAt);
    const reason = !parsed.stable ? "prerelease" : published === null ? "publish time unknown"
      : published > time(cutoff)! ? "published after the cutoff" : skip;
    if (!reason) return { version, publishedAt: publishedAt!, skippedHigher };
    skippedHigher.push({ version, reason });
  }
  return null;
}
