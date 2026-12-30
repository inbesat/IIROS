import Link from "next/link";
import { loadSample } from "../../samples/index.ts";
import { GlassHeader } from "../components/findings/glass-header.tsx";
import { ModeBanner } from "../components/findings/mode-banner.tsx";
import { ReportView } from "../components/findings/report-view.tsx";

const samples = [
  { id: "complete", label: "Complete" },
  { id: "incomplete", label: "Incomplete" },
  { id: "replay", label: "Replay" },
] as const;

export default async function Home({ searchParams }: { searchParams: Promise<{ sample?: string | string[] }> }) {
  const requested = (await searchParams).sample;
  const current = samples.find(s => s.id === requested)?.id ?? "complete";
  const { report } = loadSample(current);
  return (
    <>
      <a href="#findings" className="skip-link">Skip to findings</a>
      <ModeBanner sample report={report} />
      <GlassHeader>
        <p className="text-lg font-semibold">PhantomSBOM</p>
        <nav aria-label="Sample reports" className="switcher" data-current={current}>
          {samples.map(s => (
            <Link key={s.id} href={`/?sample=${s.id}`} aria-current={s.id === current ? "page" : undefined}>
              {s.label}
            </Link>
          ))}
        </nav>
      </GlassHeader>
      <main className="page-width pb-16">
        <ReportView key={current} sample report={report} />
        <p className="mt-12 border-t border-line pt-4 text-muted">
          This version shows sample reports only. Scanning, trace download and alerts are off.
        </p>
      </main>
    </>
  );
}
