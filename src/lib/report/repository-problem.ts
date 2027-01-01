/**
 * Why no dependency file could be read from a repository. The server sends one of these fixed messages, and the page
 * recognizes it. GitHub answers 404 for a missing file, a missing repository and a private one, so "none" covers all three.
 */
export const repositoryProblems = {
  none: "No supported manifest could be read from this repository.",
  unavailable: "GitHub did not return this repository's files.",
  refused: "GitHub refused access to this repository's files.",
  rate_limited: "GitHub API rate limit reached while inspecting this repository.",
  timeout: "GitHub took too long to return this repository's files.",
  malformed: "This repository has a dependency file, but its contents could not be read.",
  oversized: "A dependency file in this repository is larger than 1 MiB.",
  budget: "The scan had no calls or time left to read this repository's files.",
  unsupported_ecosystem: "This repository uses an ecosystem IIROS cannot analyze yet.",
  no_dependencies: "No dependencies could be confidently identified in this repository.",
  empty: "This repository appears to be empty.",
  unclear: "No dependency file in this repository could be used.",
};
export type RepositoryProblem = keyof typeof repositoryProblems;

/** causes: one for each file that exists, or may exist, but could not be used. */
export function problemOf(causes: RepositoryProblem[]): RepositoryProblem {
  const kinds = [...new Set(causes)];
  if (kinds.length < 2) return kinds[0] ?? "none";
  return kinds.every(k => k === "timeout" || k === "unavailable") ? "unavailable" : "unclear";
}

export const formatRepositoryProblem = (problem: RepositoryProblem, resetAt?: string | null): string => {
  if (problem === "rate_limited" && resetAt) {
    return `GitHub API rate limit reached while inspecting this repository. Quota resets at ${resetAt}.`;
  }
  return repositoryProblems[problem];
};

export const resetAtFrom = (message: string): string | null =>
  /Quota resets at (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\.$/.exec(message)?.[1] ?? null;

export const problemFrom = (message: string): RepositoryProblem | undefined => {
  if (message.startsWith("GitHub API rate limit reached while inspecting this repository.")) return "rate_limited";
  return (Object.keys(repositoryProblems) as RepositoryProblem[]).find(k => repositoryProblems[k] === message);
};
