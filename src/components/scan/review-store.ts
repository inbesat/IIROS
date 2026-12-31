import type { z } from "zod";
import { AlertApproval, AlertPreview, ApiError, InvestigationResponse } from "../../lib/schemas/scan.ts";

type InvestigationState = {
  status: "idle" | "running" | "done" | "failed" | "limited";
  message: string;
  result: InvestigationResponse | null;
};
export type AlertState = {
  status: "idle" | "loading" | "ready" | "sending" | "expired" | "refused" | "failed" | "unavailable" | "unknown" |
    "disabled" | "accepted";
  message: string;
  preview: AlertPreview | null;
  via: string;
};
type PackageReview = { investigation: InvestigationState; alert: AlertState };
export type ReviewState = { expired: boolean; get(key: string): PackageReview };

const untouched: PackageReview = {
  investigation: { status: "idle", message: "", result: null },
  alert: { status: "idle", message: "", preview: null, via: "" },
};
const unreachable = "The server could not be reached.";
const unreadable = "The server sent a reply that could not be read.";

/** Investigations and alert previews for one finished live scan. The report itself is never changed here. */
export function createReviews(scanId: string, fetcher: typeof fetch, now: () => number = Date.now) {
  const packages = new Map<string, PackageReview>();
  const deadlines = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>();
  const listeners = new Set<() => void>();
  const closing = new AbortController();
  const get = (key: string) => packages.get(key) ?? untouched;
  let state: ReviewState = { expired: false, get };

  function publish(expired = state.expired) {
    if (closing.signal.aborted) return;
    state = { expired, get };
    for (const listener of listeners) listener();
  }
  function setInvestigation(key: string, status: InvestigationState["status"], message = "", result: InvestigationResponse | null = null) {
    packages.set(key, { ...get(key), investigation: { status, message, result } });
    publish();
  }
  function setAlert(key: string, patch: Partial<AlertState> & Pick<AlertState, "status">) {
    packages.set(key, { ...get(key), alert: { ...get(key).alert, message: "", ...patch } });
    publish();
  }

  // Status 0 means that no usable reply arrived.
  async function post<T extends z.ZodType>(path: string, body: object, schema: T, signal?: AbortSignal):
    Promise<{ data: z.infer<T>; date: number } | { data: null; status: number; message: string }> {
    let response: Response;
    try {
      response = await fetcher(path, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body), signal });
    } catch { return { data: null, status: 0, message: unreachable }; }
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) return { data: null, status: response.status, message: ApiError.safeParse(json).data?.message ?? unreadable };
    const parsed = schema.safeParse(json);
    if (!parsed.success) return { data: null, status: 0, message: unreadable };
    return { data: parsed.data, date: Date.parse(response.headers.get("date") ?? "") };
  }

  async function investigate(packageKey: string) {
    if (state.expired || !["idle", "failed"].includes(get(packageKey).investigation.status)) return;
    setInvestigation(packageKey, "running");
    const reply = await post("/api/investigate", { scanId, packageKey }, InvestigationResponse, closing.signal);
    if (reply.data) return setInvestigation(packageKey, "done", "", reply.data);
    setInvestigation(packageKey, reply.status === 429 ? "limited" : "failed", reply.message);
    if (reply.status === 410) publish(true);
  }

  function clearDeadline(key: string) {
    clearTimeout(deadlines.get(key)?.timer);
    deadlines.delete(key);
  }
  function expire(key: string) {
    clearDeadline(key);
    if (get(key).alert.status === "ready") setAlert(key, { status: "expired" });
  }

  async function preview(packageKey: string) {
    if (state.expired || ["loading", "ready", "sending", "disabled", "accepted"].includes(get(packageKey).alert.status)) return;
    setAlert(packageKey, { status: "loading", preview: null });
    const reply = await post("/api/alert/discord", { action: "preview", scanId, packageKey }, AlertPreview, closing.signal);
    if (closing.signal.aborted) return;
    if (!reply.data) {
      setAlert(packageKey, { status: reply.status === 503 ? "unavailable" : "failed", message: reply.message });
      if (reply.status === 410) publish(true);
      return;
    }
    // Measure what is left on the server's clock, because the local one can be wrong.
    const left = Date.parse(reply.data.expiresAt) - (reply.date || now());
    deadlines.set(packageKey, { at: now() + left, timer: setTimeout(() => expire(packageKey), left) });
    setAlert(packageKey, { status: "ready", preview: reply.data });
  }

  async function approve(packageKey: string) {
    const { status, preview } = get(packageKey).alert;
    if (status !== "ready" || !preview || preview.previewOnly) return;
    if (now() >= deadlines.get(packageKey)!.at) return expire(packageKey);
    clearDeadline(packageKey);
    // Locks before the request leaves, so repeated clicks cannot send twice.
    setAlert(packageKey, { status: "sending" });
    // No abort signal: cancelling could hide a message that was already sent.
    const reply = await post("/api/alert/discord", { action: "approve", previewId: preview.previewId }, AlertApproval);
    if (reply.data) {
      const { status, via } = reply.data;
      return setAlert(packageKey, status === "disabled" || status === "accepted" ? { status, via } : { status: "unknown" });
    }
    if (reply.status === 410) return setAlert(packageKey, { status: "expired" });
    // The server answers 400 and 409 before it sends. Anything else could follow a delivery.
    const refused = reply.status === 400 || reply.status === 409;
    setAlert(packageKey, { status: refused ? "refused" : "unknown", message: refused ? reply.message : "" });
  }

  return {
    investigate, preview, approve, getState: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    dispose() {
      closing.abort();
      for (const key of [...deadlines.keys()]) clearDeadline(key);
    },
  };
}
export type Reviews = ReturnType<typeof createReviews>;
