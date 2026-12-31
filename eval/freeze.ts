// Chooses the comparison versions. Selection only: nothing here is scored.
// Full records are read without the app's 4 MiB limit, so an oversized package still gets its version.
import { writeFile } from "node:fs/promises";
import { CUTOFF, NAMES, npmCandidates, pypiCandidates, selectVersion, type FrozenCase } from "./versions.ts";

const wanted = Object.entries(NAMES).flatMap(([ecosystem, names]) =>
  names.map(name => ({ ecosystem: ecosystem as FrozenCase["ecosystem"], name })));

const cases = await Promise.all(wanted.map(async ({ ecosystem, name }): Promise<FrozenCase> => {
  const source = ecosystem === "npm" ? "https://registry.npmjs.org/" + encodeURIComponent(name) : `https://pypi.org/pypi/${name}/json`;
  const response = await fetch(source, { redirect: "error", signal: AbortSignal.timeout(110000) });
  if (!response.ok) throw Error(`${name}: HTTP ${response.status}`);
  const record = await response.json();
  const picked = selectVersion(ecosystem === "npm" ? npmCandidates(record) : pypiCandidates(record), CUTOFF);
  if (!picked) throw Error(name + ": no eligible version");
  return { ecosystem, name, ...picked, source };
}));

// "wx" fails if the file exists, so a frozen list is never replaced.
await writeFile(new URL("versions.json", import.meta.url),
  JSON.stringify({ frozenAt: new Date().toISOString(), cutoff: CUTOFF, cases }, null, 2) + "\n", { flag: "wx" });
process.stdout.write(cases.map(c => `${c.ecosystem} ${c.name}@${c.version} ${c.publishedAt}`).join("\n") + "\n");
