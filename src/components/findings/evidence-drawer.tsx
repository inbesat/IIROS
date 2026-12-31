"use client";

import { type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { packageKey } from "../../lib/schemas/ports.ts";
import type { PackageFinding } from "../../lib/schemas/scan.ts";
import type { Reviews } from "../scan/review-store.ts";
import { Evidence } from "./evidence.tsx";
import { AlertSection, InvestigationSection } from "./follow-up.tsx";

export type OpenEvidence = (finding: PackageFinding, button: HTMLButtonElement) => void;

/** The full evidence for one package. Both views of a report open the same drawer. */
export function useEvidenceDrawer(mode: string, reviews: Reviews | string): { open: OpenEvidence; drawer: ReactNode } {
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

  const drawer = (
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
  );
  return { open, drawer };
}
