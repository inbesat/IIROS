import type { Collected, Filename } from "./collector.ts";

/** One lockfile that exists. A null part could not be read. */
export type LockCandidate = { file: Filename; part: Collected | null };
export type LockChoice = {
  lock: Collected | null;
  /** The choice, for the reader. It does not make the result incomplete. */
  notes: string[];
  /** The choice may be wrong or incomplete. */
  warnings: string[];
  /** Files that failed and that no package.json setting rules out. */
  unreadable: Filename[];
};

const managers = { npm: "package-lock.json", yarn: "yarn.lock", pnpm: "pnpm-lock.yaml" } as const;

/** 2 lists packages we can check, 1 lists only packages we cannot, 0 lists nothing. */
const rank = (part: Collected | null) => !part ? -1 : part.dependencies.length ? 2 : part.unsupported + part.invalid ? 1 : 0;
const names = (part: Collected) => new Set([...part.dependencies.map(d => d.name), ...part.excluded]);

/**
 * Picks one lockfile. Lockfiles are never merged, because each can describe a different install.
 * 1. The package manager that package.json names, if its lockfile lists packages.
 * 2. Otherwise the lockfile that covers most declared packages.
 * 3. Otherwise the first in the order given.
 */
export function chooseLock(candidates: LockCandidate[], manifest: Collected | null, manifestFile: Filename): LockChoice {
  const declares = rank(manifest) > 0;
  const manager = manifest?.packageManager ?? null;
  const wanted = manager && manager !== "bun" ? managers[manager] : null;
  const best = Math.max(-1, ...candidates.map(c => rank(c.part)));
  const usable = candidates.filter(c => c.part && rank(c.part) === best);
  const declared = manifest ? names(manifest) : new Set<string>();
  const covers = (part: Collected) => { const listed = names(part); return [...declared].filter(name => listed.has(name)).length; };
  const byCoverage = usable.map(c => ({ ...c, covered: covers(c.part!) }));
  const most = Math.max(0, ...byCoverage.map(c => c.covered));
  const named = usable.find(c => c.file === wanted);
  const chosen = named ?? byCoverage.find(c => c.covered === most) ?? null;

  const notes: string[] = [];
  const warnings: string[] = [];
  const failed = candidates.filter(c => !c.part).map(c => c.file);
  if (manifest?.workspaces && best < 1) warnings.push("package.json uses workspaces, and no lockfile lists their packages. Scan each workspace's own file.");
  else if (best === 0 && declares) warnings.push(`${chosen!.file} lists no packages, but ${manifestFile} declares some. Versions come from ${manifestFile} only.`);

  if (manager === "bun") warnings.push("package.json names bun, whose lockfile this scan does not read.");
  else if (wanted && !named && best > 0) {
    const own = candidates.find(c => c.file === wanted);
    warnings.push(`package.json names ${manager}, but ${wanted} ` +
      (!own ? "was not found." : !own.part ? "could not be used." : "lists no packages we can check."));
  }

  if (chosen && best > 0 && candidates.length > 1) {
    const others = candidates.filter(c => c.file !== chosen.file);
    const rivals = others.filter(c => rank(c.part) === best);
    const covered = covers(chosen.part!);
    const total = `of ${declared.size} ${declared.size === 1 ? "package" : "packages"} declared in ${manifestFile}`;
    const list = (files: LockCandidate[]) => files.map(c => `${c.file} covers ${covers(c.part!)} of ${declared.size}`).join(", ");
    const behind = declared.size ? rivals.filter(c => covers(c.part!) < covered) : [];
    const ahead = rivals.filter(c => covers(c.part!) > covered);
    const reason = named ? `package.json names ${manager}.` + (ahead.length ? ` It covers ${covered} ${total}, and ${list(ahead)}.` : "")
      : !rivals.length ? "it is the only one that lists packages we can check."
      : !declared.size ? "it comes first in our fixed order. No declared packages were available to compare."
      : (behind.length === rivals.length ? `it covers ${covered} ${total}.`
        : `it comes first in our fixed order among those that cover ${covered} ${total}.`) + (behind.length ? ` ${list(behind)}.` : "");
    const state = (c: LockCandidate) => !c.part ? " (could not be read)" : rank(c.part) === 0 ? " (lists no packages)" : rank(c.part) === 1 ? " (lists nothing we can check)" : "";
    const text = `Several lockfiles found. This scan used ${chosen.file}, because ${reason} Not used: ${others.map(c => c.file + state(c)).join(", ")}.`;
    if (!named && rivals.length) warnings.push(text + " Installed versions may differ.");
    else notes.push(text);
  }

  const lock = chosen?.part ?? null;
  // A name that any lockfile takes from a private registry stays private, whichever file is used.
  if (lock) {
    const hidden = new Set(candidates.flatMap(c => c.part && c.part !== lock ? [...c.part.excluded] : []));
    const kept = lock.dependencies.filter(d => !hidden.has(d.name));
    lock.unsupported += lock.dependencies.length - kept.length;
    lock.dependencies = kept;
    for (const name of hidden) lock.excluded.add(name);
  }
  return { lock, notes, warnings, unreadable: named && best > 0 ? [] : failed };
}
