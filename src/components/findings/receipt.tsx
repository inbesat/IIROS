import type { DependencyRiskReport, PackageFinding } from "../../lib/schemas/scan.ts";
import { type ReceiptItem, ReceiptPrinter, type ReceiptVerdict } from "../ui/receipt-printer.tsx";
import { Plain } from "./parts.tsx";
import { countsOf, coverageNotes, hasChanges, isFlagged, outcomeOf, uniquePackages } from "../../lib/report/outcome.ts";
import { simpleCoverageNotes, simpleHeadline, simpleLabel } from "./simple.ts";
import { groups, headline, mainGap, reasonText, signalNames, topSignal, utc, versionLabel } from "./view.ts";

const SHOWN = 5;

function reason(p: PackageFinding, simple: boolean): string {
  if (simple) return simpleLabel(p);
  const advisory = p.vulnerabilities[0];
  if (advisory) return `Known advisory ${advisory.id}, ${advisory.severity.toLowerCase()}`;
  const signal = topSignal(p);
  if (p.verdict === "ORANGE_SUSPICIOUS_RELEASE") return signal ? `${signalNames[signal.signalId]} changed` : "Suspicious release";
  if (p.verdict === "GREEN_NO_SIGNALS" && signal) return `${signalNames[signal.signalId]} changed, below threshold`;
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

/** Reads the report into one receipt state. Findings and gaps both print, and no state means safe. */
export function receiptOf(r: DependencyRiskReport, simple: boolean): { verdict: ReceiptVerdict; stamp: string; message: string; listed: PackageFinding[] } {
  const o = outcomeOf(r);
  const title = simple ? simpleHeadline(r) : headline(r);
  const say = (first: string) => [first, ...(simple ? simpleCoverageNotes(r) : coverageNotes(r))].join(" ");
  const open = r.packages.filter(p => p.verdict === "GREY_INCOMPLETE");
  const changed = r.packages.filter(p => !isFlagged(p) && hasChanges(p));
  switch (o.state) {
    case "known_advisories":
    case "suspicious_changes": {
      const [advisories, suspicious] = (["RED_KNOWN_ADVISORY", "ORANGE_SUSPICIOUS_RELEASE"] as const).map(v => uniquePackages(r.packages.filter(p => p.verdict === v)));
      const parts = [advisories && `${advisories} with a known advisory`, suspicious && `${suspicious} with a suspicious release`].filter(Boolean);
      return { verdict: "review", stamp: "NEEDS REVIEW", listed: groups(r.packages)[0].packages,
        message: say(simple ? "Look at these packages before you update." : `${parts.join(" and ")}. Review before you upgrade.`) };
    }
    case "empty": return { verdict: "unfinished", stamp: "NOTHING TO CHECK", listed: [], message: "No packages found, so there is no result." };
    case "below_threshold": return { verdict: "unfinished", stamp: "CHANGES NOTICED", listed: changed, message: say(title + ".") };
    case "no_signals": return { verdict: o.coverage === "complete" ? "clear" : "unfinished", stamp: "NO SIGNALS FOUND", listed: [], message: say(title + ".") };
    default: {
      const cause = r.incompleteReasons[0];
      return { verdict: "unfinished", stamp: "NOT FULLY CHECKED", listed: open,
        message: say(simple || !cause ? title + "." : `${title}. ${short(reasonText(cause)).replace(/\.$/, "")}.`) };
    }
  }
}

export function Receipt({ report: r, simple = false }: { report: DependencyRiskReport; simple?: boolean }) {
  const { verdict, stamp, message, listed } = receiptOf(r, simple);
  const items: ReceiptItem[] = listed.slice(0, SHOWN).map(p => ({
    tone: tone(p),
    label: <><Plain>{p.name}</Plain> <span className="receipt-version"><Plain>{versionLabel(p)}</Plain></span></>,
    detail: <Plain>{reason(p, simple)}</Plain>,
  }));
  const counts = countsOf(r);
  const hidden = listed.length - items.length;
  return (
    <ReceiptPrinter id="receipt" title="Check receipt" verdict={verdict} stamp={stamp} items={items}
      meta={<><Plain>{r.target.label}</Plain> · <span className="whitespace-nowrap">{utc(r.scannedAt)}</span></>}
      message={<Plain>{message}</Plain>}
      more={hidden > 0 ? `and ${hidden} more in the findings below` : undefined}
      totals={[
        ["Unique packages", counts.uniquePackages],
        ["Needs review", counts.affectedPackages],
        [simple ? "Not fully checked" : "Unfinished checks", counts.coreGapPackages],
        ...(counts.supplementaryGapPackages ? [[simple ? "Extra details missing" : "Extra evidence missing", counts.supplementaryGapPackages] as [string, number]] : []),
      ]}
      footer="These are clues, not proof." />
  );
}
