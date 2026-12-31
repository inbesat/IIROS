import "server-only";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";

export const endpoint = "https://agentic.tryproduck.com/mcp";
export interface Session {
  call(name: "search" | "execute", code: string, signal: AbortSignal): Promise<unknown>;
  close(): Promise<void>;
}

// Internal adapter. Only transport-owned templates are passed to this boundary.
export function createSession(): Session {
  const key = process.env.PRODUCK_API_KEY?.trim();
  if (!key) throw Error();
  const client = new Client({ name: "phantomsbom", version: "1.2" });
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { headers: { Authorization: "Bearer " + key }, redirect: "error" },
    fetch: (url, init) => {
      if (String(url) !== endpoint) throw Error();
      return fetch(url, { ...init, redirect: "error", cache: "no-store" });
    },
  });
  let connected: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  return {
    async call(name, code, signal) {
      signal.throwIfAborted();
      if (closing) throw Error();
      connected ??= client.connect(transport, { signal, timeout: 6000 });
      await connected;
      signal.throwIfAborted();
      const result = await client.callTool({ name, arguments: { code } }, undefined,
        { signal, timeout: 8000 });
      const content = z.array(z.object({ type: z.literal("text"), text: z.string().max(2097152) })).length(1);
      const envelope = result.structuredContent ?? JSON.parse(content.parse(result.content)[0].text);
      // Produck also flags an upstream HTTP error as a tool error. Its status decides whether a retry makes sense.
      if (result.isError) return z.object({ result: z.looseObject({ status: z.int() }), error: z.null() }).parse(envelope).result;
      return z.object({ result: z.unknown() }).parse(envelope).result;
    },
    close() {
      return closing ??= client.close().catch(() => transport.close());
    },
  };
}
