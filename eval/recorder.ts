import type { Session } from "../src/lib/mcp/client.ts";
import { LIMITS } from "../src/lib/mcp/io.ts";

const LIMIT = LIMITS["npm registry"] * 1048576; // One byte more is enough to reproduce "oversized".
type Saved = { ok: true; value: unknown } | { ok: false };
type Page = { bytes: Uint8Array<ArrayBuffer>; status: number; type: string };

async function readCapped(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  while (reader && size <= LIMIT) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader?.cancel();
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Sits below the app's own transport, so a replay runs the same code on the same responses. In memory only. */
export function createRecorder(get: typeof fetch, open: () => Session) {
  const saved = new Map<string, Saved>();
  async function record<T>(key: string, run: () => Promise<T>): Promise<T> {
    try {
      const value = await run();
      saved.set(key, { ok: true, value });
      return value;
    } catch (error) {
      saved.set(key, { ok: false });
      throw error;
    }
  }
  function recall<T>(key: string): T {
    const entry = saved.get(key);
    if (!entry) throw Error("not recorded");
    if (!entry.ok) throw Error("recorded failure");
    return entry.value as T;
  }
  const toResponse = (page: Page) => new Response(page.bytes, { status: page.status, headers: { "content-type": page.type } });
  const callKey = (name: string, code: string) => name + "\n" + code;
  return {
    live: {
      get: (async (url, init) => toResponse(await record<Page>(String(url), async () => {
        const response = await get(url, init);
        return { status: response.status, type: response.headers.get("content-type") ?? "", bytes: await readCapped(response) };
      }))) as typeof fetch,
      open: (): Session => {
        const session = open();
        return { call: (name, code, signal) => record(callKey(name, code), () => session.call(name, code, signal)),
          close: () => session.close() };
      },
    },
    replay: {
      get: (async url => toResponse(recall<Page>(String(url)))) as typeof fetch,
      open: (): Session => ({ call: async (name, code) => structuredClone(recall(callKey(name, code))), close: async () => {} }),
    },
  };
}
