import "./tsx.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { ReactElement } from "react";
import { loadSample } from "../../samples/index.ts";
import { findings as f, report } from "./fixtures.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { ModeBanner } = await import("../../src/components/findings/mode-banner.tsx");
const { DeveloperReport: ReportView } = await import("../../src/components/findings/report-view.tsx");
const { gapList, reasonText } = await import("../../src/components/findings/view.ts");
const { Evidence } = await import("../../src/components/findings/evidence.tsx");
const { AlertSection, InvestigationSection } = await import("../../src/components/findings/follow-up.tsx");

const html = (element: ReactElement) => renderToStaticMarkup(element);
const text = (element: ReactElement) => html(element).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

for (const name of ["mixed", "complete", "incomplete", "empty", "replay", "replay-suspicious"] as const) {
  test(name + " sample renders with its mode labels", () => {
    const { report: r } = loadSample(name);
    const banner = text(createElement(ModeBanner, { sample: true, replay: r.isReplay, cutoff: r.replayCutoff }));
    assert.match(banner, /SAMPLE/);
    assert.equal(/REPLAY/.test(banner), name.startsWith("replay"));
    if (r.isReplay) assert.match(banner, /cutoff 2026-\d\d-\d\d \d\d:\d\d UTC/);
    const page = text(createElement(ReportView, { sample: true, events: [], report: r }));
    for (const p of r.packages) assert.ok(page.includes(p.name), p.name);
    for (const gap of r.incompleteReasons) assert.ok(page.includes(reasonText(gap)), gap);
    for (const p of r.packages) {
      const drawer = text(createElement(Evidence, { finding: p, titleId: "t" }));
      for (const gap of gapList(p)) assert.ok(drawer.includes(gap), gap);
    }
  });
}

test("a disabled replay advisory check is neither a completed check nor a gap", () => {
  const [finding] = loadSample("replay-suspicious").report.packages;
  const page = text(createElement(Evidence, { finding, titleId: "t" }));
  assert.match(page, /Advisory lookup Disabled for this replay/);
  assert.match(page, /Case cutoff 2026-03-31 12:00 UTC/);
  assert.match(page, /Checks run Offline comparison/);
  assert.ok(!page.includes("Advisory checks disabled"));
});

test("replay sources become links and unsafe ones stay text", () => {
  const finding = { ...f.clean, checksRun: ["Offline comparison",
    "registry · 2026-03-30T00:00:00Z · https://example.com/source", "report · date unknown · javascript:alert(1)"] };
  const page = html(createElement(Evidence, { finding, titleId: "t" }));
  assert.match(page, /href="https:\/\/example\.com\/source"/);
  assert.ok(!page.includes('href="javascript:'));
  assert.match(page, /report · date unknown · javascript:alert\(1\)/);
});

test("counts match the summary and keep omitted deep checks separate", () => {
  const page = text(createElement(ReportView, { sample: true, events: [], report: report(Object.values(f), 42, 34) }));
  assert.match(page, /Known advisory 2 /);
  assert.match(page, /Suspicious release 2 /);
  assert.match(page, /Incomplete 3 /);
  assert.match(page, /Below threshold 1 No signals 2 /);
  assert.match(page, /Release history not compared 34 /);
  assert.match(page, /Showing 10 of 42 dependency entries\. 9 unique packages, 9 resolved releases/);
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
  const advisory = text(createElement(Evidence, { finding: f.advisoryLimited, titleId: "t",
    investigation: createElement(InvestigationSection, { finding: f.suspicious, reviews: "" }) }));
  for (const part of ["No fixed version listed", "TEST gap one", "TEST gap two"])
    assert.ok(advisory.includes(part), part);
  const suspicious = text(createElement(Evidence, { finding: f.suspicious, titleId: "t",
    investigation: createElement(InvestigationSection, { finding: f.suspicious, reviews: "off" }) }));
  for (const part of ["TEST explanation", "TEST for", "None recorded", "TEST not found", "Context, not scored",
    "does not change the verdict or score", "for review"]) assert.ok(suspicious.includes(part), part);
  const range = text(createElement(Evidence, { finding: f.range, titleId: "t" }));
  assert.match(range, /No exact version\. Release checks did not run\./);
});

