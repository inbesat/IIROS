# API guide for P3 and P2

Send a fetch POST to /api/scan with Content-Type application/json. Use the ScanRequest union from src/lib/schemas/scan.ts. For example, send this harmless empty manifest.

```json
{"inputType":"manifest_text","manifestFilename":"package.json","manifestContent":"{}"}
```

A malformed or oversized request returns HTTP 400 JSON with a message. A busy server returns 429 JSON. For HTTP 200, consume text/event-stream until EOF. The live route runs the merged P2 modules. It cannot load samples or inject a runner through a request. Use samples/index.ts in SAMPLE mode for UI work. The integration tests demonstrate both successful and incomplete transcripts using server-injected adapters.

When DEMO_PASSWORD is set, every route first asks for HTTP Basic Auth and answers 401 in plain text without it. The page's own fetch calls need no change, because the browser repeats the login it was given. Other clients send the user name demo and the password.

## Reading the stream

The following example uses the existing schemas. Pass an AbortController signal to fetch and abort it on Stop. Treat all payload strings as plain text.

```ts
import { ScanTranscript, SSEStreamEvent, type ScanRequest } from "@/lib/schemas/scan";

async function scan(input: ScanRequest, signal: AbortSignal, onEvent: (e: SSEStreamEvent) => void) {
  const response = await fetch("/api/scan", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input), signal,
  });
  if (!response.ok) throw new Error((await response.json()).message);
  if (!response.body) throw new Error("No stream");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const events: SSEStreamEvent[] = [];
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop()!;
      for (const frame of frames) {
        if (!frame.startsWith("data:")) throw new Error("Invalid frame");
        const event = SSEStreamEvent.parse(JSON.parse(frame.slice(5)));
        events.push(event);
        onEvent(event);
      }
    }
    if (pending) throw new Error("Incomplete frame");
    return ScanTranscript.parse(events);
  } finally {
    await reader.cancel().catch(() => {});
  }
}
```

A recoverable error leaves the stream open. Successful and partial scans terminate with final_report, trace_ready and EOF. A fatal error has recoverable=false and ends the stream without a report. A cancelled stream may have no terminal frames. Preserve event order. An investigation warning indicates a skipped stage. Null byte and token estimates mean unavailable.

## What a scan returns

