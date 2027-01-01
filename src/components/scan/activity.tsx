import type { ReactNode } from "react";
import type { DependencyRiskReport, SSEStreamEvent, TraceEvent } from "../../lib/schemas/scan.ts";
import { Diff, Plain } from "../findings/parts.tsx";
import { plural } from "../findings/view.ts";

type Of<T extends TraceEvent["type"]> = Extract<TraceEvent, { type: T }>["payload"];
const ms = (value: number) => `${Math.round(value)} ms`;
const list = (items: string[], empty: string) => items.length ? <Plain>{items.join(", ")}</Plain> : empty;

function Entry({ via, title, outcome, children }: { via: string; title: ReactNode; outcome: string; children?: ReactNode }) {
  return (
    <li className="activity-entry">
      <p className="text-sm text-muted"><span className="via">{via}</span> {outcome}</p>
      <p>{title}</p>
      {children}
    </li>
  );
}

function Code({ code }: { code?: string }) {
  if (!code) return null;
  return <details className="mt-1"><summary>Request template</summary><Diff label="Request template">{code}</Diff></details>;
}

function Search({ event: e }: { event: Of<"mcp_search"> }) {
  return (
    <Entry via="Produck search" title={<>Goal: <Plain>{e.goal}</Plain></>}
      outcome={`${e.status === "success" ? "Completed" : "Failed"}, ${ms(e.durationMs)}`}>
      <dl className="activity-facts">
        <div><dt>Candidates</dt><dd>{list(e.discoveredServices, "None found")}, {plural(e.routesFound, "route")}</dd></div>
        <div><dt>Selected</dt><dd>{e.selectedService ? <Plain>{e.selectedService}</Plain> : "No suitable service"}</dd></div>
        {e.quirksSurfaced.length > 0 && <div><dt>Notes</dt><dd>{list(e.quirksSurfaced, "")}</dd></div>}
      </dl>
      <Code code={e.code} />
    </Entry>
  );
}

const kb = (bytes: number) => bytes < 1000 ? bytes + " bytes" : (bytes / 1000).toFixed(1) + " KB";
const executeOutcome = { success: "Completed", error_retried: "Needed a second attempt", failed: "Failed" };

function Item({ event }: { event: SSEStreamEvent }) {
  switch (event.type) {
    case "mcp_search": return <Search event={event.payload} />;
    case "mcp_execute": {
      const e = event.payload;
      return (
        <Entry via="Produck call" title={<Plain>{e.purpose}</Plain>} outcome={`${executeOutcome[e.status]}${e.statusCode ? " HTTP " + e.statusCode : ""}, ${ms(e.durationMs)}`}>
          <p className="text-sm text-muted">Service: {list(e.servicesCalled, "None recorded")}</p>
          {!!e.rawPayloadBytes && e.compactPayloadBytes !== null && (
            <p className="text-sm text-muted">Data: {kb(e.rawPayloadBytes)} read in Produck&apos;s sandbox, {kb(e.compactPayloadBytes)} returned</p>
          )}
          <Code code={e.code} />
        </Entry>
      );
    }
    case "direct_call": {
      const e = event.payload;
      return <Entry via="Direct call" title={<>{e.service === "other" ? "Other service" : e.service}: <Plain>{e.purpose}</Plain></>}
        outcome={`${e.status === "success" ? "Completed" : "Failed"}, ${ms(e.durationMs)}`} />;
    }
    case "quirk_healed": {
      const e = event.payload;
      return (
        <Entry via="Recovered" title={<><Plain>{e.provider}</Plain>: <Plain>{e.appliedFix}</Plain></>} outcome={`after HTTP ${e.httpStatus}`}>
          <p className="text-sm text-muted"><Plain>{e.originalError}</Plain></p>
        </Entry>
      );
    }
    case "error":
      return <Entry via={event.payload.recoverable ? "Notice" : "Error"} title={<Plain>{event.payload.message}</Plain>}
        outcome={event.payload.recoverable ? "Scan continued" : "Scan ended"} />;
    default: return null;
  }
}

export function CallList({ events }: { events: TraceEvent[] }) {
  return <ol>{events.map((event, i) => <Item key={i} event={event} />)}</ol>;
}

