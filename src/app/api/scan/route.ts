import { createScanHandler } from "../../../lib/agent/orchestrator.ts";
import { detection } from "../../../lib/agent/detection.ts";
import { reviews } from "../review.ts";

export const runtime = "nodejs";
export const POST = createScanHandler({ detection, reviews });
