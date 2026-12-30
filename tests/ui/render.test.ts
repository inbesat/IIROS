import "./tsx.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { ReactElement } from "react";
import { loadSample } from "../../samples/index.ts";
import { findings as f, report } from "./fixtures.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { ModeBanner } = await import("../../src/components/findings/mode-banner.tsx");
const { ReportView } = await import("../../src/components/findings/report-view.tsx");
const { Evidence } = await import("../../src/components/findings/evidence.tsx");

const html = (element: ReactElement) => renderToStaticMarkup(element);
const text = (element: ReactElement) => html(element).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

for (const name of ["complete", "incomplete", "replay"] as const) {
  test(name + " sample renders with its mode labels", () => {
    const sample = loadSample(name);
    const banner = text(createElement(ModeBanner, { sample: true, report: sample.report }));
    assert.match(banner, /SAMPLE/);
    assert.equal(/REPLAY/.test(banner), name === "replay");
    if (name === "replay") assert.match(banner, /cutoff 2026-\d\d-\d\d \d\d:\d\d UTC/);
    const page = text(createElement(ReportView, { sample: true, report: sample.report }));
    assert.match(page, /phantom-demo/);
    for (const gap of sample.report.incompleteReasons) assert.ok(page.includes(gap), gap);
  });
}

test("counts match the summary and keep omitted deep checks separate", () => {
  const page = text(createElement(ReportView, { sample: true, report: report(Object.values(f), 42, 34) }));
  assert.match(page, /Known advisory 2 /);
  assert.match(page, /Suspicious release 2 /);
  assert.match(page, /Incomplete 3 /);
  assert.match(page, /Below threshold 3 /);
  assert.match(page, /Not deep-checked 34 /);
  assert.match(page, /Showing 10 of 42 dependencies/);
});

test("the changed field sits with its before value, after value and evidence link", () => {
  const page = html(createElement(Evidence, { finding: f.suspicious, titleId: "t" }));
  const block = page.match(/<li[^>]*data-signal="LOST_TRUSTED_PUBLISHING".*?<\/li>/s)?.[0] ?? "";
  for (const part of ["Publishing method", "Trusted publisher", "Personal token", 'href="https://example.com/sample"'])
    assert.ok(block.includes(part), part);
  const other = page.match(/<li[^>]*data-signal="PUBLISHER_CHANGED".*?<\/li>/s)?.[0] ?? "";
  assert.match(other, /Not recorded/);
  assert.match(other, /No source link/);
});

test("untrusted markup is text and external links are isolated", () => {
  for (const finding of [f.suspicious, f.advisoryLimited]) {
    const page = html(createElement(Evidence, { finding, titleId: "t" }));
    assert.ok(!/<img|<script/i.test(page));
    assert.match(page, /&lt;img src=x onerror=alert\(1\)&gt;/);
    for (const a of page.match(/<a [^>]*>/g) ?? []) assert.match(a, /rel="noopener noreferrer"/);
  }
});

test("a link that bypassed validation is not rendered as a link", () => {
  const finding = structuredClone(f.suspicious);
  finding.behavioralSignals[1].sourceUrl = "javascript:alert(1)";
  assert.ok(!html(createElement(Evidence, { finding, titleId: "t" })).includes("javascript:"));
});

test("advisory, investigation and context gaps are explicit", () => {
  const advisory = text(createElement(Evidence, { finding: f.advisoryLimited, titleId: "t" }));
  for (const part of ["No fixed version listed", "TEST gap one", "TEST gap two"])
    assert.ok(advisory.includes(part), part);
  const suspicious = text(createElement(Evidence, { finding: f.suspicious, titleId: "t" }));
  for (const part of ["TEST explanation", "TEST for", "None recorded", "TEST not found", "Context, not scored",
    "does not change the verdict or score", "for review"]) assert.ok(suspicious.includes(part), part);
  const range = text(createElement(Evidence, { finding: f.range, titleId: "t" }));
  assert.match(range, /No exact version\. Release checks did not run\./);
});

test("button names expose hidden characters", () => {
  const finding = { ...f.clean, name: "safe\u202Egnp" };
  assert.match(html(createElement(ReportView, { sample: true, report: report([finding]) })),
    /aria-label="View evidence for safe\[U\+202E\]gnp 1\.0\.0"/);
});

test("an empty report explains itself", () => {
  const page = text(createElement(ReportView, { sample: true, report: report([]) }));
  assert.match(page, /No dependencies found/);
  assert.ok(!/<table/.test(html(createElement(ReportView, { sample: true, report: report([]) }))));
});

test("no rendered state claims a package is safe or malicious", () => {
  const pages = Object.values(f).map(finding => text(createElement(Evidence, { finding, titleId: "t" })));
  pages.push(text(createElement(ReportView, { sample: true, report: report(Object.values(f)) })));
  for (const page of pages) assert.ok(!/\b(is safe|compromised|malicious|probability)\b/i.test(page));
});

test("the triage note appears only beside a score", () => {
  assert.match(text(createElement(Evidence, { finding: f.below, titleId: "t" })), /triage aid/i);
  assert.ok(!/triage aid/i.test(text(createElement(Evidence, { finding: f.range, titleId: "t" }))));
});
