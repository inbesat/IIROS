import Link from "next/link";
import type { CSSProperties } from "react";
import { loadSample } from "../../samples/index.ts";
import { AgentSection } from "../components/agents/agent-section.tsx";
import { Brand } from "../components/brand/logo.tsx";
import { GlassHeader } from "../components/findings/glass-header.tsx";
import { ModeBanner } from "../components/findings/mode-banner.tsx";
import { ReportView } from "../components/findings/report-view.tsx";
import { Scanner } from "../components/scan/scanner.tsx";
import { HeroHeading } from "../components/hero/hero-heading.tsx";

const samples = [
  { id: "mixed", label: "Mixed" },
  { id: "complete", label: "Complete" },
  { id: "incomplete", label: "Incomplete" },
  { id: "empty", label: "Empty" },
  { id: "replay", label: "Replay" },
  { id: "replay-suspicious", label: "Flagged" },
] as const;

export default async function Home({ searchParams }: { searchParams: Promise<{ sample?: string | string[] }> }) {
  const requested = (await searchParams).sample;
  if (requested === undefined) return (
    <Scanner below={<AgentSection locked={!!process.env.DEMO_PASSWORD} />}>
      <Brand className="ch-brand" />
      <HeroHeading>See what ACTUALLY changed!</HeroHeading>
      <p className="ch-lead">
        Paste a GitHub repo. IIROS checks its packages for known security problems, compares releases with earlier ones and shows the evidence.
      </p>
      <p className="ch-links">
        <Link href="/?sample=mixed" className="ch-samples">Sample reports</Link>
        <a href="#agents" className="ch-samples">Use it from your coding agent</a>
      </p>
    </Scanner>
  );
  const index = Math.max(0, samples.findIndex(s => s.id === requested));
  const current = samples[index].id;
  const { report, events } = loadSample(current);
  return (
    <>
      <a href="#findings" className="skip-link">Skip to findings</a>
      <ModeBanner sample replay={report.isReplay} cutoff={report.replayCutoff} />
      <GlassHeader>
        <Brand />
        <Link href="/" className="header-link">New scan</Link>
        <Link href="/#agents" className="header-link">For agents</Link>
        <nav aria-label="Sample reports" className="switcher"
          style={{ "--index": index, "--column": index % 3, "--row": Math.floor(index / 3) } as CSSProperties}>
          {samples.map(s => (
            <Link key={s.id} href={`/?sample=${s.id}`} aria-current={s.id === current ? "page" : undefined}>
              {s.label}
            </Link>
          ))}
        </nav>
      </GlassHeader>
      <main className="page-width pb-16">
        <ReportView key={current} sample report={report} events={events} />
        <p className="mt-12 border-t border-line pt-4 text-muted">
          Sample reports use invented data, so trace download is off.
        </p>
      </main>
    </>
  );
}
