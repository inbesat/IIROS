import "server-only";
import { z } from "zod";
import { ManifestFilename } from "../schemas/scan.ts";
import type { MetadataRequest } from "../schemas/ports.ts";
import { npmReader } from "./npm.ts";

export const segment = z.string().max(128).regex(/^[a-zA-Z0-9_][\w.-]*$/);
export const packageName = z.string().max(214).regex(/^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/);
export const version = z.string().max(100).regex(/^[0-9][\w.+!-]*$/);
/** Names to try, most common first. */
export const README = ["README.md", "readme.md", "README.rst"] as const;
const registry = z.strictObject({
  source: z.enum(["npm registry", "PyPI"]), name: packageName, version: z.union([version, z.literal("latest")]).optional(),
});
const raw = z.strictObject({
  source: z.literal("raw.githubusercontent.com"), owner: segment, repo: segment, ref: segment,
  filename: z.union([ManifestFilename, z.enum(README)]),
});

export function metadataURL(input: MetadataRequest) {
  const r = z.union([registry, raw]).parse(input);
  if (r.source === "raw.githubusercontent.com")
    return "https://raw.githubusercontent.com/" + [r.owner, r.repo, r.ref, r.filename].join("/");
  const name = encodeURIComponent(r.name);
  const suffix = r.version ? "/" + encodeURIComponent(r.version) : "";
  if (r.source === "PyPI") {
    segment.parse(r.name);
    // The index lists every release with its files and upload proofs. Requirements need the page of one version.
    return r.version ? "https://pypi.org/pypi/" + name + suffix + "/json" :
      "https://pypi.org/simple/" + r.name.toLowerCase().replace(/[-_.]+/g, "-") + "/";
  }
  return "https://registry.npmjs.org/" + name + suffix;
}

// A last check on outgoing data, in case an adapter accidentally returns a configured secret.
export function containsSecret(data: string) {
  return ["PRODUCK_API_KEY", "GROQ_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "DISCORD_WEBHOOK_URL"].some(name => {
    const secret = process.env[name]?.trim();
    return secret && secret.length >= 8 && data.includes(JSON.stringify(secret).slice(1, -1));
  });
}

// Limit decoded bytes as well as Content-Length (chunked or compressed responses).
export class Oversized extends Error {}
/** take: receives each part instead of keeping the whole text in memory. */
export async function readText(message: Request | Response, limit: number, signal: AbortSignal, take?: (part: string) => void) {
  if (!message.body) throw Error();
  const reader = message.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    if (Number(message.headers.get("content-length")) > limit) throw new Oversized();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text = "";
    const add = take ?? ((part: string) => { text += part; });
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) { add(decoder.decode()); return text; }
      limit -= value.byteLength;
      if (limit < 0) throw new Oversized();
      add(decoder.decode(value, { stream: true }));
    }
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

/** The Failure message for a repository file that does not exist, as opposed to one that could not be read. */
export const NOT_FOUND = "File not found";
export class Missing extends Error {}
/** GitHub answered a file request with an error. The number is kept, so that a refusal is not taken for an outage. */
export class Refused extends Error {
  readonly status: number;
  constructor(status: number) { super(); this.status = status; }
}

/** The most MiB one read may return. npm records of popular packages are large, and are trimmed while they arrive. */
export const LIMITS = { "raw.githubusercontent.com": 1, "npm registry": 48, PyPI: 4 };
const PYPI_INDEX = "application/vnd.pypi.simple.v1+json";
export async function readDirect(input: MetadataRequest, signal: AbortSignal, get: typeof fetch) {
  const url = metadataURL(input);
  const raw = input.source === "raw.githubusercontent.com";
  const json = input.source === "PyPI" && !input.version ? PYPI_INDEX : "application/json";
  const response = await get(url, {
    signal, redirect: "error", cache: "no-store", credentials: "omit",
    headers: { Accept: raw ? "text/plain" : json },
  });
  const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (response.status !== 200 || !(mime === (raw ? "application/json" : json) || (raw && mime === "text/plain"))) {
    await response.body?.cancel();
    if (raw && response.status !== 200) throw response.status === 404 ? new Missing() : new Refused(response.status);
    throw Error();
  }
  const limit = LIMITS[input.source] * 1048576;
  if (input.source === "npm registry") {
    const record = npmReader();
    await readText(response, limit, signal, record.push);
    return record.end();
  }
  const text = await readText(response, limit, signal);
  return raw ? text : z.record(z.string(), z.unknown()).parse(JSON.parse(text));
}
