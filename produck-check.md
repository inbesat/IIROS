# Phase 1 · Produck probe

## Live stabilization probe, 1 January 2027 (managed GitHub routes)

A single read-only discovery check plus one execution call against Produck using `PRODUCK_API_KEY` from `.env.local` (no secrets printed):

| Route | `auth_status` | `auth_policy` | Execution result |
| --- | --- | --- | --- |
| `github:get:/repos/{owner}/{repo}/tags` | `ready` | `managed` | HTTP 401 (`composio_tool_failed`), 1,113 ms |
| `github:get:/repos/{owner}/{repo}/releases` | `ready` | `managed` | Discovery only |
| `github:get:/repos/{owner}/{repo}/issues` | `ready` | `managed` | Discovery only |
| `github:get:/repos/{owner}/{repo}` | `ready` | `public` | Discovery only |

Produck previously reported `tags`, `releases`, and `issues` as `connect_required`, and now reports `auth_status: "ready"` with `auth_policy: "managed"`. Because IIROS only blocked `connect_required`, scans attempted those managed routes and hit HTTP 401 on each package (33 tag 401s + 1 issue 401 + 1 release 401 observed on `jsdom/jsdom` in production).

IIROS now captures `authPolicy` during discovery, serializes unverified auth scopes with a single-flight probe, and suppresses subsequent calls for the rest of the scan after HTTP 401 (sharing suppression across routes with the same `provider:managed` policy while leaving `public` GitHub routes, OSV, and Exa unaffected). Suppressed calls spend zero execution budget and are counted honestly under `activity.skippedAuth`.

A single live production MCP call (`check_package` for npm `lodash` `4.17.20`) on `https://iiros-cn8x.onrender.com/api/mcp` returned `stop_and_review`, score `25`, 4 advisories (`advisoryCoverage: "full"`, `comparisonCoverage: "full"`), `humanReview: "stop_before_install"`, `notChecked: ["REPOSITORY_IDENTITY_OR_STATUS"]`, and `osv` HTTP 200 in 11 s.

---

2026-12-30 UTC · P1 backend · `feat/backend` · planning commit `b22c677` · team 1.2

**Advisory lookup worked through Produck.** OSV returned four records for npm lodash 4.17.20. **Independent evidence access was partial.** Hacker News returned a public story by ID. This tests retrieval only. No package-specific discussion was established.

## Authenticated run

Node 24.14.1 loaded PRODUCK_API_KEY from ignored .env.local (available=true). Streamable HTTP initialization and tools/list at https://agentic.tryproduck.com/mcp took 882 ms. Both search and execute were advertised. All timings below are individual wall-clock measurements from one script run, including network overhead.

| Produck route or catalog check | Search and schema (ms) | Provider access | Execution (ms) | Result or sanitized blocker |
| --- | ---: | --- | ---: | --- |
| `osv:post:/v1/query` | 669 | public | 559 | HTTP 200, four records |
| `github:get:/repos/{owner}/{repo}/tags` | 622 | connect_required | — | Discovered only |
| `github:get:/repos/{owner}/{repo}/releases` | 701 | connect_required | — | Discovered only |
| `github:get:/advisories` | 695 | connect_required | — | Reviewed and malware filters both untested |
| `hackernews:get:/item/{id}.json` | 513 | public | 492 | HTTP 200, item 8863 matched |
| `discord:post:/channels/{channel_id}/messages` | 896 | connect_required | — | Discovery only, no send |
| `exa:post:/search` | 2746 | instant | — | Discovery only |
| `tavily:post:/search` | 2429 | instant | — | Discovery only |
| Service IDs containing npm or pypi | 417 | Unknown | — | Zero matches in catalog |

