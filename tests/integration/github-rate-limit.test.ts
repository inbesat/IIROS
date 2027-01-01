import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyGitHubRateLimit,
  clearGitHubTreeCache,
  containsSecret,
  GitHubRateLimited,
  NOT_FOUND,
  readDirect,
  readRepositoryTree,
  Refused,
} from "../../src/lib/mcp/io.ts";
import { parseInput, UnreadableRepository } from "../../src/lib/parsers/index.ts";
import { formatRepositoryProblem, problemFrom, resetAtFrom } from "../../src/lib/report/repository-problem.ts";
import type { ScanContext } from "../../src/lib/schemas/ports.ts";

const nowMs = Date.parse("2027-01-01T15:00:00Z");

test("classifyGitHubRateLimit distinguishes rate limits from normal HTTP 403", () => {
  const normal403 = classifyGitHubRateLimit(403, new Headers({ "x-ratelimit-remaining": "42" }), '{"message":"Repository access blocked"}', nowMs);
  assert.equal(normal403, null, "permission/resource 403 must not be misclassified as a rate limit");

  const resetEpoch = String(Math.floor((nowMs + 120_000) / 1000));
  const primary403 = classifyGitHubRateLimit(403, new Headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": resetEpoch }), "", nowMs);
  assert.equal(primary403?.kind, "primary");
  assert.equal(primary403?.resetAt, "2027-01-01T15:02:00Z");

  const secondary403 = classifyGitHubRateLimit(403, new Headers({ "retry-after": "60" }), "", nowMs);
  assert.equal(secondary403?.kind, "secondary");
  assert.equal(secondary403?.resetAt, "2027-01-01T15:01:00Z");

  const bodySecondary403 = classifyGitHubRateLimit(403, new Headers(), '{"message":"You have exceeded a secondary rate limit."}', nowMs);
  assert.equal(bodySecondary403?.kind, "secondary");

  const primary429 = classifyGitHubRateLimit(429, new Headers({ "x-ratelimit-reset": resetEpoch }), "", nowMs);
  assert.equal(primary429?.kind, "primary");
  assert.equal(primary429?.resetAt, "2027-01-01T15:02:00Z");
});

test("GITHUB_TOKEN is sent only to api.github.com, never raw.githubusercontent.com, and redacted by containsSecret", async t => {
  const old = process.env.GITHUB_TOKEN;
  const fakeToken = "ghp_unit_test_secret_token_value";
  process.env.GITHUB_TOKEN = fakeToken;
  t.after(() => {
    clearGitHubTreeCache();
    if (old === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = old;
  });
  assert.equal(containsSecret(`leaked ${fakeToken}`), true);

  const seen: { url: string; auth: string | null }[] = [];
  const fakeFetch = (async (url: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seen.push({ url: String(url), auth: headers.get("authorization") });
    if (String(url).endsWith("/repos/acme/demo")) {
      return Response.json({ default_branch: "main" });
    }
    if (String(url).includes("/git/trees/")) {
      return Response.json({ truncated: false, tree: [{ path: "package.json", type: "blob" }] });
    }
    return new Response("{}", { headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  await readRepositoryTree("acme", "demo", new AbortController().signal, fakeFetch, { useCache: false });
  assert.equal(seen.length, 2);
  assert.ok(seen.every(s => s.url.startsWith("https://api.github.com/") && s.auth === `Bearer ${fakeToken}`));

  await readDirect(
    { source: "raw.githubusercontent.com", owner: "acme", repo: "demo", ref: "main", path: "package.json" },
    new AbortController().signal,
    fakeFetch,
  );
  assert.equal(seen[2].auth, null, "token must never be sent to raw.githubusercontent.com");
});

test("readRepositoryTree caches results and deduplicates concurrent requests", async () => {
  clearGitHubTreeCache();
  let calls = 0;
  const fakeFetch = (async (url: unknown) => {
    calls++;
    await new Promise(r => setTimeout(r, 20));
    if (String(url).endsWith("/repos/acme/shared")) return Response.json({ default_branch: "main" });
    return Response.json({ truncated: false, tree: [{ path: "README.md", type: "blob" }] });
  }) as typeof fetch;

  try {
    const all = await Promise.all([
      readRepositoryTree("acme", "shared", new AbortController().signal, fakeFetch, { useCache: true }),
      readRepositoryTree("acme", "Shared", new AbortController().signal, fakeFetch, { useCache: true }),
      readRepositoryTree("ACME", "shared", new AbortController().signal, fakeFetch, { useCache: true }),
    ]);
    assert.equal(calls, 2, "concurrent identical scans should share one repo + one tree call");
    assert.equal(all[0].defaultBranch, "main");
    await readRepositoryTree("acme", "shared", new AbortController().signal, fakeFetch, { useCache: true });
    assert.equal(calls, 2, "subsequent scan within TTL should reuse cache");
  } finally {
    clearGitHubTreeCache();
  }
});

test("non-rate-limit HTTP 403 throws Refused(403), while rate-limit caches cooldown with resetAt", async () => {
  clearGitHubTreeCache();
  const forbiddenFetch = (async () =>
    new Response('{"message":"Resource not accessible"}', { status: 403, headers: { "x-ratelimit-remaining": "50" } })) as typeof fetch;
  await assert.rejects(
    () => readRepositoryTree("acme", "priv", new AbortController().signal, forbiddenFetch, { useCache: true }),
    (err: unknown) => err instanceof Refused && err.status === 403,
  );

  let hits = 0;
  const resetEpoch = String(Math.floor((Date.now() + 120_000) / 1000));
  const limitedFetch = (async () => {
    hits++;
    return new Response('{"message":"API rate limit exceeded"}', {
      status: 403,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": resetEpoch },
    });
  }) as typeof fetch;
  try {
    await assert.rejects(
      () => readRepositoryTree("acme", "one", new AbortController().signal, limitedFetch, { useCache: true }),
      (err: unknown) => err instanceof GitHubRateLimited && !!err.resetAt,
    );
    await assert.rejects(
      () => readRepositoryTree("acme", "two", new AbortController().signal, limitedFetch, { useCache: true }),
      (err: unknown) => err instanceof GitHubRateLimited && !!err.resetAt,
    );
    assert.equal(hits, 1, "active rate-limit cooldown should avoid hammering GitHub");
  } finally {
    clearGitHubTreeCache();
  }
});

test("rate-limited tree discovery still scans root Cargo.toml via raw.githubusercontent.com and preserves resetAt", async () => {
  const resetAt = "2027-01-01T16:00:00Z";
  const ctx: ScanContext = {
    signal: new AbortController().signal,
    emit() {},
    async callDiscovered() { return { ok: false, reason: "denied", message: "unused" }; },
    async listRepositoryTree() {
      return { ok: false, reason: "unavailable", message: "limit", detail: "rate limited, HTTP 429", resetAt };
    },
    async readMetadata(req) {
      if (req.source === "raw.githubusercontent.com" && req.path === "Cargo.toml") {
        return { ok: true, data: `[dependencies]\nserde = "1.0.210"\n` };
      }
      return { ok: false, reason: "unavailable", message: NOT_FOUND };
    },
  };
  const parsed = await parseInput({ inputType: "github_url", githubUrl: "https://github.com/gelenmedya/rustyfiles" }, ctx);
  assert.equal(parsed.discovery?.rateLimited, true);
  assert.equal(parsed.discovery?.rateLimitResetAt, resetAt);
  assert.deepEqual(parsed.dependencies.map(d => [d.ecosystem, d.name, d.version]), [["crates.io", "serde", "1.0.210"]]);
  assert.ok(parsed.warnings?.some(w => w.includes(resetAt)));

  const emptyCtx: ScanContext = { ...ctx, async readMetadata() { return { ok: false, reason: "unavailable", message: NOT_FOUND }; } };
  await assert.rejects(
    () => parseInput({ inputType: "github_url", githubUrl: "https://github.com/acme/nested-only" }, emptyCtx),
    (err: unknown) => {
      if (!(err instanceof UnreadableRepository)) return false;
      const msg = formatRepositoryProblem(err.problem, err.resetAt);
      return err.problem === "rate_limited" && problemFrom(msg) === "rate_limited" && resetAtFrom(msg) === resetAt;
    },
  );
});
