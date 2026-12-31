import { Plain } from "../findings/parts.tsx";

export type SandboxStage = "ready" | "scanning" | "done";

const detail: Record<SandboxStage, string> = {
  ready: "IISOR reads the manifest files over the GitHub API. The repository is not uploaded, cloned or run in a sandbox.",
  scanning: "Reading manifest files from GitHub. Nothing is being uploaded to a sandbox.",
  done: "Read from GitHub. No sandbox upload was made.",
};

/**
 * Says plainly whether a GitHub repository was uploaded to a sandbox. The scanner never uploads one, so the badge
 * always reads "Not uploaded"; the stage only changes the explanation.
 */
export function SandboxStatus({ repo, stage }: { repo: string | null; stage: SandboxStage }) {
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
