import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReactElement } from "react";
import { loadSample } from "../../samples/index.ts";
import "./tsx.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Receipt } = await import("../../src/components/findings/receipt.tsx");
const { SandboxStatus } = await import("../../src/components/scan/sandbox-status.tsx");

const samples = ["mixed", "complete", "incomplete", "empty", "replay", "replay-suspicious"] as const;
const text = (element: ReactElement) => renderToStaticMarkup(element).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const receipt = (id: typeof samples[number], simple: boolean) => text(createElement(Receipt, { report: loadSample(id).report, simple }));

test("no receipt calls a project safe or unsafe", () => {
  for (const id of samples) for (const simple of [true, false])
    assert.doesNotMatch(receipt(id, simple), /\b(?:un)?(?:safe|verified)\b|malicious|compromised/i, id);
});

test("the stamp follows the report", () => {
  for (const simple of [true, false]) {
    assert.match(receipt("mixed", simple), /NEEDS REVIEW/);
    assert.match(receipt("complete", simple), /NO SIGNALS FOUND/);
    assert.match(receipt("incomplete", simple), /NOT FULLY CHECKED/);
    assert.match(receipt("empty", simple), /NOTHING TO CHECK/);
  }
});

test("a finished advisory search with release gaps is not stamped as a finished check", () => {
  const { report } = loadSample("complete");
  const [first, ...rest] = report.packages;
  const gap = { ...first, verdict: "GREY_INCOMPLETE" as const, checkCoverage: "limited" as const, couldNotCheck: ["Deep review limit reached"] };
  const page = text(createElement(Receipt, { report: { ...report, packages: [gap, ...rest] } }));
  assert.match(page, /NOT FULLY CHECKED/);
  assert.match(page, /Release history not compared/);
});

test("the simple receipt uses no internal words", () => {
  for (const id of samples)
    assert.doesNotMatch(receipt(id, true).replaceAll("sample-threshold", ""), /\b(?:triage|score|threshold|advisor(?:y|ies)|provenance|MCP)\b|[A-Z]+_[A-Z]+/, id);
});

test("a stopped scan does not claim the repository was read", () => {
  const page = text(createElement(SandboxStatus, { repo: "a/b", stage: "done" }));
  assert.doesNotMatch(page, /Read from GitHub/);
  assert.match(page, /not uploaded/);
});
