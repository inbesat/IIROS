import type { DependencyRiskReport, ProduckTraceExport, ScanRequest, SSEStreamEvent } from "../../lib/schemas/scan.ts";
import { isReplay } from "./request.ts";
import { runScan, ScanFailure, type FailureKind } from "./stream.ts";

export type ScanState = {
  run: number;
  status: "idle" | "connecting" | "running" | "complete" | "fatal" | "stopped" | FailureKind;
  input: ScanRequest | null;
  events: SSEStreamEvent[];
  report: DependencyRiskReport | null;
  trace: ProduckTraceExport | null;
  message: string;
};
export const idle: ScanState = { run: 0, status: "idle", input: null, events: [], report: null, trace: null, message: "" };
export const isActive = (s: ScanState) => s.status === "connecting" || s.status === "running";

export function createScanner(fetcher: typeof fetch = (...args) => fetch(...args)) {
  let state = idle;
  let controller: AbortController | undefined;
  const listeners = new Set<() => void>();
  function set(patch: Partial<ScanState>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }

  function receive(event: SSEStreamEvent) {
    const patch: Partial<ScanState> = { status: "running", events: [...state.events, event] };
    if (event.type === "final_report") {
      // A live report must never appear under the replay label, or the reverse.
      if (event.payload.isReplay !== isReplay(state.input)) throw Error();
      patch.report = event.payload;
    }
    if (event.type === "trace_ready" && event.payload.scanId === state.report?.scanId) patch.trace = event.payload;
    if (event.type === "error" && !event.payload.recoverable) patch.message = event.payload.message;
    set(patch);
  }

  function start(input: ScanRequest) {
    controller?.abort();
    const own = controller = new AbortController();
    // Aborting is not instant, so events from an older run can still arrive.
    const current = () => controller === own && !own.signal.aborted;
    set({ ...idle, run: state.run + 1, status: "connecting", input });
    runScan(input, own.signal, fetcher, event => { if (current()) receive(event); }).then(() => {
      if (current()) set({ status: state.report ? "complete" : "fatal" });
    }, (error: unknown) => {
      if (!current()) return;
      const failure = error instanceof ScanFailure ? error : new ScanFailure("broken");
      set({ status: failure.kind, message: failure.message, trace: null });
    });
  }
  function stop() {
    if (!isActive(state)) return;
    controller?.abort();
    set({ status: "stopped" });
  }
  function reset() {
    controller?.abort();
    set({ ...idle, run: state.run });
  }
  return {
    start, stop, reset, getState: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
