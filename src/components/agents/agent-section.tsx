import saved from "../../../demo/latest-mcp-example.json";
import { CopyCommands } from "./copy-commands.tsx";

const words = (id: string) => id[0] + id.slice(1).toLowerCase().replaceAll("_", " ");
const [found] = saved.structuredContent.packages;

const tools = [
  { name: "check_package", text: "Checks one npm or PyPI release. Without a version, it checks the latest." },
  { name: "check_manifest", text: "Checks the text of a dependency file, such as package-lock.json or requirements.txt." },
];

/** Shows how to connect a coding agent to this site's own MCP endpoint. */
export function AgentSection({ locked }: { locked: boolean }) {
  return (
    <section id="agents" tabIndex={-1} className="agents" aria-labelledby="agents-title">
      <div className="min-w-0">
        <h2 id="agents-title">Use it from your coding agent</h2>
        <p className="mt-3 max-w-xl text-lg">Connect IISOR over MCP, and your agent can check a package before it installs it.</p>
        <CopyCommands items={[
          { label: "Claude Code", name: "command", before: "claude mcp add --transport http iisor " },
          { label: "Other clients, over Streamable HTTP", name: "address" },
        ]} />
        {locked && <p className="mt-3">This site asks for a login. Add it in your client&apos;s secret store.</p>}
        <dl className="agent-tools">
          {tools.map(t => <div key={t.name}><dt>{t.name}</dt><dd>{t.text}</dd></div>)}
        </dl>
      </div>
      <figure className="agent-reply">
        <figcaption>
          <p className="font-semibold">What the agent gets back</p>
          <p className="text-sm text-muted">Saved reply, 31 December 2026</p>
        </figcaption>
        <p className="agent-call">{saved.request.name}: {found.package} {found.version}</p>
        <p className="agent-decision">{words(found.decision.toUpperCase())}</p>
        <dl>
          <div>
            <dt>{found.advisories.length} known advisories</dt>
            <dd><ul>{found.advisories.map(a => <li key={a.id}><code>{a.id}</code> {a.severity.toLowerCase()}</li>)}</ul></dd>
          </div>
          <div><dt>Release change</dt><dd>{found.signals.map(s => words(s.id)).join(", ")}</dd></div>
          <div><dt>Not checked</dt><dd>{found.notChecked.map(words).join(", ")}</dd></div>
          <div><dt>Next step</dt><dd>{words(found.humanReview.toUpperCase())}. A person should review this.</dd></div>
        </dl>
      </figure>
      <p className="agent-note">It reads public metadata only and never installs anything. No alert is not proof that a package can be trusted.</p>
    </section>
  );
}
