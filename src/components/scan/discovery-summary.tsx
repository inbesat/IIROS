import type { DiscoverySummary as DiscoveryData } from "../../lib/schemas/scan.ts";
import { Plain } from "../findings/parts.tsx";

const modeLabels: Record<DiscoveryData["mode"], string> = {
  manifest: "Manifest-based scan",
  static_inference: "Static inference scan",
  hybrid: "Hybrid scan (manifests + static inference)",
  replay: "Offline replay",
};

/** Displays repository discovery provenance, detected languages, manifests, and confidence counts. */
export function DiscoverySummary({ discovery: d }: { discovery?: DiscoveryData }) {
  if (!d || d.mode === "replay") return null;
  const partial = !!d.truncated || !!d.rateLimited;
  return (
    <section className="about" aria-labelledby="discovery-title">
      <h2 id="discovery-title" className="text-xl font-semibold">
        {modeLabels[d.mode]}
        {partial && <span className="ml-2 text-sm font-normal text-muted">(partial coverage)</span>}
      </h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <dl className="context-list">
          <div><dt>Verified (lockfile)</dt><dd>{d.counts.verified}</dd></div>
          <div><dt>Declared (manifest)</dt><dd>{d.counts.declared}</dd></div>
          <div><dt>Inferred (static source)</dt><dd>{d.counts.inferred}</dd></div>
          <div><dt>Unresolved identity</dt><dd>{d.counts.unresolved}</dd></div>
        </dl>
        <div className="min-w-0 text-sm">
          {d.defaultBranch && <p><span className="text-muted">Branch:</span> <span className="font-mono"><Plain>{d.defaultBranch}</Plain></span></p>}
          {d.detectedLanguages.length > 0 && (
            <p className="mt-1"><span className="text-muted">Languages:</span> <Plain>{d.detectedLanguages.join(", ")}</Plain></p>
          )}
          {d.truncated && <p className="mt-1 text-muted">GitHub truncated the repository tree; some nested files were not inspected.</p>}
          {d.rateLimited && (
            <p className="mt-1 text-muted">
              GitHub API rate limit reached{d.rateLimitResetAt ? ` (resets at ${d.rateLimitResetAt})` : ""}; fell back to root manifest discovery.
            </p>
          )}
          {d.manifestPaths.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer">Discovered manifests ({d.manifestPaths.length})</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 font-mono text-xs">
                {d.manifestPaths.map(p => <li key={p}><Plain>{p}</Plain></li>)}
              </ul>
            </details>
          )}
          {d.unsupportedManifests && d.unsupportedManifests.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-muted">Unsupported manifests ({d.unsupportedManifests.length})</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 font-mono text-xs text-muted">
                {d.unsupportedManifests.map(p => <li key={p}><Plain>{p}</Plain></li>)}
              </ul>
            </details>
          )}
        </div>
      </div>
      {d.mode !== "manifest" && (
        <p className="mt-3 text-sm text-muted">
          Static inference inspects source imports and config text without executing repository code. Inferred entries have no verified version and are never treated as version-pinned dependencies.
        </p>
      )}
    </section>
  );
}
