import "server-only";
import { z } from "zod";
import type { Failure, ScanContext } from "../schemas/ports.ts";
import { ProduckTraceExport, TraceEvent, type SSEStreamEvent } from "../schemas/scan.ts";
import { createSession, endpoint, type Session } from "./client.ts";
import { GitHubRateLimited, LIMITS, metadataURL, Missing, NOT_FOUND, readDirect, readRepositoryTree, Oversized, Refused } from "./io.ts";
import { approved, discovery, execution, executeTemplate, groupExecution, groupTemplate, plan, searchTemplate, validBody,
  type Plan } from "./routes.ts";

// Count attempts, including rejected calls and retries.
// These guards are local to one process, not durable accounting.
export const SCAN_CALLS = 400;
/** Web searches per UTC day. They are the only Produck calls here that can use paid credits. */
export const WEB_SEARCHES = 50;
let day = "";
let attempts = 0;
let searches = 0;
function reserveTool() {
  const today = now().slice(0, 10);
  if (today !== day) {
    day = today;
    attempts = 0;
    searches = 0;
  }
  return ++attempts <= 1000;
}

export type Dependencies = { open?: () => Session; get?: typeof fetch; budget?: { remaining: number }; softMs?: number };
export const now = () => new Date().toISOString();
const duration = (start: number) => Math.round(performance.now() - start);
const failure = (reason: Failure["reason"], detail?: string): Failure =>
  ({ ok: false, reason, message: "Metadata check unavailable (" + reason + ")", ...(detail && { detail }) });
class TimedOut extends Error {}
const timedOut = (error: unknown) => error instanceof Error &&
  // -32001 is the MCP client's own request timeout.
  (error.name === "TimeoutError" || (error as Error & { code?: unknown }).code === -32001);

/** The status is a number we read. Provider text never enters the message. */
function statusFailure(status: number): Failure {
  const cause = status === 401 || status === 403 ? "access refused" : status === 404 ? "not found" : status === 429 ? "rate limited"
    : status >= 300 && status < 400 ? "moved" : status >= 400 && status < 500 ? "request rejected" : status >= 500 ? "provider error" : "unreadable answer";
  return failure(status === 401 || status === 403 ? "denied" : "unavailable", status >= 300 ? cause + ", HTTP " + status : cause);
}
function routeFailure(d: ReturnType<typeof discovery.parse> | undefined): Failure {
  return failure("denied", d?.auth === "connect_required" ? "account connection required" : d && !d.count ? "no matching route" : "route not approved");
}

