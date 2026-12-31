import "server-only";
import { scan, UnreadableInput, type Detection } from "./pipeline.ts";
import type { createReviewStore } from "../../app/api/review.ts";
import { createContext, type Dependencies } from "../mcp/context.ts";
import { containsSecret, readText } from "../mcp/io.ts";
import { DependencyRiskReport, ScanRequest, SSEStreamEvent } from "../schemas/scan.ts";
import type { ScanContext } from "../schemas/ports.ts";

export type RunScan = (input: ScanRequest, ctx: ScanContext) => Promise<DependencyRiskReport>;
type Options = Dependencies & { run?: RunScan; timeoutMs?: number; detection?: Detection;
  reviews?: ReturnType<typeof createReviewStore> };

function encode(event: SSEStreamEvent) {
  const data = JSON.stringify(SSEStreamEvent.parse(event));
  if (containsSecret(data)) throw Error();
  return new TextEncoder().encode("data: " + data + "\n\n");
}

export function createScanHandler(options: Options = {}) {
  // Shared process ceiling also bounds any single IP. Do not trust proxy headers.
  let windowEnd = 0;
  let requests = 0;
  let active = 0;
  async function handle(request: Request, keep: boolean): Promise<Response> {
    if (Date.now() >= windowEnd) {
      windowEnd = Date.now() + 60000;
      requests = 0;
    }
    if (++requests > 12 || active >= 3)
      return Response.json({ message: "Scan limit reached." }, { status: 429 });
    active++;
    let input: ScanRequest;
    try {
      if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
        throw Error();
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
      input = ScanRequest.parse(JSON.parse(await readText(request, 1048576, signal)));
    } catch {
      active--;
      return Response.json({ message: "Invalid scan request." }, { status: 400 });
    }

    const cancel = new AbortController();
    const timeoutMs = options.timeoutMs ?? 60000;
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = AbortSignal.any([request.signal, cancel.signal, deadline]);
    const offline = input.inputType === "preset" && input.presetId === "preset-axios-replay";
    const headers = new Headers({ "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no",
      "X-PhantomSBOM-Review": "disabled" });
    const session = offline || !keep ? undefined : options.reviews?.begin(request, headers);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: SSEStreamEvent) => {
          signal.throwIfAborted();
          controller.enqueue(encode(event));
        };
        const scope = createContext(signal, send, offline, { softMs: timeoutMs * 0.75, ...options });
        let finished = false;
        function end(message?: string) {
          if (finished) return;
          finished = true;
          signal.removeEventListener("abort", aborted);
          active--;
          void scope.close();
          if (cancel.signal.aborted) return;
          if (message) controller.enqueue(encode({ type: "error", payload: { message, recoverable: false } }));
          controller.close();
        }
        function aborted() { end(deadline.aborted ? "Scan deadline exceeded." : undefined); }
        if (signal.aborted) return aborted();
        signal.addEventListener("abort", aborted, { once: true });
        async function run() {
          scope.phase(0, "running", "Validating input");
          if (!options.run && !options.detection) return end("Detection modules are not connected yet.");
          const report = DependencyRiskReport.parse(options.detection
            ? await scan(input, scope, options.detection) : await options.run!(input, scope.ctx));
          if (finished) return;
          const inspectedVersions = new Set(report.packages
            .filter(p => report.isReplay || p.checksRun.includes("Release comparison"))
            .map(p => JSON.stringify([p.ecosystem, p.name, p.currentVersion])));
          const deepCount = report.target.coverage ? inspectedVersions.size : report.target.deepInspectedCount;
          if (report.isReplay !== offline || deepCount > (input.options?.maxForensicPackages ?? 150))
            throw Error();
          const inspected = report.packages.filter(p => p.investigation).length;
          if (inspected > (input.options?.maxInvestigations ?? 5)) throw Error();
          if (!inspected) scope.phase(4, "warning", "Investigation skipped");
          scope.phase(5, "completed", "Report ready");
          const trace = scope.trace(report.scanId);
          const { searchCalls, executeCalls, quirksHealed } = trace.summaryMetrics;
          report.produckTelemetry = {
            activity: trace.summaryMetrics.activity, discovered: trace.summaryMetrics.servicesDiscovered,
            mcpToolsLoaded: searchCalls + executeCalls ? 2 : 0, totalSearchCalls: searchCalls, totalExecuteCalls: executeCalls,
            quirksSelfHealedCount: quirksHealed, estimatedTokensSavedInSandbox: null,
            // Failed calls stay in the trace and the counts. error_retried means the retry succeeded.
            servicesDynamicallyUsed: [...new Set(trace.events.flatMap(e =>
              e.type === "mcp_execute" && e.payload.status !== "failed" ? e.payload.servicesCalled : []))],
            directServicesUsed: [...new Set(trace.events.flatMap(e =>
              e.type === "direct_call" && e.payload.status === "success" ? [e.payload.service] : []))],
          };
          // Validate both frames before committing either terminal event.
          const final = encode({ type: "final_report", payload: report });
          const ready = encode({ type: "trace_ready", payload: trace });
          for (const p of report.packages) {
            if (p.verdict === "RED_KNOWN_ADVISORY" || p.verdict === "ORANGE_SUSPICIOUS_RELEASE")
              send({ type: "package_flagged", payload: { packageName: p.name, ecosystem: p.ecosystem,
                version: p.currentVersion, verdict: p.verdict, headline: p.verdict === "RED_KNOWN_ADVISORY"
                  ? "Matching advisory" : "Release signals warrant review" } });
          }
          controller.enqueue(final);
          controller.enqueue(ready);
          if (session) options.reviews?.save(session, report, input.options?.maxInvestigations ?? 5, scope.budget);
          end();
        }
        void run().catch(error => end(error instanceof UnreadableInput ? error.message : "Scan could not be completed."));
      },
      cancel() { cancel.abort(); },
    });
    return new Response(stream, { headers });
  }
  // once: for callers that cannot follow up. Saving their scans would push out those of people using the page.
  return Object.assign((request: Request) => handle(request, true), { once: (request: Request) => handle(request, false) });
}
