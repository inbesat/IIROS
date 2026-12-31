import type { DependencyRiskReport, PackageFinding } from "../../lib/schemas/scan.ts";
import { type ReceiptItem, ReceiptPrinter, type ReceiptVerdict } from "../ui/receipt-printer.tsx";
import { Plain } from "./parts.tsx";
import { groups, headline, plural, signalNames, topSignal, utc, versionLabel } from "./view.ts";

const SHOWN = 5;

function reason(p: PackageFinding): string {
  const advisory = p.vulnerabilities[0];
  if (advisory) return `Known advisory ${advisory.id}, ${advisory.severity.toLowerCase()}`;
  const signal = topSignal(p);
  if (p.verdict === "ORANGE_SUSPICIOUS_RELEASE")
    return signal ? `${signalNames[signal.signalId]} changed` : "Suspicious release";
  const gap = p.couldNotCheck[0];
  return gap ? short(gap) : p.checkCoverage === "failed" ? "Checks failed" : "Checks incomplete";
}

// A receipt line is one short clause: the first sentence, cut at a word near 56 characters.
function short(text: string): string {
  const first = text.split(/(?<=\.)\s/)[0].trim();
  if (first.length <= 56) return first;
  return first.slice(0, 56).replace(/\s+\S*$/, "") + "…";
}

const tone = (p: PackageFinding): ReceiptItem["tone"] =>
  p.verdict === "RED_KNOWN_ADVISORY" ? "advisory" : p.verdict === "ORANGE_SUSPICIOUS_RELEASE" ? "suspicious" : "muted";

/** Reads the report into one of three receipt states. A missing check never prints as SAFE. */
export function receiptOf(r: DependencyRiskReport) {
  const { knownAdvisoryPackages: advisories, suspiciousReleases: suspicious } = r.summary;
  const title = headline(r);
  let verdict: ReceiptVerdict;
  let message: string;
  let listed: PackageFinding[];
  if (advisories + suspicious) {
    verdict = "unsafe";
    const parts = [advisories && plural(advisories, "known advisory").replace(/advisorys$/, "advisories"),
      suspicious && plural(suspicious, "suspicious release")].filter(Boolean);
    message = `${parts.join(" and ")}. Review before you upgrade.`;
    listed = groups(r.packages)[0]?.packages ?? [];
  } else if (title === "No releases reached the alert threshold") {
    verdict = "safe";
    message = "No release reached the alert threshold.";
    listed = [];
  } else {
    verdict = "unverified";
    message = !r.target.totalDependenciesScanned && !r.incompleteReasons.length
      ? "No supported dependencies found, so no conclusion is possible."
      : `No alerts, but some checks did not finish${r.incompleteReasons[0] ? ": " + short(r.incompleteReasons[0]).replace(/\.$/, "") : ""}.`;
    listed = r.packages.filter(p => p.verdict === "GREY_INCOMPLETE");
  }
  return { verdict, message, listed };
}

export function Receipt({ report: r }: { report: DependencyRiskReport }) {
  const { verdict, message, listed } = receiptOf(r);
  const items: ReceiptItem[] = listed.slice(0, SHOWN).map(p => ({
    tone: tone(p),
    label: <><Plain>{p.name}</Plain> <span className="receipt-version"><Plain>{versionLabel(p)}</Plain></span></>,
    detail: <Plain>{reason(p)}</Plain>,
  }));
  const hidden = listed.length - items.length;
  return (
    <ReceiptPrinter id="receipt" title="Check receipt" verdict={verdict} items={items}
      meta={<><Plain>{r.target.label}</Plain> · {utc(r.scannedAt)}</>}
      message={<Plain>{message}</Plain>}
      more={hidden > 0 ? `and ${hidden} more in the findings below` : undefined}
      totals={[
        ["Scanned", r.target.totalDependenciesScanned],
        ["Needs review", r.summary.knownAdvisoryPackages + r.summary.suspiciousReleases],
        ["Incomplete", r.summary.incompletePackages],
      ]}
      footer="Release metadata gives clues, not proof." />
  );
}