export function createContext(signal: AbortSignal, send: (event: SSEStreamEvent) => void,
  offline: boolean, deps: Dependencies = {}) {
  const start = performance.now();
  const events: TraceEvent[] = [];
  const stop = new AbortController();
  const lifetime = AbortSignal.any([signal, stop.signal]);
  let session: Session | undefined;
  // Sessions with a rejected call. New calls avoid them, but reads already waiting on one may still finish.
  const retired = new Set<Session>();
  const budget = deps.budget ?? { remaining: SCAN_CALLS };
  /** share: the part of the scan's time after which this stage starts nothing new. */
  type Allowance = { remaining: number; share?: number };
  let allowance: Allowance = { remaining: Infinity };
  const outOfTime = () => performance.now() - start >= (deps.softMs ?? Infinity) * (allowance.share ?? 1);
  const gaps = new Set<string>();
  // Set while optional work runs. What it leaves out is not a gap in the report.
  let cutoff: AbortSignal | undefined;
  const note = (gap: string) => { if (!cutoff) gaps.add(gap); };
  function reserve() {
    if (cutoff?.aborted) return false;
    // Stop starting work early enough for a partial report to finish.
    if (outOfTime()) {
      note("Scan time budget exhausted");
      return false;
    }
    if (budget.remaining <= 0 || allowance.remaining <= 0) {
      note("Attempt budget exhausted");
      return false;
    }
    budget.remaining--;
    allowance.remaining--;
    return true;
  }
  const cache = new Map<string, ReturnType<typeof discovery.parse>>();
  // Scan-scoped authorization suppression. Never shared across scans or users.
  const authSuppressed = new Map<string, "auth_failed" | "connect_required">();
  const authVerified = new Set<string>();
  const auth403Count = new Map<string, number>();
  const probing = new Map<string, Promise<void>>();
  const authNoticeSent = new Set<string>();
  let skippedAuth = 0;
  let skippedBudget = 0;
  let cachedReads = 0;
  const SHARED_AUTH_POLICIES = new Set(["managed", "oauth", "connected"]);
  const sharedAuthScope = (p: Plan, d?: z.infer<typeof discovery>) =>
    d?.authPolicy && SHARED_AUTH_POLICIES.has(d.authPolicy) ? p.provider + ":" + d.authPolicy : null;
  const suppressionReason = (p: Plan, d?: z.infer<typeof discovery>) => {
    if (p.route && authSuppressed.has(p.route)) return authSuppressed.get(p.route);
    const shared = sharedAuthScope(p, d);
    return shared ? authSuppressed.get(shared) : undefined;
  };
  const noticeLabel = (p: Plan) =>
    p.goal === "list version tags of a repository" ? "GitHub version tags were"
      : p.goal === "list software releases of a repository" ? "GitHub releases were"
      : p.goal === "list public issues of a repository" ? "GitHub issues were"
      : p.goal === "get public repository metadata" ? "GitHub repository metadata was"
      : p.provider === "github" ? "GitHub evidence was"
      : p.provider + " was";
  const emitAuthNotice = (p: Plan, shared: string | null) => {
    const key = shared ?? p.route ?? p.goal;
    if (authNoticeSent.has(key)) return;
    authNoticeSent.add(key);
    const subject = shared === "github:managed" ? "GitHub routes requiring managed authorization were" : noticeLabel(p);
    send({ type: "error", payload: {
      message: `${subject} unavailable because authorization failed. Further equivalent lookups were skipped for this scan. Other evidence sources continued normally.`,
      recoverable: true,
    } });
  };
  const skipAuth = (p: Plan, cause: "auth_failed" | "connect_required") => {
    skippedAuth++;
    return failure("denied", cause === "connect_required" ? "account connection required" : "skipped after authorization failed");
  };
  const waitForProbe = (key: string) => {
    const pending = probing.get(key);
    if (!pending) return Promise.resolve();
    let onAbort: (() => void) | undefined;
    return new Promise<void>((resolve, reject) => {
      if (lifetime.aborted) return reject(lifetime.reason);
      onAbort = () => reject(lifetime.reason);
      lifetime.addEventListener("abort", onAbort, { once: true });
      void pending.then(() => resolve(), () => resolve());
    }).finally(() => { if (onAbort) lifetime.removeEventListener("abort", onAbort); });
  };
  function permitTool() {
    if (!reserve()) { skippedBudget++; return false; }
    if (reserveTool()) return true;
    skippedBudget++;
    note("Tool budget exhausted");
    return false;
  }
  function permitExecution(p: Plan) {
    if (!permitTool()) return false;
    if (p.provider !== "exa" || ++searches <= WEB_SEARCHES) return true;
    skippedBudget++;
    note("Daily web search budget exhausted");
    return false;
  }
  const closeSessions = async () => {
    const open = session ? [...retired, session] : [...retired];
    session = undefined;
    retired.clear();
    await Promise.all(open.map(s => s.close().catch(() => {})));
  };
  lifetime.addEventListener("abort", () => { void closeSessions(); }, { once: true });

  function record(event: TraceEvent) {
    lifetime.throwIfAborted();
    if (events.length >= 600) throw Error();
    const safe = TraceEvent.parse(event);
    events.push(safe);
    send(safe);
  }

  // Only transport-owned labels and counters enter traces. Ignore free-form port text.
  function phase(stage: number, status: "running" | "completed" | "warning", detail: string) {
    const labels = ["Manifest", "Discovery", "Advisories", "Release metadata", "Investigation", "Report"];
    record({ type: "phase_update", payload: { stage, label: labels[stage], status, detail, timestamp: now() } });
  }

  async function call(name: "search" | "execute", code: string) {
    const deadline = AbortSignal.any([lifetime, AbortSignal.timeout(10000), ...(cutoff ? [cutoff] : [])]);
    const active = session ??= (deps.open ?? createSession)();
    try {
      return await active.call(name, code, deadline);
    } catch (error) {
      if (session === active) {
        session = undefined;
        retired.add(active);
      }
      throw timedOut(error) || (deadline.aborted && !lifetime.aborted) ? new TimedOut() : Error();
    }
  }

  // Parallel reads for one goal share a single search.
  const searching = new Map<string, Promise<unknown>>();
  const found = (p: Plan) => cache.has(p.goal) || searching.has(p.goal);
  async function discover(p: Plan) {
    if (!cache.has(p.goal)) {
      const running = searching.get(p.goal) ?? search(p).finally(() => searching.delete(p.goal));
      searching.set(p.goal, running);
      await running;
    }
    return approved(p, cache.get(p.goal)!);
  }

  async function search(p: Plan) {
    const started = performance.now();
    let count = 0;
    let selected = false;
    let note = "Discovery unavailable";
    try {
      const d = discovery.parse(await call("search", searchTemplate(p)));
      count = d.count;
      selected = approved(p, d);
      note = selected ? "Approved read route available for " + p.goal :
        d.auth === "connect_required" ? "Account connection required for " + p.provider :
        !d.count ? "No matching provider" : "Route, access or input schema outside the allowlist";
      cache.set(p.goal, d);
    } finally {
      record({ type: "mcp_search", payload: {
        id: crypto.randomUUID(), goal: p.goal, routesFound: count,
        discoveredServices: count ? [p.provider] : [], selectedService: selected ? p.provider : null,
        durationMs: duration(started), quirksSurfaced: [note], status: count ? "success" : "failed",
      } });
    }
  }

  async function execute(p: Plan, retry: boolean, reducePage = false) {
    const started = performance.now();
    let ok = false;
    let statusCode: number | undefined;
    try {
      const result = execution.parse(await call("execute", executeTemplate(p, reducePage)));
      if (result.status >= 100 && result.status <= 599) statusCode = result.status;
      ok = result.status === 200 && !result.truncated && validBody(p, result.body);
      return { ok, status: result.status, truncated: result.truncated, data: result.body };
    } finally {
      record({ type: "mcp_execute", payload: {
        id: crypto.randomUUID(), purpose: p.goal, statusCode, servicesCalled: [p.provider], via: "produck",
        rawPayloadBytes: null, compactPayloadBytes: null, estimatedTokensSaved: null,
        durationMs: duration(started), status: ok ? (retry ? "error_retried" : "success") : "failed",
      } });
    }
  }

  /** Null stands for any answer that is missing, cut short or malformed, so it never reads as "no advisories". */
  async function executeGroup(plans: Plan[]) {
    const started = performance.now();
    let ok = false;
    let statusCode: number | undefined;
    let raw: number | null = null;
    let compact: number | null = null;
    try {
      const items = groupExecution.length(plans.length).parse(await call("execute", groupTemplate(plans)));
      const pages = items.map((item, i) =>
        item.status === 200 && !item.truncated && validBody(plans[i], item.body) ? item.body : null);
      ok = !pages.includes(null);
      const status = items.find(item => item.status !== 200)?.status ?? 200;
      if (status >= 100 && status <= 599) statusCode = status;
      raw = items.reduce((sum, item) => sum + item.rawBytes, 0);
      compact = JSON.stringify(items).length;
      return pages;
    } finally {
      record({ type: "mcp_execute", payload: {
        id: crypto.randomUUID(), purpose: "known vulnerabilities for " + plans.length + " package versions", statusCode,
        servicesCalled: [plans[0].provider], via: "produck", rawPayloadBytes: raw, compactPayloadBytes: compact,
        estimatedTokensSaved: null, durationMs: duration(started), status: ok ? "success" : "failed",
      } });
    }
  }

  const hasProvider = () => !!deps.open || !!process.env.PRODUCK_API_KEY?.trim();
  const ctx: ScanContext = {
    signal: lifetime,
    emit(event) {
      if (event.type === "phase_update") phase(event.payload.stage, event.payload.status, "Stage update");
      else if (event.type === "error" && event.payload.recoverable)
        send({ type: "error", payload: { message: "A check was unavailable.", recoverable: true } });
      else throw Error();
    },
    async readMetadata(input) {
      lifetime.throwIfAborted();
      if (offline) return failure("denied");
      try { metadataURL(input); } catch { return failure("invalid"); }
      if (!reserve()) { skippedBudget++; return failure("budget"); }
      const started = performance.now();
      const deadline = AbortSignal.any([lifetime, AbortSignal.timeout(8000)]);
      let ok = false;
      try {
        const data = await readDirect(input, deadline, deps.get ?? fetch);
        ok = true;
        return { ok: true, data };
      } catch (error) {
        if (error instanceof Missing) return { ...failure("unavailable"), message: NOT_FOUND };
        if (error instanceof Refused) return failure("unavailable", statusFailure(error.status).detail);
        if (error instanceof Oversized) {
          const message = (input.source === "raw.githubusercontent.com" ? "Manifest" : "Metadata") +
            " exceeds " + LIMITS[input.source] + " MiB";
          gaps.add(message);
          return { ...failure("unavailable"), message };
        }
        return failure(deadline.aborted ? "timeout" : "unavailable");
      } finally {
        record({ type: "direct_call", payload: {
          id: crypto.randomUUID(), service: input.source, purpose: "Read public metadata",
          durationMs: duration(started), via: "direct", status: ok ? "success" : "failed",
        } });
      }
    },
    async listRepositoryTree(owner, repo) {
      lifetime.throwIfAborted();
      if (offline) return failure("denied");
      if (!reserve()) { skippedBudget++; return failure("budget"); }
      const started = performance.now();
      const deadline = AbortSignal.any([lifetime, AbortSignal.timeout(8000)]);
      let ok = false;
      try {
        // Use process-level tree cache & concurrent dedup only against the real GitHub API, never mock test fetch.
        const tree = await readRepositoryTree(owner, repo, deadline, deps.get ?? fetch, { useCache: !deps.get });
        ok = true;
        return { ok: true, data: tree };
      } catch (error) {
        if (error instanceof Missing) return { ...failure("unavailable"), message: NOT_FOUND };
        if (error instanceof GitHubRateLimited) {
          return {
            ...failure("unavailable", statusFailure(429).detail),
            ...(error.resetAt && { resetAt: error.resetAt }),
          };
        }
        if (error instanceof Refused) return failure("unavailable", statusFailure(error.status).detail);
        if (error instanceof Oversized) return failure("unavailable", "repository tree too large");
        return failure(deadline.aborted ? "timeout" : "unavailable");
      } finally {
        record({ type: "direct_call", payload: {
          id: crypto.randomUUID(), service: "raw.githubusercontent.com", purpose: "List repository tree",
          durationMs: duration(started), via: "direct", status: ok ? "success" : "failed",
        } });
      }
    },
    async lookUpGroup(dependencies) {
      lifetime.throwIfAborted();
      if (offline) return failure("denied");
      let plans: Plan[];
      try { plans = dependencies.map(dependency => plan({ goal: "advisories", dependency })); } catch { return failure("invalid"); }
      if (!plans.length) return failure("invalid");
      if (!hasProvider()) return failure("unavailable");
      try {
        if (!found(plans[0]) && !permitTool()) return failure("budget");
        if (!await discover(plans[0])) {
          const d = cache.get(plans[0].goal);
          if (d?.auth === "connect_required") skippedAuth++;
          return routeFailure(d);
        }
        lifetime.throwIfAborted();
        if (!permitTool()) return failure("budget");
        return { ok: true, data: await executeGroup(plans) };
      } catch (error) {
        lifetime.throwIfAborted();
        return failure(error instanceof TimedOut ? "timeout" : "unavailable");
      }
    },
    async callDiscovered(input) {
      lifetime.throwIfAborted();
      if (offline) return failure("denied");
      let p: Plan;
      try { p = plan(input); } catch { return failure("invalid"); }
      if (!hasProvider()) {
        gaps.add("Produck credentials unavailable");
        return failure("unavailable");
      }
      let releaseProbe: (() => void) | undefined;
      let probeKey: string | undefined;
      try {
        if (!found(p) && !permitTool()) return failure("budget");
        if (!await discover(p)) {
          const d = cache.get(p.goal);
          if (d?.auth === "connect_required") {
            if (p.route) authSuppressed.set(p.route, "connect_required");
            skippedAuth++;
          }
          return routeFailure(d);
        }
        lifetime.throwIfAborted();
        const d = cache.get(p.goal);
        const shared = sharedAuthScope(p, d);
        const flightKey = shared ?? p.route!;
        const initialReason = suppressionReason(p, d);
        if (initialReason) return skipAuth(p, initialReason);
        // Serialize calls for an unverified auth scope so concurrent workers do not trigger a wave of 401s.
        while (!authVerified.has(flightKey) && probing.has(flightKey)) {
          await waitForProbe(flightKey);
          lifetime.throwIfAborted();
          const afterWait = suppressionReason(p, d);
          if (afterWait) return skipAuth(p, afterWait);
        }
        if (!authVerified.has(flightKey)) {
          probeKey = flightKey;
          probing.set(flightKey, new Promise<void>(resolve => { releaseProbe = resolve; }));
        }
        if (!permitExecution(p)) return failure("budget");
        let result = await execute(p, false);
        const reducePage = result.status === 422 && p.args.query?.per_page === 10;
        const transient = [502, 503, 504].includes(result.status);
        if (reducePage || transient) {
          const httpStatus = result.status;
          if (!permitExecution(p)) return failure("budget");
          result = await execute(p, true, reducePage);
          if (result.ok) record({ type: "quirk_healed", payload: {
            id: crypto.randomUUID(), provider: p.provider, httpStatus,
            originalError: reducePage ? "Page request rejected" : "Temporary upstream failure",
            appliedFix: reducePage ? "Reduced page size to one" : "Repeated the read once",
            retrySucceeded: true, timestamp: now(),
          } });
        }
        if (result.ok) {
          authVerified.add(flightKey);
          if (p.route) auth403Count.delete(p.route);
          return { ok: true, data: result.data };
        }
        if (result.status === 401) {
          if (p.route) authSuppressed.set(p.route, "auth_failed");
          if (shared) authSuppressed.set(shared, "auth_failed");
          emitAuthNotice(p, shared);
        } else if (result.status === 403 && p.route) {
          // A single 403 can be repository-specific; suppress only after repeated consecutive denials on the same route.
          const count403 = (auth403Count.get(p.route) ?? 0) + 1;
          auth403Count.set(p.route, count403);
          if (count403 >= 2) {
            authSuppressed.set(p.route, "auth_failed");
            emitAuthNotice(p, null);
          }
        }
        return result.truncated ? failure("unavailable", "incomplete answer") : statusFailure(result.status);
      } catch (error) {
        lifetime.throwIfAborted();
        return error instanceof TimedOut ? failure("timeout") : error instanceof z.ZodError ? failure("unavailable", "unreadable answer") : failure("unavailable");
      } finally {
        if (probeKey && releaseProbe) {
          probing.delete(probeKey);
          releaseProbe();
        }
      }
    },
  };

  function trace(scanId: string) {
    const searches = events.filter(e => e.type === "mcp_search");
    const executions = events.filter(e => e.type === "mcp_execute");
    const direct = events.filter(e => e.type === "direct_call");
    const unique = (values: string[]) => [...new Set(values)];
    const activity = {
      selected: unique(searches.flatMap(e => e.payload.selectedService ? [e.payload.selectedService] : [])),
      attempted: unique(executions.flatMap(e => e.payload.servicesCalled)),
      successful: unique(executions.flatMap(e => e.payload.status === "failed" ? [] : e.payload.servicesCalled)),
      failed: [...searches, ...executions, ...direct].filter(e => e.payload.status === "failed").length,
      recovered: executions.filter(e => e.payload.status === "error_retried").length,
      direct: direct.length, mediated: searches.length + executions.length,
      ...(skippedAuth > 0 && { skippedAuth }),
      ...(skippedBudget > 0 && { skippedBudget }),
      ...(cachedReads > 0 && { cached: cachedReads }),
    };
    return ProduckTraceExport.parse({
      schemaVersion: "1.2", project: "PhantomSBOM", mcpServerUrl: endpoint, scanId, timestamp: now(),
      summaryMetrics: {
        activity, toolsExposed: ["search", "execute"],
        servicesDiscovered: [...new Set(searches.flatMap(e => e.payload.discoveredServices))],
        searchCalls: searches.length, executeCalls: events.filter(e => e.type === "mcp_execute").length,
        quirksHealed: events.filter(e => e.type === "quirk_healed").length,
        tokensSavedEstimate: null, totalDurationMs: duration(start),
      }, events,
    });
  }
  return { ctx, phase, trace, gaps, budget, hasProvider,
    budgetExhausted: () => budget.remaining <= 0 || allowance.remaining <= 0 || outOfTime(),
    reserveExplanation: reserve,
    recordCacheHit() { cachedReads++; },
    recordExplanation(started: number, ok: boolean) {
      record({ type: "direct_call", payload: { id: crypto.randomUUID(), service: "other",
        purpose: "Model explanation", durationMs: duration(started), via: "direct", status: ok ? "success" : "failed" } });
    },
    // The caller may keep the allowance object to share it between retries.
    async bounded<T>(limit: Allowance, run: () => Promise<T>) {
      if (allowance.remaining !== Infinity) throw Error();
      allowance = limit;
      try { return await run(); } finally { allowance = { remaining: Infinity }; }
    },
    /** Optional calls that share one time limit. Those still open when it ends are stopped. */
    async optional<T>(remaining: number, ms: number, run: () => Promise<T>) {
      if (allowance.remaining !== Infinity) throw Error();
      allowance = { remaining };
      cutoff = AbortSignal.timeout(ms);
      try { return await run(); } finally {
        allowance = { remaining: Infinity };
        cutoff = undefined;
      }
    },
    async close() {
    const closing = closeSessions();
    stop.abort();
    await closing;
  } };
}
