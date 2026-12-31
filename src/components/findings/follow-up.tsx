"use client";

import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import { packageKey } from "../../lib/schemas/ports.ts";
import type { PackageFinding } from "../../lib/schemas/scan.ts";
import { CallList } from "../scan/activity.tsx";
import type { AlertState, Reviews } from "../scan/review-store.ts";
import { InvestigationDetails, Section } from "./evidence.tsx";
import { Plain } from "./parts.tsx";
import { utcSeconds } from "./view.ts";

const scanExpired = "This scan has expired. Run a new scan to continue.";

function useReview(reviews: Reviews, key: string) {
  const state = useSyncExternalStore(reviews.subscribe, reviews.getState, reviews.getState);
  return { expired: state.expired, ...state.get(key) };
}

// A button that disappears after use would drop keyboard focus, so it moves to the outcome.
function Outcome({ step, children }: { step: string; children: ReactNode }) {
  const region = useRef<HTMLDivElement>(null);
  const seen = useRef(step);
  useEffect(() => {
    if (seen.current === step) return;
    seen.current = step;
    const active = document.activeElement;
    if (active === document.body || active instanceof HTMLDialogElement) region.current?.focus();
  }, [step]);
  return <div ref={region} role="status" tabIndex={-1}>{children}</div>;
}

function LiveInvestigation({ id, reviews }: { id: string; reviews: Reviews }) {
  const { expired, investigation: s } = useReview(reviews, id);
  const offered = !expired && ["idle", "running", "failed"].includes(s.status);
  return (
    <>
      <Outcome step={s.status}>
        <p>
          {s.status === "done" ? "Investigation finished."
            : s.status === "running" ? "Investigating. This can take up to 45 seconds."
            : expired ? scanExpired
            : s.message ? <Plain>{s.message}</Plain>
            : "Looks for GitHub releases, issues and security reports on the web. A scan allows five of these in total."}
        </p>
      </Outcome>
      {offered && (
        <button type="button" className="button mt-3" aria-disabled={s.status === "running"} onClick={() => reviews.investigate(id)}>
          {s.status === "running" ? "Investigating" : s.status === "failed" ? "Try again" : "Investigate further"}
        </button>
      )}
      {s.result && (
        <>
          <InvestigationDetails investigation={s.result.investigation} />
          <h4 className="mt-4 font-semibold">Calls made</h4>
          {s.result.events.length ? (
            <><CallList events={s.result.events} /><p className="text-muted">These calls are not in the trace download.</p></>
          ) : <p className="text-muted">None recorded</p>}
        </>
      )}
    </>
  );
}

export function InvestigationSection({ finding: p, reviews }: { finding: PackageFinding; reviews: Reviews | string }) {
  return (
    <Section title="Investigation">
      {p.investigation ? <><p>Done during the scan.</p><InvestigationDetails investigation={p.investigation} /></>
        : typeof reviews === "string" ? <p className="text-muted">{reviews}</p>
        : p.currentVersion === null ? <p className="text-muted">Not available without an exact version.</p>
        : <LiveInvestigation id={packageKey({ ...p, version: p.currentVersion })} reviews={reviews} />}
    </Section>
  );
}

function alertText({ status, message, via }: AlertState): ReactNode {
  switch (status) {
    case "idle": return "Preview only. Discord delivery is disabled.";
    case "loading": return "Creating the preview. Nothing has been sent.";
    case "ready": return "Nothing has been sent. Approving sends this exact message once.";
    case "sending": return "Waiting for the server to confirm.";
    case "expired": return "This preview has expired or was already used. This attempt sent nothing.";
    case "refused": return <><Plain>{message}</Plain> This attempt sent nothing.</>;
    case "failed": return <><Plain>{message}</Plain> Nothing has been sent.</>;
    case "unavailable": return "Discord alerts are not enabled on this server. Nothing has been sent.";
    case "unknown": return "Delivery unknown. Check Discord before creating another preview.";
    case "disabled": return "Approved, but sending is turned off on this server. Nothing was sent.";
    case "accepted": return via === "fake" ? "Accepted by a test sender. No real message was sent." : <>Accepted for delivery through <Plain>{via}</Plain>.</>;
  }
}

function LiveAlert({ id, reviews }: { id: string; reviews: Reviews }) {
  const { expired, alert: s } = useReview(reviews, id);
  const canPreview = !expired && ["idle", "loading", "expired", "refused", "failed", "unknown"].includes(s.status);
  const again = s.status === "failed" ? "Try again" : "Create a new preview";
  const approving = !s.preview?.previewOnly && (s.status === "ready" || s.status === "sending");
  return (
    <>
      <Outcome step={s.status}>
        <p>{expired && ["idle", "failed", "expired"].includes(s.status) ? scanExpired : s.preview?.previewOnly ? "Preview only. Discord delivery is disabled." : alertText(s)}</p>
      </Outcome>
      {s.preview && (
        <figure className="mt-3">
          <figcaption className="text-sm text-muted">Exact message</figcaption>
          <p className="border border-line bg-page px-3 py-2 font-mono text-sm whitespace-pre-wrap"><Plain>{s.preview.message}</Plain></p>
          {s.status === "ready" && <p className="mt-2">Expires at <time dateTime={s.preview.expiresAt}>{utcSeconds(s.preview.expiresAt)}</time></p>}
        </figure>
      )}
      {canPreview && (
        <button type="button" className="button mt-3" aria-disabled={s.status === "loading"} onClick={() => reviews.preview(id)}>
          {s.status === "idle" ? "Preview Discord message" : s.status === "loading" ? "Creating preview" : again}
        </button>
      )}
      {approving && (
        // The second click of a double-click on the preview button could land here.
        <button type="button" className="primary mt-3" aria-disabled={s.status === "sending"}
          onClick={event => { if (event.detail < 2) void reviews.approve(id); }}>
          {s.status === "sending" ? "Sending" : "Approve and send"}
        </button>
      )}
    </>
  );
}

export function AlertSection({ finding: p, reviews }: { finding: PackageFinding; reviews: Reviews | string }) {
  if (p.verdict !== "RED_KNOWN_ADVISORY" && p.verdict !== "ORANGE_SUSPICIOUS_RELEASE") return null;
  return (
    <Section title="Discord alert">
      {typeof reviews === "string" ? <p className="text-muted">{reviews}</p>
        : <LiveAlert id={packageKey({ ...p, version: p.currentVersion })} reviews={reviews} />}
    </Section>
  );
}
