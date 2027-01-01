import "server-only";
import { z } from "zod";
import { ManifestFilename } from "../schemas/scan.ts";
import type { MetadataRequest } from "../schemas/ports.ts";
import { npmReader } from "./npm.ts";

export const segment = z.string().max(128).regex(/^[a-zA-Z0-9_][\w.-]*$/);
/** Validated repo-relative POSIX path with no traversal, backslashes or control characters. */
export const repoPath = z.string().min(1).max(512).refine(value => {
  if (value.startsWith("/") || value.includes("\\") || /[\p{Cc}?#%]/u.test(value)) return false;
  return value.split("/").every(part => part.length > 0 && part !== "." && part !== "..");
}, "Invalid repository path");
export const packageName = z.string().max(214).regex(/^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/);
/** Allows ecosystem-native package identities (e.g. Go module paths, Maven group:artifact, Packagist vendor/pkg). */
export const anyPackageName = z.string().min(1).max(256).regex(/^[A-Za-z0-9@][\w./:@+-]*$/);
export const version = z.string().max(100).regex(/^[0-9][\w.+!-]*$/);
/** Names to try, most common first. */
export const README = ["README.md", "readme.md", "README.rst"] as const;
const registry = z.strictObject({
  source: z.enum(["npm registry", "PyPI"]), name: packageName, version: z.union([version, z.literal("latest")]).optional(),
});
const raw = z.strictObject({
  source: z.literal("raw.githubusercontent.com"), owner: segment, repo: segment, ref: segment,
  filename: z.union([ManifestFilename, z.enum(README)]).optional(),
  path: repoPath.optional(),
}).refine(r => !!(r.filename || r.path), "A filename or path is required");

export function metadataURL(input: MetadataRequest) {
  const r = z.union([registry, raw]).parse(input);
  if (r.source === "raw.githubusercontent.com") {
    const target = r.path ? r.path.split("/").map(encodeURIComponent).join("/") : r.filename!;
    return "https://raw.githubusercontent.com/" + [r.owner, r.repo, encodeURIComponent(r.ref), target].join("/");
  }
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
  return ["PRODUCK_API_KEY", "GROQ_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "DISCORD_WEBHOOK_URL", "GITHUB_TOKEN"].some(name => {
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

const MAX_TREE_ENTRIES = 5000;
const TREE_CACHE_TTL_MS = 5 * 60 * 1000;
const TREE_CACHE_MAX = 64;
const MAX_RATE_LIMIT_CACHE_MS = 60 * 60 * 1000;

export class GitHubRateLimited extends Error {
  readonly resetAt: string | null;
  readonly kind: "primary" | "secondary";
  constructor(kind: "primary" | "secondary", resetAt: string | null) {
    super(`GitHub API ${kind} rate limit reached`);
    this.kind = kind;
    this.resetAt = resetAt;
  }
}

/** Parses Retry-After (seconds) or X-RateLimit-Reset (Unix epoch seconds) into an ISO UTC timestamp. */
export function parseRateLimitReset(headers: Headers, nowMs = Date.now()): string | null {
  const retryAfter = headers.get("retry-after")?.trim();
  if (retryAfter && /^\d+$/.test(retryAfter)) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0 && seconds <= 86400) {
      return new Date(nowMs + seconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    }
  }
  const reset = headers.get("x-ratelimit-reset")?.trim();
  if (reset && /^\d+$/.test(reset)) {
    const epochMs = Number(reset) * 1000;
    if (Number.isFinite(epochMs) && epochMs > nowMs - 60000 && epochMs <= nowMs + 86400_000) {
      return new Date(epochMs).toISOString().replace(/\.\d{3}Z$/, "Z");
    }
  }
  return null;
}

/** Distinguishes GitHub primary/secondary rate limits from permission/repository-specific HTTP 403s. */
export function classifyGitHubRateLimit(
  status: number,
  headers: Headers,
  sanitizedBody = "",
  nowMs = Date.now(),
): GitHubRateLimited | null {
  const remaining = headers.get("x-ratelimit-remaining")?.trim();
  const retryAfter = headers.get("retry-after")?.trim();
  if (status === 429) {
    return new GitHubRateLimited(retryAfter ? "secondary" : "primary", parseRateLimitReset(headers, nowMs));
  }
  if (status === 403) {
    if (remaining === "0") return new GitHubRateLimited("primary", parseRateLimitReset(headers, nowMs));
    if (retryAfter || /secondary rate limit|rate limit exceeded|abuse detection/i.test(sanitizedBody)) {
      return new GitHubRateLimited("secondary", parseRateLimitReset(headers, nowMs));
    }
  }
  return null;
}

type TreeData = { defaultBranch: string; truncated: boolean; entries: { path: string; type: "blob" | "tree"; size?: number }[] };
const treeCache = new Map<string, { until: number; data: TreeData }>();
const inFlightTrees = new Map<string, Promise<TreeData>>();
let rateLimitCooldown: { until: number; resetAt: string | null; kind: "primary" | "secondary" } | null = null;

/** Clears the process-level GitHub tree cache (used by tests). */
export function clearGitHubTreeCache() {
  treeCache.clear();
  inFlightTrees.clear();
  rateLimitCooldown = null;
}

const githubRepoSchema = z.object({ default_branch: z.string().min(1).max(255) });
const githubTreeSchema = z.object({
  truncated: z.boolean().optional(),
  tree: z.array(z.object({
    path: z.string(),
    type: z.enum(["blob", "tree", "commit"]),
    size: z.number().nonnegative().optional(),
  })),
});

/** Bounded, read-only GitHub REST API recursive tree reader with optional server-side GITHUB_TOKEN, caching and concurrent dedup. */
export async function readRepositoryTree(
  owner: string,
  repo: string,
  signal: AbortSignal,
  get: typeof fetch,
  options: { useCache?: boolean } = {},
): Promise<TreeData> {
  const safeOwner = segment.parse(owner);
  const safeRepo = segment.parse(repo);
  const cacheKey = `${safeOwner}/${safeRepo}`.toLowerCase();
  const useCache = options.useCache ?? false;

  if (useCache) {
    const cached = treeCache.get(cacheKey);
    if (cached && cached.until > Date.now()) return cached.data;
    if (cached) treeCache.delete(cacheKey);
    if (rateLimitCooldown && rateLimitCooldown.until > Date.now()) {
      throw new GitHubRateLimited(rateLimitCooldown.kind, rateLimitCooldown.resetAt);
    }
    if (rateLimitCooldown) rateLimitCooldown = null;
    const active = inFlightTrees.get(cacheKey);
    if (active) return active;
  }

  const run = async (): Promise<TreeData> => {
    const repoUrl = `https://api.github.com/repos/${encodeURIComponent(safeOwner)}/${encodeURIComponent(safeRepo)}`;
    // Optional server-side least-privilege token (never sent to frontend or raw.githubusercontent.com).
    const token = process.env.GITHUB_TOKEN?.trim();
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": "IIROS-Scanner/2.0",
      ...(token && { Authorization: `Bearer ${token}` }),
    };
    const fetchJson = async (url: string, limit: number) => {
      const response = await get(url, { signal, redirect: "error", cache: "no-store", credentials: "omit", headers });
      if (response.status !== 200) {
        if (response.status === 404) { await response.body?.cancel(); throw new Missing(); }
        let bodyHint = "";
        if (response.status === 403 || response.status === 429) {
          try {
            // Read only a small prefix to detect secondary rate-limit JSON messages safely.
            bodyHint = (await readText(response, 4096, signal)).slice(0, 400);
          } catch {
            await response.body?.cancel().catch(() => {});
          }
          const limited = classifyGitHubRateLimit(response.status, response.headers, bodyHint);
          if (limited) {
            if (useCache) {
              const resetMs = limited.resetAt ? Date.parse(limited.resetAt) : Date.now() + 60_000;
              const until = Math.min(Math.max(resetMs, Date.now() + 30_000), Date.now() + MAX_RATE_LIMIT_CACHE_MS);
              rateLimitCooldown = { until, resetAt: limited.resetAt, kind: limited.kind };
            }
            throw limited;
          }
        } else {
          await response.body?.cancel();
        }
        throw new Refused(response.status);
      }
      const text = await readText(response, limit, signal);
      return JSON.parse(text) as unknown;
    };
    const info = githubRepoSchema.parse(await fetchJson(repoUrl, 1048576));
    const safeBranch = info.default_branch.split("/").map(encodeURIComponent).join("/");
    const treeUrl = `${repoUrl}/git/trees/${safeBranch}?recursive=1`;
    const tree = githubTreeSchema.parse(await fetchJson(treeUrl, 4 * 1048576));
    const entries = tree.tree
      .filter((e): e is { path: string; type: "blob" | "tree"; size?: number } =>
        (e.type === "blob" || e.type === "tree") && repoPath.safeParse(e.path).success)
      .slice(0, MAX_TREE_ENTRIES)
      .map(e => ({ path: e.path, type: e.type, ...(e.size !== undefined && { size: e.size }) }));
    const truncated = !!tree.truncated || tree.tree.length > MAX_TREE_ENTRIES;
    const data: TreeData = { defaultBranch: info.default_branch, truncated, entries };
    if (useCache) {
      if (treeCache.size >= TREE_CACHE_MAX) treeCache.delete(treeCache.keys().next().value!);
      treeCache.set(cacheKey, { until: Date.now() + TREE_CACHE_TTL_MS, data });
    }
    return data;
  };

  if (!useCache) return run();
  const promise = run().finally(() => { inFlightTrees.delete(cacheKey); });
  inFlightTrees.set(cacheKey, promise);
  return promise;
}
