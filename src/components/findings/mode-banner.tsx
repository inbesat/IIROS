import type { DependencyRiskReport } from "../../lib/schemas/scan.ts";
import { utc } from "./view.ts";

export function ModeBanner({ sample, report }: { sample: boolean; report: DependencyRiskReport }) {
  if (!sample && !report.isReplay) return null;
  return (
    <div role="note" aria-label="Data source" className="mode-banner">
      {sample && <p><strong>SAMPLE</strong> Invented data</p>}
      {report.isReplay && (
        <p><strong>REPLAY</strong> Offline metadata{report.replayCutoff && `, cutoff ${utc(report.replayCutoff)}`}</p>
      )}
    </div>
  );
}