- Fatal messages are fixed text. An unusable upload gives "The manifest could not be read." A repository without a usable dependency file gives one of the messages in [repository-problem.ts](../../../lib/report/repository-problem.ts), such as "No supported manifest could be read from this repository." when every file answered 404. An error, a timeout or a refusal never gives that message. Others are "Scan could not be completed." and "Scan deadline exceeded."
- `package_flagged` frames arrive just before `final_report`, once verdicts are final.
- `target.deepInspectedCount` counts releases whose registry record was read. A failed read is in `notChecked`.
- `incompleteReasons` lists skipped entries as "unsupported entries: 2", "invalid entries: 1" or "truncated entries: 4", next to exhausted budgets, oversized records and missing credentials. An empty manifest has no reasons, because nothing was left unchecked.
- In a repository scan, a manifest that failed to load or could not be parsed adds a reason such as "package-lock.json could not be read". A missing file (404) adds none, because most repositories lack some of them. Its direct call still has the status `failed` in the trace, because nothing was read.
- A `requirements.txt` that names a private index, or uses `--no-index`, has every entry counted as unsupported. No name from it is sent to any service.
- Lockfile entries from git, folders, URLs, other workspaces or a registry that the file names as private are counted as unsupported, and their names are not sent either. A `Pipfile.lock` with a private source keeps only entries that name PyPI as their index. Newer `yarn.lock` files and `pnpm-lock.yaml` do not record a private registry that is set in `.npmrc` or `.yarnrc.yml`. The scan cannot tell those packages apart, so it looks their names up. The same is true of `package.json`.
- Only `package-lock.json` version 2 or later, newer `yarn.lock` files, `pnpm-lock.yaml`, `uv.lock` and `Pipfile.lock` say which dependencies are direct. In Yarn 1 and Poetry files, a dependency counts as direct when no other package asks for it, so one that is both direct and required by another package can be shown as indirect.
- Read up to eight root files: package.json, requirements.txt and all six lockfiles. Use one lockfile per ecosystem, by the [rules in the README](../../../../README.md#which-lockfile-a-repository-scan-uses). A choice that nothing decides adds an incompleteReasons entry. A decided choice adds a `target.notes` entry. Notes describe scope and input handling and are not gaps. Empty locks preserve missing declarations. Compare supported numeric ranges conservatively. Inspect sourceFiles, declaredRange, versionSource, couldNotCheck and incompleteReasons for reconciliation and conflicts. Standalone files have no companion.
- The scan does not know the reader's Python version or system, so it cannot evaluate environment markers. A pinned requirement with a marker keeps its version and its advisory and release checks. Its `declaredRange` includes the marker, its coverage is `limited`, and `couldNotCheck` says that this version may not be installed. The report adds "Environment markers not evaluated: N".
- `servicesDynamicallyUsed` and `directServicesUsed` name only services with at least one successful call. Failed calls stay in the trace and in the call totals.
- `repoMetadata.isArchived` is context only and never affects a verdict, score or coverage. The scan looks it up last, for 5 seconds at most, once per repository. After two repositories in a row fail, no new one is asked for, and answers that already arrived still apply to every package that shares them. It uses only calls that later investigations could not need, 10 for each package that can still be reviewed. `null` means unknown, which is common in large scans. `repositoryGap` gives the reason when a lookup ran and failed. It is not listed in `couldNotCheck`, because it does not affect coverage.
- A failed Produck call keeps its HTTP status in the trace when the service returned one. A 502, 503 or 504 is retried once, and a 422 on a list is retried with a smaller page. 401 and 403 count as denied. GitHub gaps name the cause: account connection required, route not approved, no matching route, access refused, not found, moved, request rejected, rate limited, timeout, provider error, or an incomplete or unreadable answer. `quirk_healed` appears only after a retry succeeded. A failed call does not end other lookups that are still running.
- Without PRODUCK_API_KEY no search or execute call is made or counted. Stage 1 ends as a warning, advisory coverage is failed and every entry is incomplete. Registry reads still run.
- Publisher identity comparisons run server-side. The public signal describes what changed and uses display names only. Suggested snippets in `patchDiff` are illustrative.
- `target.coverage` counts parsed declarations including truncation. Discovered equals parsed plus invalid plus unsupported. Parsed equals retained plus truncated. Exact and completed advisory counts describe retained entries. Conditional declarations can share evidence.
- `summaryMetrics.activity` separates selected, attempted and successful services, failed and recovered calls and direct versus mediated attempts. Manual events come in the investigation response.
- Direct calls named "other" with purpose "Model explanation" are model calls. The model picks one of a few fixed sentences. It cannot add text or links, or change a score or verdict.
- The server picks the model provider from its environment. A request cannot choose a provider, model or URL. MODEL_ID is always needed. GROQ_API_KEY selects Groq, and OPENAI_API_KEY alone selects OpenAI. With both keys, only Groq is called, with no second attempt at OpenAI. Groq needs a gpt-oss model such as `openai/gpt-oss-20b`, because the request sets a reasoning effort and a strict JSON schema. The schema allows only the choices that fit the package, and the server still checks the reply against them. Restart after changing a key.
- The trace does not name the provider. Without a key or MODEL_ID there is no call and no trace entry, and the explanation follows fixed signal rules. A failed call takes at most 5 seconds and falls back to the same rules. In both cases `investigation.notFound` says so.
- A "Model explanation" entry with status `success` means a reply arrived. If that reply was empty or not one of our choices, `notFound` still reports the fallback.

- `summary.brief` starts with the same headline and coverage notes as the page. They come from `src/lib/report/outcome.ts`, which every surface uses.

## Verdict order

1. No exact version: incomplete.
2. A matching advisory: known advisory, even with gaps.
3. Advisory coverage that is not full, or an undecidable LOST_TRUSTED_PUBLISHING, NEW_YOUNG_DEPENDENCY or NEW_INSTALL_SCRIPT: incomplete.
4. Score of 40 or more: suspicious. Otherwise below threshold.

Any other gap makes coverage limited and keeps the verdict. With gaps, REVIEW_PREVIOUS becomes AUDIT_BEFORE_MERGE.

## Replay

Replay makes no network call. These exact strings mark it:

| Place | Text |
| --- | --- |
| `checksRun` | `Advisory checks disabled` |
| `checksRun` | `REPLAY cutoff ` followed by that case's UTC time |
| Trace, stage 1 detail | `REPLAY · offline evidence only` |
| Trace, stage 2 detail | `Advisory checks disabled for replay` |

A disabled advisory check never appears in `couldNotCheck`. The report has one `replayCutoff`, the later of the two cases. Sources are listed in `checksRun` as kind, date and URL.

## Reviews and alerts

Read the `X-PhantomSBOM-Review` header of the scan response. `session` means reviews are available for 15 minutes after the scan. `disabled` means hide or disable both features. Replay is always `disabled`. The session is an HttpOnly cookie, so use same-origin fetch.

| Status | `/api/investigate` | `/api/alert/discord` |
| --- | --- | --- |
| 200 | Result | Preview, or approval result |
| 400 | Invalid body, wrong content type or another origin | Same |
| 409 | | Destination changed, or an alert for this package was already accepted |
| 410 | Expired, unknown, or another session | Same, and an already used preview |
| 429 | Five packages reviewed, or budget used | Too many open previews |
| 502 | | Delivery unconfirmed. Never retry automatically |
| 503 | Unavailable on this host, or this attempt failed | Unavailable on this host, or alerts not configured |

- The limit is five packages per scan, including those reviewed during the scan, or fewer if `maxInvestigations` was lower. Repeating a package returns the stored result. After a failed attempt it uses the same slot and what is left of its ten attempts.
- A review that a person asks for reads releases, issues and web results together, then asks the model, and reads the public repository record last. That record adds up to two of the ten attempts, and is left out when none remain. An old address that has moved counts as unavailable. Reviews during a scan skip this step, because the scan looks up archived status itself.
- A package reviewed during the scan returns an empty `events` list, because those events are in the scan trace.
- Production previews return `previewOnly: true`. Do not offer approval. Approval `status` is `disabled` (nothing sent) or `accepted` (taken by the sender). Only tests have a sender, so the live value is always `disabled`. `via` is `discord` or `fake`.
- The preview message holds the ecosystem, package, version and the verdict in words, such as "Suspicious release".
- A preview lasts two minutes and does not name its destination.

## Project summary

POST `{"githubUrl":"https://github.com/owner/repo"}` to /api/about from the page's own origin. The answer is `AboutResponse` in src/lib/schemas/scan.ts. Its `summary` is outside or generated text, so show it as plain text with its `writtenBy` label. 503 means no summary, and the scan is not affected.

## Evidence boundaries

`advisoryCoverage` and `comparisonCoverage` describe different operations. PyPI `repoMetadata.distributions` reports available file types. The installer, platform and hooks remain unknown. A wheel never proves installation. The install check only asks whether a Python release relies more on a source build than the previous one.

`POST /api/about` validates GitHub full_name before using details. A README can stand alone. Cached responses have `cached: true` and no fresh events. Its Exa links must match the GitHub homepage, a README site under the project or owner name, or an address with the exact owner and repository. The links and the investigation’s `issueLeads` and `webReports` are unverified references. `webStatus` distinguishes skipped, unavailable, no_results and leads. A version mention or reassuring language is a headline classification only. Titles stay out of model inputs and risk assessment.

## MCP

/api/mcp speaks MCP over streamable HTTP, without sessions, with the tools `check_package` and `check_manifest`. Both run the scan above, but keep no review session. A scan that fails is a tool error, never a decision.

The [SDK demo](../../../../demo/mcp.mjs) prints structured content. `versionSource` distinguishes registry selection from explicit and lockfile versions. `conditional` identifies an unevaluated condition. Web references omit titles. `installationVerified` and `suggestedVersionVerified` remain false. Review decision, coverage, gaps and `humanReview` together. `unlisted` counts review items beyond the first 50. Use the dashboard for retained entries. `telemetry` belongs to this tool call. A preliminary registry selection read is separate. Release selection failure has no completed scan.

## Limits

1 MiB per input and 5 seconds to read it. 60 seconds per scan. Comparisons stop at 34 seconds and all new calls at 45, so that investigations and a partial report can finish. 8 seconds per direct request, 10 per MCP operation. 48 MiB per npm record, which is trimmed while it arrives, and 4 MiB per PyPI record. 400 combined attempts per scan including retries, discovery, model calls and later investigations. Up to 300 of them are kept for release reviews, 150 releases by default, six at a time. Above 10 exact versions, advisory lookups run in groups of 20 per call, two calls at a time. A group item that fails or is cut short is looked up again alone, and is never reported as clear. 3 simultaneous scans and 12 requests per minute per process. 1,000 MCP attempts, 50 web searches and 25 model explanations per UTC day, reset on restart.

These counters and all review state live in one process. Production enables reviews only with PHANTOM_SINGLE_PROCESS=1. Leave it unset on serverless or multi-instance hosting. A proxy must preserve the Host header.

The old-stack preset is npm only, because a preset holds one manifest. The report says so in `incompleteReasons`.

Run npm test for coverage without keys, and `npm ci` after syncing the lockfile.
