import type { Failure } from "../schemas/ports.ts";

export const githubGap = (what: string, reason?: Failure["reason"]) =>
  "GitHub " + what + " unavailable" + (reason && reason !== "unavailable" ? " (" + reason + ")." : ".");

/** Only a case difference preserves the identity of a GitHub repository. */
export function repositoryStatus(data: unknown, requested: string) {
  const { full_name, archived } = (data ?? {}) as { full_name?: unknown; archived?: unknown };
  if (typeof full_name !== "string" || !full_name)
    return { archived: null, gap: "GitHub did not identify the repository." };
  if (full_name.toLowerCase() !== requested.toLowerCase())
    return { archived: null, gap: "GitHub now lists this repository under another name." };
  if (typeof archived !== "boolean")
    return { archived: null, gap: "GitHub did not say whether the repository is archived." };
  return { archived, gap: null };
}
