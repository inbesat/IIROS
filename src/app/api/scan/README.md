# Phase 3 handoff for P3 and P2

Send a fetch POST to /api/scan with Content-Type application/json. Use the ScanRequest union from src/lib/schemas/scan.ts. For example, send this harmless empty manifest.

```json
{"inputType":"manifest_text","manifestFilename":"package.json","manifestContent":"{}"}
```

A malformed or oversized request returns HTTP 400 JSON with a message. A busy server returns 429 JSON. For HTTP 200, consume text/event-stream until EOF. The live route currently emits phase_update followed by a nonrecoverable error because P2 is pending. It cannot load samples or inject a runner through a request. Use samples/index.ts in SAMPLE mode for UI work. The integration tests demonstrate both successful and incomplete transcripts using server-injected adapters.

## Reading the stream

The following example uses the existing schemas. Pass an AbortController signal to fetch and abort it on Stop. Treat all payload strings as plain text.

```ts
import { ScanTranscript, SSEStreamEvent, type ScanRequest } from "@/lib/schemas/scan";

async function scan(input: ScanRequest, signal: AbortSignal, onEvent: (e: SSEStreamEvent) => void) {
  const response = await fetch("/api/scan", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input), signal,
  });
  if (!response.ok) throw new Error((await response.json()).message);
  if (!response.body) throw new Error("No stream");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const events: SSEStreamEvent[] = [];
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop()!;
      for (const frame of frames) {
        if (!frame.startsWith("data:")) throw new Error("Invalid frame");
        const event = SSEStreamEvent.parse(JSON.parse(frame.slice(5)));
        events.push(event);
        onEvent(event);
      }
    }
    if (pending) throw new Error("Incomplete frame");
    return ScanTranscript.parse(events);
  } finally {
    await reader.cancel().catch(() => {});
  }
}
```

A recoverable error leaves the stream open. Successful and partial scans terminate with final_report, trace_ready and EOF. A fatal error has recoverable=false and ends the stream without a report. A cancelled stream may have no terminal frames. Preserve event order. An investigation warning indicates a skipped stage. Null byte and token estimates mean unavailable.

## Integration boundary

P1 supplies createScanHandler({ run }) with a server-side RunScan in the integration phase. The runner receives a validated request and ScanContext and returns a DependencyRiskReport. Transport owns the start, completion, trace and terminal frames. Context accepts phase updates and recoverable errors from ports, discarding free-form text. P2 should use ctx.readMetadata and ctx.callDiscovered and check the Result discriminant. Successful registry and MCP reads return decoded bodies. Raw GitHub manifest reads return text. No server credentials or arbitrary URLs belong in these requests.

Current local defaults are 1 MiB per input, 5 seconds to read it, 45 seconds per scan, 8 seconds per direct request, 10 seconds per MCP operation, 80 combined attempts per scan including retries, 3 simultaneous requests and 12 requests per minute per process. The shared process ceiling of 1,000 MCP attempts per UTC day resets on restart. These are development limits. Distributed IP throttling and durable spending controls remain unverified. No LLM, instant web search, alert or investigation execution is enabled.

Run npm test for transport coverage. No key is needed for the test suite. Use npm ci at the app root after syncing the lockfile.