A dash means no provider call. No execution errors occurred in this run. Earlier, unauthenticated tools/list returned HTTP 401 (timing unavailable). The [Produck quickstart](https://agentic.tryproduck.com/quickstart) returned HTTP 200 in 818 ms. Authenticated tool descriptions confirmed produck.search(query, {provider}), getRoute and call. The script checks exact routes and input fields and limits execution to fixed public samples on public or ready routes.

- OSV returned a body.vulns array. The first record included id, summary, aliases, severity, affected and references, including a fixed event under affected[].ranges[].events[]. No next_page_token was returned. Pagination and coverage across all records remain untested.
- Hacker News returned id, type, time, title and url. Four candidates in the scripted search had no keyword-search path. A broader discovery check also found only feeds, updates and item lookup. Keyword support remains unverified. Never treat a missing search route as evidence that no discussion exists.
- The search providers reported instant access. No separate provider credentials were supplied. Search execution, billing and result quality remain unverified. Discord was inspected only.
- GitHub requires an account connection in Produck. P1 can rerun after the account owner connects GitHub. Preserve unknown coverage for tags, releases and global advisories until then.

## Direct public registry reads

| GET route | Time | Result |
| --- | ---: | --- |
| https://registry.npmjs.org/lodash/4.17.20 | 406 ms | HTTP 200, version matched |
| https://pypi.org/pypi/requests/2.32.3/json | 333 ms | HTTP 200, version matched |

Both reads used public JSON metadata without credentials. No package archive, installation, scanned code or provider response text was used as executable input.

## Reproduce and hand off

Run from the clone root with the server key in ignored .env.local. No dependency install is needed.

```powershell
node --check scripts/probe-produck.ts
node --env-file=.env.local scripts/probe-produck.ts
```

Both commands passed. Exit zero includes discovery-only and connection-required results. Inspect individual rows before claiming coverage.

P2 can use the observed OSV shape and direct registry metadata as implementation guidance. P3 should show unavailable checks explicitly and distinguish direct calls from Produck. No schema or shared contract changed. Phase 2 requires the separate baseline prompt. P2 and P3 implementation waits for the merged baseline and its commit hash.

## Live check, 1 January 2027 at 00:25 UTC

From a local production build of `fix/submission-final`. These are the newest results.

| Service | Result | Evidence |
| --- | --- | --- |
| Produck search | Worked | [Scan](traces/submission-stack.json) |
| OSV | Every lookup answered, for 4 releases and then for 20 | [Repository scan](traces/submission-repository.json) |
| Exa | Answered in the investigation and the repository scan | [Investigation](traces/submission-investigation.jsonl) |
| GitHub issues | HTTP 200 in the investigation, HTTP 301 in the repository scan | The same two files |
| GitHub repository record | HTTP 502, or no answer within five seconds | The same files |
| GitHub releases and tags | Need an account connection, which we have not made | Listed as gaps |
| MCP server of this app | Both tools answered | [Package](demo/submission-mcp-example.json), [manifest](demo/submission-mcp-manifest.json) |

The scan now stops asking for repository records after two repositories in a row fail. The remaining packages say "GitHub repository not checked". No scan recorded a recovery.

## Live check, 31 December 2026 at 22:02 UTC

This is 1 January 2027 in India. From a local production build of `fix/iisor-final`. This is an older record.

| Service | Result | Evidence |
| --- | --- | --- |
| Produck search | Worked, except during the outage below | [Scan](traces/iisor-final-stack.json) |
| OSV | Every lookup answered, for 4 releases and then for 20 | [Repository scan](traces/iisor-final-repository.json) |
| Exa | Answered in the investigation and the repository scan | [Investigation](traces/iisor-final-investigation.jsonl) |
| GitHub issues | HTTP 200 in the investigation, but one read was redirected and failed in the repository scan | The same two files |
| GitHub repository record | HTTP 502 every time | Next section |
| GitHub releases and tags | Need an account connection, which we have not made | Listed as gaps |
| MCP server of this app | Both tools answered | [Package](demo/iisor-mcp-example.json), [manifest](demo/iisor-mcp-manifest.json) |

**An outage.** Around 22:05 UTC Produck itself was down for a few minutes. Its MCP address and its home page returned HTTP 504 with an error page. An MCP check of lodash made in that time [says "incomplete"](demo/iisor-mcp-outage.json) and lists the advisory check as not done. The same check worked once Produck was back. No scan here recorded a recovery.

## GitHub repository record, 1 January 2027

We called the approved route `github:get:/repos/{owner}/{repo}` directly, once each, with read-only requests.

| Request | Result |
| --- | --- |
| Route lookup | `auth_status` ready, `auth_policy` public, no learned quirks |
| `lodash/lodash`, `axios/axios`, `substack/minimist`, `minimistjs/minimist` | HTTP 502 with the body `{"error":"composio_tool_failed"}` for each |
| A repository that does not exist | The same HTTP 502, where GitHub itself would answer 404 |
| `github:get:/repos/{owner}/{repo}/issues` for lodash | HTTP 200, in the same session |

The failure is inside Produck for this one route. It is not a missing connection, a rejected key, a rate limit or a wrong path in our request, and the answer arrives in under 3 seconds, so it is not a timeout. A retry gets the same answer. We cannot fix it here. Archived status therefore stays unknown, and the gap reads "GitHub repository unavailable (provider error, HTTP 502)".

## Live check, 2026-12-31 at 15:07 UTC

From a local production build at `f36a0d8`. This is an older record, like the sections above and below.

| Service through Produck | Result | Evidence |
| --- | --- | --- |
| OSV advisories | Answered every lookup, one at a time and in a batch of 20 | [latest-live-scan.json](traces/latest-live-scan.json), [latest-repository.json](traces/latest-repository.json) |
| Exa web search | Answered in an investigation, a repository scan and a project summary | [latest-investigation.jsonl](traces/latest-investigation.jsonl), [latest-project-summary.jsonl](traces/latest-project-summary.jsonl) |
| GitHub public issues | HTTP 200 for lodash, HTTP 301 for another project | The investigation and repository files |
| GitHub public repository record | Failed every time, mostly with HTTP 502. The one retry failed too | All four files |
| GitHub releases, tags and global advisories | Found, but need an account connection | The investigation and repository files |

Direct calls to npm, raw.githubusercontent.com and the model provider also worked. They are not Produck calls. No live scan has recorded a recovery.

## Update, 2026-12-31: what the finished app uses

The probe above is the Phase 1 record and is unchanged. This is what later live scans and investigations showed.

| Service through Produck | State | Evidence |
| --- | --- | --- |
| OSV advisories | Executed | [final-stack.json](traces/final-stack.json), four of four calls with HTTP 200 |
| GitHub public repository record | Executed, not reliable | One HTTP 200, one 301 redirect and two failures in the same file |
| GitHub public issues | Executed | [final-investigation.jsonl](traces/final-investigation.jsonl), HTTP 200 |
| GitHub releases, tags and global advisories | Discovered, refused | Need a GitHub account connected in Produck |
| Hacker News | Executed once by the probe | The app never calls it |
| Exa web search | Executed | HTTP 200 in live investigations and project summaries. The cost in credits is not known |
| Tavily, Discord | Discovered by the probe | Never called |

About twenty minutes after those files were saved, every public GitHub read through Produck returned HTTP 403, including in a new session. Produck did not give a reason. OSV kept working. Plan the demo as if GitHub may be unavailable.

Produck marks an upstream HTTP error as a tool error, but its envelope still has the status. The app reads it since commit `5134c22`. One 502, 503 or 504 is retried, a 422 is retried with a smaller page, and a 401 or 403 is reported as denied. No recovery has happened in a live scan so far.
