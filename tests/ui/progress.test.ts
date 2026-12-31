import assert from "node:assert/strict";
import { test } from "node:test";
import { progressOf, scanPhases } from "../../src/components/scan/progress.ts";
import type { SSEStreamEvent } from "../../src/lib/schemas/scan.ts";

const at = (stage: number, status: "running" | "completed") => progressOf({ report: null, status: "running",
  events: [{ type: "phase_update", payload: { stage, label: "x", status, detail: "x", timestamp: "2026-01-01T00:00:00Z" } } as SSEStreamEvent] });
const label = (value: number) => scanPhases.filter(p => value >= p.at).at(-1)?.label;

test("the loader names the stage that is running, not the one before it", () => {
  const names = ["Reading the manifest", "Finding sources", "Checking versions", "Comparing releases", "Investigating", "Writing the report"];
  names.forEach((name, stage) => {
    assert.equal(label(at(stage, "running")), name);
    assert.equal(label(at(stage, "completed")), name);
  });
});

test("progress stays below 100 until the report arrives", () => assert.equal(at(5, "completed"), 98));
