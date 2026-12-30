export type Version = { parts: number[]; post: number; stable: boolean };

const BASELINE_LIMIT = 10;

export function parseVersion(text: string): Version | null {
  const match = /^(\d+(?:\.\d+)*)(?:\.post(\d+))?([^+]*)(?:\+.*)?$/.exec(text);
  if (!match) return null;
  return { parts: match[1].split(".").map(Number), post: match[2] ? Number(match[2]) : -1, stable: !match[3] };
}

export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
    const difference = (a.parts[i] ?? 0) - (b.parts[i] ?? 0);
    if (difference) return difference;
  }
  return a.post - b.post;
}

export function time(date: string | null | undefined): number | null {
  const value = Date.parse(date ?? "");
  return Number.isNaN(value) ? null : value;
}

type Dated = { version: string; publishedAt: string | null };

/** The nearest earlier stable releases on the same major line, newest version first. */
export function selectBaseline<T extends Dated>(release: Dated, candidates: T[]): T[] {
  const current = parseVersion(release.version);
  if (!current) return [];
  const published = time(release.publishedAt);
  const seen = new Set<string>();
  return candidates
    .flatMap(candidate => {
      const version = parseVersion(candidate.version);
      const date = time(candidate.publishedAt);
      if (!version?.stable || version.parts[0] !== current.parts[0] || compareVersions(version, current) >= 0 ||
          (date !== null && published !== null && date >= published) || seen.has(candidate.version)) return [];
      seen.add(candidate.version);
      return [{ candidate, version }];
    })
    .sort((a, b) => compareVersions(b.version, a.version))
    .slice(0, BASELINE_LIMIT)
    .map(entry => entry.candidate);
}

/**
 * The highest stable version matching an exact, caret or tilde range. Null when nothing matches,
 * undefined for any other kind of range.
 */
export function resolveRange(range: string, versions: string[]): string | null | undefined {
  const match = /^([=^~]?)v?(\d+)\.(\d+)\.(\d+)$/.exec(range.trim());
  if (!match) return undefined;
  const operator = match[1];
  const parts = match.slice(2).map(Number);
  // A caret range fixes everything up to the first non-zero part.
  const firstNonZero = parts.findIndex(p => p > 0);
  const fixed = operator === "^" ? (firstNonZero < 0 ? 3 : firstNonZero + 1) : operator === "~" ? 2 : 3;
  const minimum: Version = { parts, post: -1, stable: true };
  let best: { text: string; version: Version } | null = null;
  for (const text of versions) {
    const version = parseVersion(text);
    if (!version?.stable || compareVersions(version, minimum) < 0 ||
        parts.slice(0, fixed).some((p, i) => version.parts[i] !== p)) continue;
    if (!best || compareVersions(version, best.version) > 0) best = { text, version };
  }
  return best?.text ?? null;
}
