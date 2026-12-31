"use client";

import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { packageKey } from "../../lib/schemas/ports.ts";
import type { PackageFinding } from "../../lib/schemas/scan.ts";
import type { Reviews } from "../scan/review-store.ts";
import { Evidence } from "./evidence.tsx";
import { AlertSection, InvestigationSection } from "./follow-up.tsx";
import { Change, Plain } from "./parts.tsx";
import { coverageLabel, groups, mainGap, noKnownAdvisories, scoreLabel, topSignal, verdictLabel, versionLabel, visibleText } from "./view.ts";

function MainChange({ finding: p }: { finding: PackageFinding }) {
  const advisory = p.vulnerabilities[0];
  const signal = topSignal(p);
  if (advisory) return (
    <>
      <p><Plain>{advisory.id}</Plain>, {advisory.severity.toLowerCase()} severity</p>
      {p.vulnerabilities.length > 1 && <p className="text-muted">and {p.vulnerabilities.length - 1} more</p>}
    </>
  );
  if (signal) return <Change signal={signal} />;
  if (p.checkCoverage === "full") return <p className="text-muted">No change flagged</p>;
  return (
    <>
      {noKnownAdvisories(p) && <p>No known advisories</p>}
      <p className="text-muted"><Plain>{mainGap(p)}</Plain></p>
    </>
  );
}

// Explicit roles keep table semantics when narrow screens display rows as blocks.
export function FindingsTable({ packages, mode, reviews }: {
  packages: PackageFinding[]; mode: string; reviews: Reviews | string;
}) {
  const [selected, setSelected] = useState<PackageFinding | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();

  function open(p: PackageFinding, button: HTMLButtonElement) {
    opener.current = button;
    // Render first so the dialog can focus its close button.
    flushSync(() => setSelected(p));
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    dialog.current.scrollTop = 0;
  }

  // The browser returns focus itself unless the opener never had it, as in Safari after a click.
  // Close events arrive late, so never take focus from wherever the user went next.
  // The content stays rendered so it can slide out with the drawer.
  function closed() {
    if (!dialog.current?.open && document.activeElement === document.body) opener.current?.focus();
  }

  return (
    <>
      <table role="table" className="findings-table">
        <caption className="sr-only">Package findings, most urgent first</caption>
        <thead role="rowgroup">
          <tr role="row">
            {["Verdict", "Package", "Main change", "Coverage"].map(name => <th key={name} role="columnheader" scope="col">{name}</th>)}
          </tr>
        </thead>
        {groups(packages).map(group => (
          <tbody key={group.label} role="rowgroup">
            <tr role="row" className="group-row">
              <th role="rowheader" scope="rowgroup" colSpan={4}>{group.label} <span className="font-normal text-muted">{group.packages.length}</span></th>
            </tr>
            {group.packages.map(p => (
              <tr key={packageKey({ ...p, version: p.currentVersion })} role="row" className="finding-row">
                <td role="cell">
                  <p className="verdict" data-verdict={p.verdict}>{verdictLabel(p)}</p>
                  {scoreLabel(p) && <p className="text-sm text-muted">{scoreLabel(p)}</p>}
                </td>
                <td role="cell">
                  <p className="font-semibold"><Plain>{p.name}</Plain></p>
                  <p className="text-sm text-muted">{p.ecosystem} <span className="font-mono"><Plain>{versionLabel(p)}</Plain></span></p>
                </td>
                <td role="cell"><MainChange finding={p} /></td>
                <td role="cell">
                  <p>{coverageLabel(p)}</p>
                  <button type="button" className="button mt-2" aria-haspopup="dialog"
                    aria-label={visibleText(`View evidence for ${p.name} ${versionLabel(p)}`)}
                    onClick={event => open(p, event.currentTarget)}>
                    View evidence
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>

      <dialog ref={dialog} className="drawer" aria-labelledby={titleId} onClose={closed}
        onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        {selected && (
          <div className="drawer-body">
            <div className="drawer-bar">
              <button type="button" className="button" onClick={() => dialog.current?.close()}>Close evidence</button>
              {mode && <strong>{mode}</strong>}
            </div>
            <Evidence key={packageKey({ ...selected, version: selected.currentVersion })} finding={selected} titleId={titleId}
              investigation={<InvestigationSection finding={selected} reviews={reviews} />}
              alert={<AlertSection finding={selected} reviews={reviews} />} />
          </div>
        )}
      </dialog>
    </>
  );
}