type Phase = Extract<SSEStreamEvent, { type: "phase_update" }>["payload"];
type Stage = { stage: number; label: string; updates: Phase[]; events: SSEStreamEvent[] };

/** Keeps arrival order. A new section starts whenever the stage changes. */
export function stages(events: SSEStreamEvent[]): Stage[] {
  const result: Stage[] = [];
  for (const event of events) {
    if (event.type === "phase_update") {
      const last = result.at(-1);
      if (last?.stage === event.payload.stage && last.label === event.payload.label) last.updates.push(event.payload);
      else result.push({ stage: event.payload.stage, label: event.payload.label, updates: [event.payload], events: [] });
    } else if (!["package_flagged", "final_report", "trace_ready"].includes(event.type)) {
      if (!result.length) result.push({ stage: 0, label: "Scan", updates: [], events: [] });
      result.at(-1)!.events.push(event);
    }
  }
  return result;
}

const phaseStatus = { running: "Started", completed: "Done", warning: "Warning" };

export function Activity({ events, ended = false }: { events: SSEStreamEvent[]; ended?: boolean }) {
  const calls = events.filter(e => ["mcp_search", "mcp_execute", "direct_call"].includes(e.type)).length;
  return (
    <details open className="activity">
      <summary><h2 className="inline text-xl font-semibold">Agent activity</h2> <span className="text-muted">{plural(calls, "call")}</span></summary>
      {events.length === 0 ? <p className="mt-3 text-muted">{ended ? "No updates arrived." : "Waiting for the first update."}</p> : (
        <ol>
          {stages(events).map((s, i) => (
            <li key={i} className="activity-stage">
              <h3 className="font-semibold"><Plain>{s.label}</Plain></h3>
              {s.updates.map((u, j) => (
                <p key={j} className="text-sm">
                  <span className={u.status === "warning" ? "font-semibold" : "text-muted"}>{phaseStatus[u.status]}</span>{" "}
                  <Plain>{u.detail}</Plain>
                </p>
              ))}
              {s.events.length > 0 && <ol>{s.events.map((event, j) => <Item key={j} event={event} />)}</ol>}
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}

export function ServicesUsed({ telemetry: t }: { telemetry: DependencyRiskReport["produckTelemetry"] }) {
  return (
    <section className="mt-8" aria-labelledby="services-title">
      <h2 id="services-title" className="text-xl font-semibold">What the agent used</h2>
      <dl className="context-list mt-3">
        {t.activity && <>
          <div><dt>Discovered</dt><dd>{list(t.discovered ?? [], "None")}</dd></div>
          <div><dt>Selected</dt><dd>{list(t.activity.selected, "None")}</dd></div>
          <div><dt>Attempted</dt><dd>{list(t.activity.attempted, "None")}</dd></div>
          <div><dt>Successful services via Produck</dt><dd>{t.activity.successful.length}</dd></div>
          <div><dt>Failed calls</dt><dd>{t.activity.failed}</dd></div>
          <div><dt>Direct calls</dt><dd>{t.activity.direct}</dd></div>
          <div><dt>Produck calls including discovery</dt><dd>{t.activity.mediated}</dd></div>
          {!!t.activity.skippedAuth && <div><dt>Skipped (authorization unavailable)</dt><dd>{t.activity.skippedAuth}</dd></div>}
          {!!t.activity.skippedBudget && <div><dt>Skipped (budget or time limit)</dt><dd>{t.activity.skippedBudget}</dd></div>}
          {!!t.activity.cached && <div><dt>Cached reads reused</dt><dd>{t.activity.cached}</dd></div>}
        </>}
        <div><dt>Produck searches</dt><dd>{t.totalSearchCalls}</dd></div>
        <div><dt>Produck calls</dt><dd>{t.totalExecuteCalls}</dd></div>
        <div><dt>Services through Produck</dt><dd>{list(t.servicesDynamicallyUsed, "None")}</dd></div>
        <div><dt>Direct services</dt><dd>{list(t.directServicesUsed, "None")}</dd></div>
        <div><dt>Recovered errors</dt><dd>{t.quirksSelfHealedCount}</dd></div>
        <div><dt>Tokens saved</dt><dd>{t.estimatedTokensSavedInSandbox === null ? "Not measured" : `${t.estimatedTokensSavedInSandbox}, estimated`}</dd></div>
      </dl>
    </section>
  );
}
