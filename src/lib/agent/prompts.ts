import "server-only";
import { githubGap, repositoryStatus } from "./repository.ts";
import { securityReports } from "./web.ts";
import { readText } from "../mcp/io.ts";
import type { createContext } from "../mcp/context.ts";
import type { Investigation, PackageFinding } from "../schemas/scan.ts";

/** The most calls one investigation may make, including searches and retries. */
export const INVESTIGATION_CALLS = 10;

let day = "";
let calls = 0;

// Fixed server-side choice. Each entry holds only its own key, so a key never reaches the other provider.
export function modelProvider(field: string, schema: object, tokens = { groq: 512, openai: 96 }) {
  const model = process.env.MODEL_ID?.trim();
  if (!model) return null;
  const groq = process.env.GROQ_API_KEY?.trim();
  if (groq) return { url: "https://api.groq.com/openai/v1/chat/completions", key: groq,
    // gpt-oss spends tokens on reasoning before it answers. Groq does not support "store" here.
    // Without a strict schema it often answers with a signal name instead of one of our options.
    fields: { model, max_completion_tokens: tokens.groq, reasoning_effort: "low", include_reasoning: false,
      response_format: { type: "json_schema", json_schema: { name: field, strict: true, schema: {
        type: "object", properties: { [field]: schema },
        required: [field], additionalProperties: false } } } },
    read: (content: string): unknown => JSON.parse(content)[field] };
  const openai = process.env.OPENAI_API_KEY?.trim();
  return openai ? { url: "https://api.openai.com/v1/chat/completions", key: openai,
    fields: { model, store: false, max_completion_tokens: tokens.openai },
    read: (content: string): unknown => content.trim() } : null;
}

// The model only ranks applicable hypotheses. No upload, URL, package name,
// provider prose or secret enters the prompt. No generated text enters a finding.
export async function explain(p: PackageFinding, result: Investigation,
  scope: ReturnType<typeof createContext>) {
  const signals = p.behavioralSignals.map(s => s.signalId);
  const choices = new Map<string, string>();
  if (signals.some(id => id === "LOST_TRUSTED_PUBLISHING" || id === "PUBLISHER_CHANGED"))
    choices.set("publisher", "A planned publisher migration could explain the identity change. Confirm it with the maintainers.");
  if (signals.includes("NEW_INSTALL_SCRIPT") || signals.includes("NEW_YOUNG_DEPENDENCY"))
    choices.set("build", "A build change could introduce a new dependency or installation hook. Review the release diff.");
  if (signals.includes("PATCH_BURST") || signals.includes("DORMANT_AWAKENING"))
    choices.set("timing", "A maintenance release could explain the timing. Check the release history.");
  if (signals.includes("NO_MATCHING_SOURCE"))
    choices.set("source", "Source tags can lag behind publication. Verify the build against a source commit.");
  if (!choices.size) return;
  result.innocentExplanation = choices.values().next().value ?? null;
  const provider = modelProvider("choice", { type: "string", enum: [...choices.keys()] });
  if (!provider) {
    result.notFound.push("Model unavailable. Explanation uses signal rules.");
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  if (day !== today) { day = today; calls = 0; }
  if (calls >= 25 || !scope.reserveExplanation()) {
    result.notFound.push("Model budget exhausted. Explanation uses signal rules.");
    return;
  }
  calls++;
  const signal = AbortSignal.any([scope.ctx.signal, AbortSignal.timeout(5000)]);
  const started = performance.now();
  let answered = false;
  try {
    const response = await fetch(provider.url, {
      method: "POST", redirect: "error", cache: "no-store", signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + provider.key },
      body: JSON.stringify({ ...provider.fields, messages: [
        { role: "system", content: "Choose one plausible benign hypothesis for review. Return only its exact key." },
        { role: "user", content: JSON.stringify({ signals, options: Object.fromEntries(choices),
          incomplete: p.checkCoverage !== "full", missingEvidence: result.notFound.length > 0,
          matchingRelease: result.evidenceAgainst.length > 0, reportedConcern: result.evidenceFor.length > 0 }) },
      ] }),
    });
    if (!response.ok) { await response.body?.cancel(); throw Error(); }
    const data = JSON.parse(await readText(response, 16384, signal));
    answered = true;
    // Checked against our own options even when the provider promises to follow the schema.
    const choice = provider.read(data.choices[0].message.content);
    const selected = typeof choice === "string" ? choices.get(choice) : undefined;
    if (!selected) throw Error();
    result.innocentExplanation = selected;
  } catch {
    scope.ctx.signal.throwIfAborted();
    result.notFound.push("Model explanation unavailable. Explanation uses signal rules.");
  } finally {
    if (!scope.ctx.signal.aborted) scope.recordExplanation(started, answered);
  }
}

// Retrieved text is data. Only accept original links for the requested repository
// and resource type. A list missing a particular version proves nothing.
function link(value: unknown, base: string, type: "issues" | "releases") {
  if (typeof value !== "string" || !value.startsWith(base + "/")) return null;
  const path = value.slice(base.length);
  if (type === "issues" ? !/^\/issues\/\d+$/.test(path) :
      !/^\/releases\/tag\/[\w.+-]+$/.test(path)) return null;
  return new URL(value).href === value ? value : null;
}

