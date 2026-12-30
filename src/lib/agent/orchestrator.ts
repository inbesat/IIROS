import "server-only";
import { createContext, type Dependencies } from "../mcp/context.ts";
import { readText } from "../mcp/io.ts";
import { DependencyRiskReport, ScanRequest, SSEStreamEvent } from "../schemas/scan.ts";
import type { ScanContext } from "../schemas/ports.ts";

export type RunScan = (input: ScanRequest, ctx: ScanContext) => Promise<DependencyRiskReport>;
type Options = Dependencies & { run?: RunScan; timeoutMs?: number };

function encode(event: SSEStreamEvent) {
  const data = JSON.stringify(SSEStreamEvent.parse(event));
  // Do not emit configured secrets even if an adapter accidentally returns one.
  for (const name of ["PRODUCK_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "DISCORD_WEBHOOK_URL"]) {
    const secret = process.env[name]?.trim();
    if (secret && secret.length >= 8 && data.includes(JSON.stringify(secret).slice(1, -1))) throw Error();
  }
  return new TextEncoder().encode("data: " + data + "\n\n");
}

export function createScanHandler(options: Options = {}) {
  // Shared process ceiling also bounds any single IP. Do not trust proxy headers.
  let windowEnd = 0;
  let requests = 0;
  let active = 0;
  return async function post(request: Request): Promise<Response> {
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
    const deadline = AbortSignal.timeout(options.timeoutMs ?? 45000);
    const signal = AbortSignal.any([request.signal, cancel.signal, deadline]);
    const offline = input.inputType === "preset" && input.presetId === "preset-axios-replay";
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: SSEStreamEvent) => {
          signal.throwIfAborted();
          controller.enqueue(encode(event));
        };
        const scope = createContext(signal, send, offline, options);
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
          if (!options.run) return end("Detection modules are not connected yet.");
          const report = DependencyRiskReport.parse(await options.run(input, scope.ctx));
          if (finished) return;
          if (report.isReplay !== offline || report.target.deepInspectedCount > (input.options?.maxForensicPackages ?? 15))
            throw Error();
          const inspected = report.packages.filter(p => p.investigation).length;
          if (inspected > (input.options?.maxInvestigations ?? 5)) throw Error();
          if (!inspected) scope.phase(4, "warning", "Investigation skipped");
          scope.phase(5, "completed", "Report ready");
          const trace = scope.trace(report.scanId);
          const { searchCalls, executeCalls, quirksHealed } = trace.summaryMetrics;
          report.produckTelemetry = {
            mcpToolsLoaded: 2, totalSearchCalls: searchCalls, totalExecuteCalls: executeCalls,
            quirksSelfHealedCount: quirksHealed, estimatedTokensSavedInSandbox: null,
            servicesDynamicallyUsed: [...new Set(trace.events.flatMap(e =>
              e.type === "mcp_execute" ? e.payload.servicesCalled : []))],
            directServicesUsed: [...new Set(trace.events.flatMap(e =>
              e.type === "direct_call" ? [e.payload.service] : []))],
          };
          // Validate both frames before committing either terminal event.
          const final = encode({ type: "final_report", payload: report });
          const ready = encode({ type: "trace_ready", payload: trace });
          controller.enqueue(final);
          controller.enqueue(ready);
          end();
        }
        void run().catch(() => end("Scan could not be completed."));
      },
      cancel() { cancel.abort(); },
    });
    return new Response(stream, { headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no",
    } });
  };
}
