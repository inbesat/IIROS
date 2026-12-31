import { ApiError, ScanTranscript, SSEStreamEvent, type ScanRequest } from "../../lib/schemas/scan.ts";

export type FailureKind = "rejected" | "limited" | "unreachable" | "broken";
export class ScanFailure extends Error {
  kind: FailureKind;
  constructor(kind: FailureKind, message = "") {
    super(message);
    this.kind = kind;
  }
}

function parseFrame(frame: string): SSEStreamEvent {
  if (!frame.startsWith("data:")) throw Error();
  return SSEStreamEvent.parse(JSON.parse(frame.slice(5)));
}

export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SSEStreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop()!;
      for (const frame of frames) yield parseFrame(frame);
      if (!done) continue;
      if (pending.trim()) throw Error();
      return;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export async function runScan(input: ScanRequest, signal: AbortSignal, fetcher: typeof fetch,
  onEvent: (event: SSEStreamEvent) => void): Promise<{ reviews: boolean }> {
  let response: Response;
  try {
    response = await fetcher("/api/scan", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal,
    });
  } catch { throw new ScanFailure("unreachable"); }
  if (!response.ok) {
    const parsed = ApiError.safeParse(await response.json().catch(() => null));
    const kind = response.status === 400 ? "rejected" : response.status === 429 ? "limited" : "unreachable";
    throw new ScanFailure(kind, parsed.data?.message);
  }
  try {
    if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) throw Error();
    const events: SSEStreamEvent[] = [];
    for await (const event of readEvents(response.body)) {
      signal.throwIfAborted();
      events.push(event);
      onEvent(event);
    }
    ScanTranscript.parse(events);
    return { reviews: response.headers.get("X-PhantomSBOM-Review") === "session" };
  } catch { throw new ScanFailure("broken"); }
}
