import type { Failure } from "../schemas/ports.ts";

export const githubGap = (what: string, failure?: Failure) => {
  if (failure?.reason === "budget") return "GitHub " + what + " not checked, because the scan had no calls or time left.";
  const cause = failure?.detail ?? (failure?.reason === "unavailable" ? null : failure?.reason);
  return "GitHub " + what + " unavailable" + (cause ? " (" + cause + ")." : ".");
};

/** Only a case difference preserves the identity of a GitHub repository. */
export function repositoryIdentityGap(data: unknown, requested: string) {
  const { full_name } = (data ?? {}) as { full_name?: unknown };
  if (typeof full_name !== "string" || !full_name) return "GitHub did not identify the repository.";
  if (full_name.toLowerCase() !== requested.toLowerCase())
    return "GitHub now lists this repository under another name.";
  return null;
}

export function repositoryStatus(data: unknown, requested: string) {
  const gap = repositoryIdentityGap(data, requested);
  if (gap) return { archived: null, gap };
  const { archived } = data as { archived?: unknown };
  if (typeof archived !== "boolean")
    return { archived: null, gap: "GitHub did not say whether the repository is archived." };
  return { archived, gap: null };
}