test("button names expose hidden characters", () => {
  const finding = { ...f.clean, name: "safe\u202Egnp" };
  assert.match(html(createElement(ReportView, { sample: true, events: [], report: report([finding]) })),
    /aria-label="View evidence for safe\[U\+202E\]gnp 1\.0\.0"/);
});

test("an empty report explains itself", () => {
  const page = text(createElement(ReportView, { sample: true, events: [], report: report([]) }));
  assert.match(page, /No dependencies found/);
  assert.ok(!/<table/.test(html(createElement(ReportView, { sample: true, events: [], report: report([]) }))));
});

test("no rendered state claims a package is safe or malicious", () => {
  const pages = Object.values(f).map(finding => text(createElement(Evidence, { finding, titleId: "t" })));
  pages.push(text(createElement(ReportView, { sample: true, events: [], report: report(Object.values(f)) })));
  for (const page of pages) assert.ok(!/\b(is safe|compromised|malicious|probability)\b/i.test(page));
});

test("the triage note appears only beside a score", () => {
  assert.match(text(createElement(Evidence, { finding: f.below, titleId: "t" })), /triage aid/i);
  assert.ok(!/triage aid/i.test(text(createElement(Evidence, { finding: f.range, titleId: "t" }))));
});

test("publisher changes never show an email address", () => {
  const drawer = (before: string, after: string) => {
    const finding = structuredClone(f.suspicious);
    Object.assign(finding.behavioralSignals[0], { before, after });
    const kept = structuredClone(finding);
    const page = text(createElement(Evidence, { finding, titleId: "t" }));
    const row = text(createElement(ReportView, { sample: true, events: [], report: report([{ ...finding,
      behavioralSignals: [finding.behavioralSignals[0]], takeoverRiskScore: 40 }]) }));
    assert.deepEqual(finding, kept);
    for (const shown of [page, row]) assert.ok(!/@|test\.invalid/.test(shown), shown);
    return page;
  };
  assert.match(drawer("first <a@test.invalid>, second <b@test.invalid>", "third <c@test.invalid>"),
    /Before first, second After third/);
  const same = /Same name, different email address/;
  assert.match(drawer("first <a@test.invalid>", "first <c@test.invalid>"), same);
  assert.match(drawer("first <a@test.invalid>, second <b@test.invalid>", "first <c@test.invalid>"), same);
  assert.ok(!same.test(drawer("first <a@test.invalid>", "third")));
  // A name can itself be an address, or be missing.
  assert.match(drawer("first", "c@test.invalid <c@test.invalid>"), /After Email address hidden/);
  assert.match(drawer("first", "<c@test.invalid>"), /After Name not recorded/);
  assert.match(drawer("", "third"), /Before Not recorded After third/);
});

test("the latest author never shows an email address", () => {
  const finding = structuredClone(f.suspicious);
  finding.repoMetadata.latestAuthor = "c@test.invalid";
  const page = text(createElement(Evidence, { finding, titleId: "t" }));
  assert.match(page, /Latest author Email address hidden/);
  assert.ok(!page.includes("test.invalid"));
});

test("follow-up says why it is off, and a scan's own investigation always shows", () => {
  const off = "TEST reason";
  const investigation = (finding: typeof f.clean) => createElement(InvestigationSection, { finding, reviews: off });
  const alert = (finding: typeof f.clean) => createElement(AlertSection, { finding, reviews: off });
  assert.match(text(investigation(f.clean)), /TEST reason/);
  assert.match(text(investigation(f.suspicious)), /Done during the scan.*TEST explanation/);
  assert.match(text(alert(f.advisory)), /TEST reason/);
  assert.match(text(alert(f.threshold)), /TEST reason/);
  for (const finding of [f.clean, f.below, f.partial, f.range]) assert.equal(html(alert(finding)), "");
  for (const finding of [f.clean, f.suspicious, f.advisory])
    assert.ok(!/<button/.test(html(investigation(finding)) + html(alert(finding))));
});
