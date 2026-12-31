import "server-only";
import { randomUUID } from "node:crypto";
import { createContext, type Dependencies } from "../../lib/mcp/context.ts";
import { containsSecret, readText } from "../../lib/mcp/io.ts";
import { INVESTIGATION_CALLS, investigate } from "../../lib/agent/prompts.ts";
import { verdictLabel } from "../../components/findings/view.ts";
import { packageKey } from "../../lib/schemas/ports.ts";
import {
  AlertRequest, InvestigationRequest, InvestigationResponse, type DependencyRiskReport,
  type Investigation, type PackageFinding,
} from "../../lib/schemas/scan.ts";

type Saved = {
  session: string; expires: number; packages: Map<string, PackageFinding>;
  reviews: Map<string, { allowance: { remaining: number }; result?: Promise<InvestigationResponse> }>;
  accepted: Set<string>; limit: number; budget: { remaining: number };
};
type Preview = Readonly<{
  session: string; scanId: string; key: string; destination: string; message: string; expires: number;
}>;
type Settings = Dependencies & {
  enabled: boolean;
  time?: () => number;
  destination: () => string | undefined;
  // Only injected by tests. Production has no delivery adapter.
  fakeSender?: (message: string, destination: string) => Promise<void>;
};
const cookieName = "phantomsbom_session";
function sessionOf(request: Request) {
  return request.headers.get("cookie")?.split(";").map(s => s.trim())
    .find(s => s.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
}
function json(data: unknown, status = 200) {
  if (containsSecret(JSON.stringify(data))) return error(503, "Response withheld.");
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
function error(status: number, message: string): Response {
  return Response.json({ message }, { status, headers: { "Cache-Control": "no-store" } });
}
const expired = () => error(410, "Scan or preview expired or unavailable in this session.");
const disabled = () => error(503, "Stateful review unavailable on this host.");

export function createReviewStore(settings: Settings) {
  const scans = new Map<string, Saved>();
  const previews = new Map<string, Preview>();
  const time = settings.time ?? Date.now;
  function sweep() {
    for (const [id, scan] of scans) if (scan.expires <= time()) scans.delete(id);
    for (const [id, preview] of previews)
      if (preview.expires <= time() || !scans.has(preview.scanId)) previews.delete(id);
  }
  function begin(request: Request, headers: Headers) {
    sweep();
    if (!settings.enabled) {
      headers.set("X-PhantomSBOM-Review", "disabled");
      return;
    }
    const prior = sessionOf(request);
    const session = prior && [...scans.values()].some(s => s.session === prior) ? prior : randomUUID();
    // Behind a TLS proxy only the Origin header still says https.
    const secure = [request.url, request.headers.get("origin")].some(u => u?.startsWith("https:")) ? "; Secure" : "";
    headers.set("Set-Cookie", cookieName + "=" + session + "; HttpOnly; SameSite=Strict; Path=/api; Max-Age=900" + secure);
    headers.set("X-PhantomSBOM-Review", "session");
    return session;
  }

  function save(session: string, report: DependencyRiskReport, limit: number, budget = { remaining: 80 }) {
    if (!settings.enabled || report.isReplay) return;
    sweep();
    const packages = new Map<string, PackageFinding>();
    const reviews: Saved["reviews"] = new Map();
    for (const p of report.packages) {
      const dependency = { ...p, version: p.currentVersion, isDirect: false, sourceFile: "" };
      const key = packageKey(dependency);
      packages.set(key, structuredClone(p));
      if (p.investigation) reviews.set(key, { allowance: { remaining: 0 },
        result: Promise.resolve({ investigation: p.investigation, events: [] }) });
    }
    if (scans.size >= 32) scans.delete(scans.keys().next().value!);
    scans.set(report.scanId, { session, packages, reviews, budget, accepted: new Set(), limit: Math.min(5, limit), expires: time() + 900000 });
  }

  async function body(request: Request) {
    const origin = request.headers.get("origin");
    // Next can report its own hostname in request.url, so compare with the Host header.
    const host = request.headers.get("host") ?? new URL(request.url).host;
    if ((origin && new URL(origin).host !== host) ||
        request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw Error();
    return JSON.parse(await readText(request, 4096, AbortSignal.any([request.signal, AbortSignal.timeout(5000)])));
  }

  async function review(request: Request) {
    if (!settings.enabled) return disabled();
    let selection: InvestigationRequest;
    try { selection = InvestigationRequest.parse(await body(request)); }
    catch { return error(400, "Invalid investigation request."); }
    sweep();
    const { scanId, packageKey: key } = selection;
    const scan = scans.get(scanId);
    const p = scan?.packages.get(key);
    if (!scan || scan.session !== sessionOf(request) || !p) return expired();
    const run = async (allowance: { remaining: number }) => {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(45000)]);
      const scope = createContext(signal, () => {}, false, { softMs: 33750, ...settings, budget: scan.budget });
      try {
        const investigation: Investigation = await investigate(p, scope, allowance, true);
        signal.throwIfAborted();
        return InvestigationResponse.parse({ investigation, events: scope.trace(scanId).events });
      } finally { await scope.close(); }
    };
    let review = scan.reviews.get(key);
    if (!review && scan.reviews.size >= scan.limit) return error(429, "Investigation limit reached.");
    if (!review?.result && (scan.budget.remaining <= 0 || review?.allowance.remaining === 0))
      return error(429, "Scan budget exhausted.");
    // Reserve before awaiting. Concurrent duplicates share one run, and a repeat
    // after a failure keeps the same slot and whatever is left of its eight attempts.
    review ??= { allowance: { remaining: INVESTIGATION_CALLS } };
    scan.reviews.set(key, review);
    const current = review.result ??= run(review.allowance);
    try {
      const result = await current;
      if (scan.expires <= time() || scans.get(scanId) !== scan) return expired();
      return json(result);
    } catch {
      if (review.result === current) review.result = undefined;
      return error(503, "Investigation unavailable.");
    }
  }

  async function discord(request: Request) {
    if (!settings.enabled) return disabled();
    let action: AlertRequest;
    try { action = AlertRequest.parse(await body(request)); }
    catch { return error(400, "Invalid alert request."); }
    sweep();
    const session = sessionOf(request);
    if (!session) return expired();
    const destination = settings.destination();
    if (action.action === "preview") {
      const scan = scans.get(action.scanId);
      const p = scan?.packages.get(action.packageKey);
      if (!scan || scan.session !== session || !p) return expired();
      if (!destination) return error(503, "No alert destination configured.");
      if (previews.size >= 128) return error(429, "Preview limit reached.");
      const previewId = randomUUID();
      const expires = Math.min(scan.expires, time() + 120000);
      const name = (p.name + " " + (p.currentVersion ?? "unresolved")).replace(/[^\w./+ -]/g, "_").slice(0, 256);
      const message = "PhantomSBOM review · " + p.ecosystem + " " + name + " · " + verdictLabel(p);
      previews.set(previewId, Object.freeze({ session, scanId: action.scanId, key: action.packageKey,
        destination, message, expires }));
      return json({ previewOnly: !settings.fakeSender, previewId, message, expiresAt: new Date(expires).toISOString() });
    }
    const preview = previews.get(action.previewId);
    if (!preview || preview.session !== session || !scans.get(preview.scanId)?.packages.has(preview.key))
      return expired();
    previews.delete(action.previewId);
    if (preview.destination !== destination) return error(409, "Destination changed. Create a new preview.");
    if (!settings.fakeSender) return json({ status: "disabled", via: "discord" });
    // Claim the package before awaiting, so a second preview cannot repeat the alert.
    const { accepted } = scans.get(preview.scanId)!;
    if (accepted.has(preview.key)) return error(409, "An alert for this package was already accepted.");
    accepted.add(preview.key);
    try {
      await settings.fakeSender(preview.message, destination);
      return json({ status: "accepted", via: "fake" });
    } catch {
      // Unknown outcome. Only a new preview and approval by a person may try again.
      accepted.delete(preview.key);
      return error(502, "Delivery unconfirmed. No retry.");
    }
  }
  return { begin, save, review, discord };
}

export function alertDestination(env: Record<string, string | undefined>) {
  return env.ALERTS_ENABLED === "true" ? env.DISCORD_WEBHOOK_URL?.trim() || undefined : undefined;
}

// Share state across route bundles only in a declared single-process runtime.
const host = globalThis as typeof globalThis & { phantomReviews?: ReturnType<typeof createReviewStore> };
export const reviews = host.phantomReviews ??= createReviewStore({
  enabled: process.env.NODE_ENV !== "production" || process.env.PHANTOM_SINGLE_PROCESS === "1",
  destination: () => process.env.ALERTS_ENABLED === "true" ? "preview-only" : undefined,
});
