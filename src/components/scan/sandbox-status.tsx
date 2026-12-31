import { Plain } from "../findings/parts.tsx";

export type SandboxStage = "ready" | "scanning" | "done";

const detail: Record<SandboxStage, string> = {
  ready: "IISOR reads a few files over the GitHub API. The repository is not uploaded, cloned or run in a sandbox.",
  scanning: "Reading manifest files from GitHub. Nothing is being uploaded to a sandbox.",
  done: "The repository was not uploaded, cloned or run.",
};

/**
 * Says plainly whether a GitHub repository was uploaded to a sandbox. The scanner never uploads one, so the badge
 * always reads "Not uploaded"; the stage only changes the explanation.
 */
export function SandboxStatus({ repo, stage }: { repo: string | null; stage: SandboxStage }) {
  // The title above already names the repository, and the result should start high on the page.
  if (stage === "done") return <p className="text-sm text-muted">{detail.done}</p>;
  return (
    <div className="sandbox" data-state={repo ? "not-uploaded" : "none"} data-stage={stage}>
      <p className="sandbox-line">
        <span className="sandbox-dot" aria-hidden="true" />
        <span className="sandbox-repo">{repo ? <Plain>{"github.com/" + repo}</Plain> : "No repository yet"}</span>
        <span className="sandbox-badge">{repo ? "Sandbox: not uploaded" : "Sandbox: nothing to upload"}</span>
      </p>
      {repo && <p className="sandbox-detail">{detail[stage]}</p>}
    </div>
  );
}
