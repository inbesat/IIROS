import { createScanHandler } from "../../../lib/agent/orchestrator.ts";

export const runtime = "nodejs";
// Phase 4 supplies the merged detection pipeline. Never load sample ports here.
export const POST = createScanHandler();
