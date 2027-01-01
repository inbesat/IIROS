import type { RepositoryProblem } from "../../lib/report/repository-problem.ts";
import { filenames, type Fields, type InputMode } from "./request.ts";

const temporary = "This is usually temporary and says nothing about the project itself. Try again in a minute, or upload a dependency file.";
const help: Record<RepositoryProblem, { title: string; text: string }> = {
  none: { title: "We couldn't find a supported dependency file.",
    text: "IIROS checks npm and Python dependency files in the repository root. This project may use another ecosystem, keep its files in a subfolder, or restrict access." },
  unavailable: { title: "GitHub did not return the files.", text: temporary },
  timeout: { title: "GitHub took too long to answer.", text: temporary },
  refused: { title: "GitHub refused access to the files.",
    text: "The repository may be private or restricted. IIROS only reads public files. You can upload a dependency file instead." },
  rate_limited: { title: "GitHub API rate limit reached.",
    text: "GitHub temporarily limited recursive tree requests for this server. Wait a few minutes and try again, or upload a dependency file." },
  malformed: { title: "The dependency file could not be read.",
    text: "The repository has a supported file, but its contents are damaged or in a version IIROS does not know." },
  oversized: { title: "The dependency file is too large.", text: "IIROS reads files of up to 1 MiB. Other dependency files of the project may be smaller." },
  budget: { title: "The scan ran out of calls or time.", text: "It stopped before it could read the repository. Try again, or upload a dependency file." },
  unsupported_ecosystem: { title: "Unsupported ecosystem.",
    text: "IIROS detected manifest files for an ecosystem it cannot analyze yet. Supported ecosystems are npm, Python, Rust, Go, Java, .NET, PHP and Ruby." },
  no_dependencies: { title: "No dependencies could be confidently identified.",
    text: "IIROS checked for supported manifests across the repository and ran bounded static analysis, but found no external dependencies it could identify. This does not mean the repository is safe." },
  empty: { title: "This repository appears to be empty.",
    text: "GitHub returned no files in the default branch. No dependency review is possible." },
  unclear: { title: "No dependency file could be used.",
    text: "The files failed for different reasons, so IIROS cannot tell whether the project is supported. The activity log lists each request." },
};

export function SupportedFiles({ label }: { label: string }) {
  return (
    <details className="supported text-sm">
      <summary>{label}</summary>
      <ul>{filenames.map(name => <li key={name}>{name}</li>)}</ul>
    </details>
  );
}

/** Shown instead of a report when no dependency file of a repository could be read. */
export function RepositoryHelp({ problem, preset, resetAt, onChoose }: {
  problem: RepositoryProblem; preset: boolean; resetAt?: string | null; onChoose: (mode: InputMode, patch?: Partial<Fields>) => void;
}) {
  return (
    <section className="repository-help" aria-labelledby="repository-help-title">
      <h2 id="repository-help-title" className="text-xl font-semibold">{help[problem].title}</h2>
      <p className="mt-2">
        {help[problem].text}
        {problem === "rate_limited" && resetAt && <> Quota resets at <span className="font-mono">{resetAt}</span>.</>}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" className="button" onClick={() => onChoose("github_url")}>Try another repository</button>
        <button type="button" className="button" onClick={() => onChoose("manifest_text")}>Upload a dependency file</button>
        {preset && <button type="button" className="button" onClick={() => onChoose("preset", { preset: "preset-live-repo" })}>Use an example repository</button>}
      </div>
      <SupportedFiles label="View supported files" />
    </section>
  );
}
