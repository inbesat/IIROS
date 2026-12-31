"use client";

import { useEffect, useState } from "react";
import { AboutResponse } from "../../lib/schemas/scan.ts";
import { Plain, SourceLink } from "../findings/parts.tsx";
import { CallList } from "./activity.tsx";

const authors = {
  model: "Written by AI from available repository information. It can be wrong, and it does not affect any verdict.",
  maintainers: "The maintainers' own description from GitHub. It does not affect any verdict.",
};

export function AboutDetails({ about: a }: { about: AboutResponse }) {
  const facts = a.facts && [a.facts.language, a.facts.stars !== null && a.facts.stars.toLocaleString("en-US") + " stars",
    a.facts.archived && "Archived", ...a.facts.topics].filter(Boolean).join(", ");
  return (
    <div className="about-parts">
      <div className="min-w-0">
        {a.summary && a.writtenBy ? (
          <><p className="mt-2 max-w-3xl text-lg"><Plain>{a.summary}</Plain></p><p className="mt-1 text-sm text-muted">{authors[a.writtenBy]}</p></>
        ) : <p className="mt-2 text-muted">No description could be found.</p>}
        {facts && <p className="mt-2"><Plain>{facts}</Plain></p>}
      </div>
      <div className="min-w-0">
        {a.links.length > 0 && (
          <>
            <h3 className="mt-2 font-semibold">Unverified project links</h3>
            <ul>{a.links.map(l => <li key={l.url}><Plain>{l.text}</Plain> <SourceLink url={l.url} /></li>)}</ul>
          </>
        )}
        <details className="mt-3">
          <summary>How this was found</summary>
          {a.notFound.length > 0 && <ul className="list-disc pl-5">{a.notFound.map(n => <li key={n}><Plain>{n}</Plain></li>)}</ul>}
          {a.cached ? <p>Cached project summary. No new calls were made.</p> :
            <><CallList events={a.events} /><p className="text-muted">These calls are not in the trace download.</p></>}
        </details>
      </div>
    </div>
  );
}

type AboutState = AboutResponse | "loading" | "failed";

/**
 * Loads next to the scan, so neither waits for the other. The scanner holds the answer, because the section moves
 * into the report when it arrives, and a second request would spend Produck and model calls again.
 */
export function useAbout(githubUrl: string | null, run: number): AboutState {
  const [answer, setAnswer] = useState<{ run: number; value: AboutState } | null>(null);
  useEffect(() => {
    if (!githubUrl) return;
    const closing = new AbortController();
    fetch("/api/about", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ githubUrl }), signal: closing.signal })
      .then(async response => { if (!response.ok) throw Error(); setAnswer({ run, value: AboutResponse.parse(await response.json()) }); })
      .catch(() => { if (!closing.signal.aborted) setAnswer({ run, value: "failed" }); });
    return () => closing.abort();
  }, [githubUrl, run]);
  return answer?.run === run ? answer.value : "loading";
}

export function About({ state }: { state: AboutState }) {
  return (
    <section className="about" aria-labelledby="about-title">
      <h2 id="about-title" className="text-xl font-semibold">About this project</h2>
      {typeof state === "string" ? <p role="status" className="mt-2 text-muted">{state === "loading" ? "Reading the project." : "The project summary is unavailable. The scan is not affected."}</p>
        : <AboutDetails about={state} />}
    </section>
  );
}