async function searchWeb(p: PackageFinding, result: Investigation, scope: ReturnType<typeof createContext>) {
  // A private name must not reach a search engine. A release record shows that the registry already publishes it.
  if (!p.checksRun.includes("Release comparison")) {
    result.notFound.push("Web search skipped. No public release record confirms this package name.");
    return;
  }
  const { name, ecosystem, currentVersion: version, versionSource } = p;
  const response = await scope.ctx.callDiscovered({ goal: "web", dependency: { name, ecosystem, version, versionSource,
    declaredRange: null, sourceFile: "", isDirect: false } });
  const reports = response.ok ? securityReports(response.data, name) : [];
  result.evidenceFor.push(...reports);
  if (!response.ok) result.notFound.push("Web search unavailable" + (response.reason === "unavailable" ? "." : ` (${response.reason}).`));
  else if (!reports.length) result.notFound.push("No matching report from a known security publisher in the first web results.");
}

/** requested: a person asked for this review. A scan reads repository records itself, so its own reviews skip that step. */
export async function investigate(p: PackageFinding, scope: ReturnType<typeof createContext>,
  allowance = { remaining: INVESTIGATION_CALLS }, requested = false): Promise<Investigation> {
  const result: Investigation = { innocentExplanation: null, evidenceFor: [], evidenceAgainst: [], notFound: [] };
  const base = p.repoMetadata.repoUrl;
  const match = base?.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)$/);
  if (!match || !base || !p.currentVersion) {
    result.notFound.push("No verified repository and exact version for this review.");
    result.stopReason = "Release and issue queries need a linked repository and an exact version.";
    result.nextStep = "Confirm the project URL and installed version before checking releases and issues.";
    await scope.bounded(allowance, async () => {
      if (p.currentVersion) await searchWeb(p, result, scope);
      if (result.evidenceFor.length) result.nextStep = "Read the linked reports and check whether they cover this version.";
      await explain(p, result, scope);
    });
    return result;
  }
  const [, owner, repo] = match;
  const version = p.currentVersion;
  return scope.bounded(allowance, async () => {
    const goals = ["releases", "issues"] as const;
    const web: Investigation = { innocentExplanation: null, evidenceFor: [], evidenceAgainst: [], notFound: [] };
    const [answers] = await Promise.all([
      Promise.all(goals.map(goal => scope.ctx.callDiscovered({ goal, owner, repo }))), searchWeb(p, web, scope)]);
    for (const [i, goal] of goals.entries()) {
      const response = answers[i];
      if (!response.ok || !Array.isArray(response.data)) {
        result.notFound.push(githubGap(goal, response.ok ? undefined : response.reason));
        continue;
      }
      let found = false;
      for (const row of response.data.slice(0, 10)) {
        const url = link(row?.html_url, base, goal);
        if (!url) continue;
        if (goal === "releases" && [version, "v" + version].includes(row.tag_name) &&
            url.endsWith("/" + row.tag_name)) {
          result.evidenceAgainst.push({ text: "A published release matches the version. This does not verify its contents.", url });
          found = true;
        }
        if (goal === "issues" && typeof row.title === "string" && row.title.split(/[^\w.+-]+/).some(
          (word: string) => word === version || word === "v" + version) &&
          /malware|compromise|supply.chain|unauthori[sz]ed/i.test(row.title)) {
          result.evidenceFor.push({ text: "A public issue raises a security concern about this version. It is unverified.", url });
          found = true;
        }
      }
      if (!found) result.notFound.push("No matching evidence in the returned " + goal + " page.");
    }
    const issues = result.evidenceFor.length;
    result.evidenceFor.push(...web.evidenceFor);
    result.notFound.push(...web.notFound);
    result.nextStep = result.evidenceFor.length > issues
      ? "Read the linked reports and check whether they cover this version."
      : issues
      ? "Verify the issue with maintainers and compare the published version with its source."
      : result.evidenceAgainst.length
        ? "Compare the matching release with the registry provenance and install hooks."
        : "Verify the exact tag and publishing workflow with maintainers. The returned evidence is insufficient.";
    result.stopReason = allowance.remaining ? "Completed the bounded release, issue and web review." : "Investigation allowance exhausted.";
    if (result.notFound.some(item => item.includes("(budget)"))) result.stopReason = "Scan or investigation budget exhausted.";
    await explain(p, result, scope);
    if (!requested) return result;
    // Last, so a busy investigation gives up this context before the release, the issues or the explanation.
    const response = await scope.ctx.callDiscovered({ goal: "repository", owner, repo });
    if (!response.ok) result.notFound.push(githubGap("repository", response.reason));
    else {
      const { archived, gap } = repositoryStatus(response.data, owner + "/" + repo);
      if (gap) result.notFound.push(gap);
      else result.repositoryContext = [{
        text: archived ? "The source repository is archived." : "The source repository is not archived.",
        url: base,
      }];
    }
    return result;
  });
}
