import { createScanHandler } from "../../lib/agent/orchestrator.ts";
import { detection } from "../../lib/agent/detection.ts";
import { reviews } from "./review.ts";

// The page and the MCP endpoint share one handler, so they also share its rate and concurrency limits.
const host = globalThis as typeof globalThis & { phantomScanner?: ReturnType<typeof createScanHandler> };
export const scanner = host.phantomScanner ??= createScanHandler({ detection, reviews });
