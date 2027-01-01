import type { ReactNode } from "react";
import type { Investigation, PackageFinding } from "../../lib/schemas/scan.ts";
import { supplementaryGaps } from "../../lib/report/outcome.ts";
import { Change, Diff, Plain, SourceLink } from "./parts.tsx";
import { actionNames, coverageLabel, gapList, publisherNames, scoreLabel, signalsByWeight, splitChecks, utc, verdictLabel, versionLabel } from "./view.ts";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="mt-8"><h3 className="mb-3 text-lg font-semibold">{title}</h3>{children}</section>;
}

function TextList({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <p className="text-muted">{empty}</p>;
  return <ul className="list-disc space-y-1 pl-5">{items.map((item, i) => <li key={i}><Plain>{item}</Plain></li>)}</ul>;
}

function EvidenceList({ title, items }: { title: string; items: Investigation["evidenceFor"] }) {
  return (
    <div className="mt-4">
      <h4 className="font-semibold">{title}</h4>
      {items.length ? (
        <ul className="space-y-2">
          {items.map((item, i) => <li key={i}><p><Plain>{item.text}</Plain></p><SourceLink url={item.url} /></li>)}
        </ul>
      ) : <p className="text-muted">None recorded</p>}
    </div>
  );
}

export function InvestigationDetails({ investigation: i }: { investigation: Investigation }) {
  return (
    <>
      <p>This does not change the verdict or score.</p>
      <EvidenceList title="Supports the concern" items={i.evidenceFor} />
      <EvidenceList title="Against the concern" items={i.evidenceAgainst} />
      {i.issueLeads?.length ? <EvidenceList title="Unverified issue leads" items={i.issueLeads} /> : null}
      {i.webReports?.length ? (
        <div className="mt-4">
          <h4 className="font-semibold">Unverified web leads</h4>
          <p className="text-muted">Headlines alone cannot establish whether this release was affected.</p>
          <ul className="mt-2 space-y-3">
            {i.webReports.map(r => <li key={r.url}>
              <p><Plain>{r.text}</Plain></p>
              <p className="text-sm text-muted">
                {r.scope === "version_mentioned" ? "Version mentioned" : r.scope === "other_version" ? "Another version mentioned" : "Package context"}
                {r.tone === "reassuring" && " · Reassuring language"}
                {" · "}{r.publishedDate ?? "Date unavailable"}
              </p>
              <SourceLink url={r.url} />
            </li>)}
          </ul>
        </div>
      ) : null}
      {i.repositoryContext && <EvidenceList title="Repository context" items={i.repositoryContext} />}
      <h4 className="mt-4 font-semibold">Alternative explanation</h4>
      <p>{i.innocentExplanation ? <Plain>{i.innocentExplanation}</Plain> : "None recorded"}</p>
      <h4 className="mt-4 font-semibold">Not found</h4>
      <TextList items={i.notFound} empty="None recorded" />
      {i.stopReason && <><h4 className="mt-4 font-semibold">Why the review stopped</h4><p><Plain>{i.stopReason}</Plain></p></>}
      {i.nextStep && <><h4 className="mt-4 font-semibold">Next step</h4><p><Plain>{i.nextStep}</Plain></p></>}
    </>
  );
}

const yesNo = (value: boolean | null) => value === null ? "Unknown" : value ? "Yes" : "No";

export function Evidence({ finding: p, titleId, investigation, alert }: {
  finding: PackageFinding; titleId: string; investigation?: ReactNode; alert?: ReactNode;
}) {
  const score = scoreLabel(p);
  const repo = p.repoMetadata;
  const checks = splitChecks(p.checksRun);
  const extra = supplementaryGaps(p).map(gap => gap.text);
  const context: [string, string][] = [
    ["Previous release", repo.lastReleaseDate ? utc(repo.lastReleaseDate) : "Unknown"],
    ["Gap before release", repo.dormancyGapDays === null ? "Unknown" : `${repo.dormancyGapDays} days`],
    ["Latest author", repo.latestAuthor ? publisherNames(repo.latestAuthor).join(", ") : "Unknown"],
    ["Maintainers", repo.maintainerCount === null ? "Unknown" : String(repo.maintainerCount)],
    ["Archived", yesNo(repo.isArchived)],
  ];
  return (
    <div>
      <p className="verdict" data-verdict={p.verdict}>{verdictLabel(p)}</p>
      <h2 id={titleId} className="mt-1 text-2xl font-semibold"><Plain>{p.name}</Plain></h2>
      <p className="mt-1 text-muted">{p.ecosystem} <span className="font-mono"><Plain>{versionLabel(p)}</Plain></span></p>
      {score && <p className="mt-3">{score}{p.takeoverRiskScore > 0 && ". A triage aid for ordering reviews."}</p>}

      {(p.confidence || p.discoveryMethod || p.sourcePath || p.evidence) && (
        <Section title="Provenance">
          <dl className="context-list">
            {p.confidence && <div><dt>Confidence</dt><dd>{p.confidence}</dd></div>}
            {p.discoveryMethod && <div><dt>Discovery method</dt><dd>{p.discoveryMethod.replaceAll("_", " ")}</dd></div>}
            {p.isDirect !== undefined && <div><dt>Relation</dt><dd>{p.isDirect ? "Direct" : "Transitive"}</dd></div>}
            {p.sourcePath && (
              <div>
                <dt>Location</dt>
                <dd className="font-mono text-sm">
                  <Plain>{p.sourcePath + (p.sourceLine !== undefined ? `:${p.sourceLine}` : "")}</Plain>
                </dd>
              </div>
            )}
          </dl>
          {p.evidence && <p className="mt-2 text-sm text-muted"><Plain>{p.evidence}</Plain></p>}
        </Section>
      )}

      {p.vulnerabilities.length > 0 && (
        <Section title="Published advisories">
          <ul className="space-y-4">
            {p.vulnerabilities.map((v, i) => (
              <li key={i}>
                <div className="flex flex-wrap items-center justify-between gap-x-4">
                  <strong><Plain>{v.id}</Plain>, {v.severity.toLowerCase()} severity</strong>
                  <SourceLink url={v.referenceUrl} />
                </div>
                <p><Plain>{v.summary}</Plain></p>
                {v.aliases.length > 0 && <p className="text-muted">Also listed as <Plain>{v.aliases.join(", ")}</Plain></p>}
                <p>{v.fixedVersion ? <>Fixed in <span className="font-mono"><Plain>{v.fixedVersion}</Plain></span></> : "No fixed version listed"}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="What changed">
        {p.behavioralSignals.length ? (
          <ol className="space-y-5">
            {signalsByWeight(p).map((s, i) => (
              <li key={i} data-signal={s.signalId}>
                <Change signal={s} />
                <p className="mt-2"><Plain>{s.evidence}</Plain></p>
                <p className="text-sm text-muted">Adds {s.weight} to the triage score</p>
              </li>
            ))}
          </ol>
        ) : <p className="text-muted">{p.checkCoverage === "full" ? "No signals found in the completed checks." : "No signals recorded. Some checks did not complete."}</p>}
      </Section>

      <Section title="Coverage">
        {p.sourceFiles?.length ? <p><strong>Source files</strong> <Plain>{p.sourceFiles.join(", ")}</Plain></p> : null}
        {repo.distributions && (
          <p className="my-2"><strong>Published distributions</strong> {{
            wheel_only: "Wheels only.", source_only: "Source only.", mixed: "Wheels and source.", unknown: "Incomplete file metadata.",
          }[repo.distributions]} Platform compatibility and the file an installer would choose are unknown.</p>
        )}
        <p>{coverageLabel(p)}</p>
        {p.currentVersion === null && <p className="mt-2">No exact version. Release checks did not run.</p>}
        {(checks.cutoff || checks.advisoriesOff) && (
          <dl className="context-list mt-2">
            {checks.cutoff && <div><dt>Case cutoff</dt><dd>{utc(checks.cutoff)}</dd></div>}
            {checks.advisoriesOff && <div><dt>Advisory lookup</dt><dd>Disabled for this replay</dd></div>}
          </dl>
        )}
        <h4 className="mt-4 font-semibold">Could not check</h4>
        <TextList items={gapList(p)} empty="No gaps recorded" />
        {extra.length > 0 && (
          <>
            <h4 className="mt-4 font-semibold">Extra evidence not retrieved</h4>
            <p className="text-muted">This does not change the verdict or score.</p>
            <TextList items={extra} empty="" />
          </>
        )}
        <h4 className="mt-4 font-semibold">Checks run</h4>
        <TextList items={checks.completed} empty="None recorded" />
        {checks.sources.length > 0 && <EvidenceList title="Replay sources" items={checks.sources} />}
      </Section>

      {investigation}

      <Section title="Suggested step">
        <p className="font-semibold">{actionNames[p.remediation.action]}</p>
        {p.remediation.recommendedVersion && (
          <p>Version <span className="font-mono"><Plain>{p.remediation.recommendedVersion}</Plain></span></p>
        )}
        <p><Plain>{p.remediation.rationale}</Plain></p>
        {p.remediation.patchDiff && <div className="mt-3"><Diff label="Illustrative change · review constraints and regenerate hashes">{p.remediation.patchDiff}</Diff></div>}
      </Section>

      {alert}

      <Section title="Context, not scored">
        <dl className="context-list">
          {context.map(([label, value]) => <div key={label}><dt className="text-muted">{label}</dt><dd><Plain>{value}</Plain></dd></div>)}
        </dl>
        <SourceLink url={repo.repoUrl} />
      </Section>
    </div>
  );
}
