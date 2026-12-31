import type { Signal } from "../../lib/schemas/scan.ts";
import { changeValues, safeLink, signalNames, visibleText } from "./view.ts";

export function Plain({ children }: { children: string }) {
  return <bdi>{visibleText(children)}</bdi>;
}

export function SourceLink({ url }: { url: string | null }) {
  const link = safeLink(url);
  if (!link) return <span className="text-muted">No source link</span>;
  return (
    <a href={link.href} target="_blank" rel="noopener noreferrer" className="source-link">
      Source: {link.host}<span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function Value({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div className={`min-w-0 bg-page px-3 py-2 ${className}`}>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="font-mono text-sm whitespace-pre-wrap">
        {value.trim() ? <Plain>{value}</Plain> : <span className="font-sans text-muted">Not recorded</span>}
      </dd>
    </div>
  );
}

export function Change({ signal }: { signal: Signal }) {
  const values = changeValues(signal);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <span className="font-semibold">{signalNames[signal.signalId]}</span>
        <SourceLink url={signal.sourceUrl} />
      </div>
      {typeof values === "string" ? <p className="border border-line bg-page px-3 py-2">{values}</p> : (
        <dl className="grid grid-cols-2 gap-px border border-line bg-line">
          <Value label="Before" value={values.before} />
          <Value label="After" value={values.after} className="after-value" />
        </dl>
      )}
    </div>
  );
}

export function Diff({ label, children }: { label: string; children: string }) {
  return (
    <pre tabIndex={0} role="region" aria-label={label}
      className="overflow-x-auto border border-line bg-page p-3 font-mono text-sm">
      {visibleText(children)}
    </pre>
  );
}

/** What the headline leaves out: missing coverage, disabled checks and smaller changes. */
export function ReportNotes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return <ul className="report-notes">{notes.map(note => <li key={note}>{note}</li>)}</ul>;
}
