import type { DependencyRiskReport, PackageFinding } from "../../lib/schemas/scan.ts";
import { type ReceiptItem, ReceiptPrinter, type ReceiptVerdict } from "../ui/receipt-printer.tsx";
import { Plain } from "./parts.tsx";
import { simpleLabel } from "./simple.ts";
import { groups, headline, mainGap, plural, reasonText, signalNames, topSignal, utc, versionLabel } from "./view.ts";

const SHOWN = 5;

function reason(p: PackageFinding, simple: boolean): string {
  if (simple) return simpleLabel(p);
  const advisory = p.vulnerabilities[0];
  if (advisory) return `Known advisory ${advisory.id}, ${advisory.severity.toLowerCase()}`;
  const signal = topSignal(p);
  if (p.verdict === "ORANGE_SUSPICIOUS_RELEASE") return signal ? `${signalNames[signal.signalId]} changed` : "Suspicious release";
  return short(mainGap(p));
}

// A receipt line is one short clause: the first sentence, cut at a word near 56 characters.
function short(text: string): string {
  const first = text.split(/(?<=\.)\s/)[0].trim();
  if (first.length <= 56) return first;
  return first.slice(0, 56).replace(/\s+\S*$/, "") + "…";
}

const tone = (p: PackageFinding): ReceiptItem["tone"] =>
  p.verdict === "RED_KNOWN_ADVISORY" ? "advisory" : p.verdict === "ORANGE_SUSPICIOUS_RELEASE" ? "suspicious" : "muted";

/** Reads the report into one receipt state. A missing check never prints as "nothing found", and no state means safe. */
export function receiptOf(r: DependencyRiskReport, simple: boolean): { verdict: ReceiptVerdict; stamp: string; message: string; listed: PackageFinding[] } {
  const { knownAdvisoryPackages: advisories, suspiciousReleases: suspicious } = r.summary;
  if (advisories + suspicious) {
    const parts = [advisories && `${advisories} with a known advisory`, suspicious && plural(suspicious, "suspicious release")].filter(Boolean);
    return { verdict: "review", stamp: "NEEDS REVIEW", listed: groups(r.packages)[0]?.packages ?? [],
      message: simple ? "Look at these packages before you update." : `${parts.join(" and ")}. Review before you upgrade.` };
  }
  const title = headline(r);
  if (title === "No dependencies found") return { verdict: "unfinished", stamp: "NOTHING TO CHECK", listed: [],
    message: "No packages found, so there is no result." };
  if (title === "No releases reached the alert threshold") return { verdict: "clear", stamp: "NOTHING FOUND", listed: [],
    message: simple ? "Nothing found in the checks we ran." : "No release reached the alert threshold." };
  const cause = r.incompleteReasons[0];
  return { verdict: "unfinished", stamp: "NOT FULLY CHECKED", listed: r.packages.filter(p => p.verdict === "GREY_INCOMPLETE"),
    message: simple ? "Some checks did not finish, so we cannot tell."
      : `${title}${cause ? ". " + short(reasonText(cause)).replace(/\.$/, "") : ""}.` };
}

export function Receipt({ report: r, simple = false }: { report: DependencyRiskReport; simple?: boolean }) {
  const { verdict, stamp, message, listed } = receiptOf(r, simple);
  const items: ReceiptItem[] = listed.slice(0, SHOWN).map(p => ({
    tone: tone(p),
    label: <><Plain>{p.name}</Plain> <span className="receipt-version"><Plain>{versionLabel(p)}</Plain></span></>,
    detail: <Plain>{reason(p, simple)}</Plain>,
  }));
  const hidden = listed.length - items.length;
  return (
    <ReceiptPrinter id="receipt" title="Check receipt" verdict={verdict} stamp={stamp} items={items}
      meta={<><Plain>{r.target.label}</Plain> · <span className="whitespace-nowrap">{utc(r.scannedAt)}</span></>}
      message={<Plain>{message}</Plain>}
      more={hidden > 0 ? `and ${hidden} more in the findings below` : undefined}
      totals={[
        ["Scanned", r.target.totalDependenciesScanned],
        ["Needs review", r.summary.knownAdvisoryPackages + r.summary.suspiciousReleases],
        [simple ? "Not fully checked" : "Incomplete", r.summary.incompletePackages],
      ]}
      footer="These are clues, not proof." />
  );
}
