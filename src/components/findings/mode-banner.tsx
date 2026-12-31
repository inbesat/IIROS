import { utc } from "./view.ts";

export function ModeBanner({ sample, replay, cutoff }: { sample: boolean; replay: boolean; cutoff?: string | null }) {
  if (!sample && !replay) return null;
  return (
    <div role="note" aria-label="Data source" className="mode-banner">
      {sample && <p><strong>SAMPLE</strong> Invented data</p>}
      {replay && (
        <p><strong>REPLAY</strong> Offline metadata{cutoff && `, cutoff ${utc(cutoff)}`}</p>
      )}
    </div>
  );
}
