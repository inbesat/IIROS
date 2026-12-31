# Final audit

Third audit pass, 31 December 2026, on `fix/final-audit-v3`. It starts from `df3a46b`, the merged `main`. A short follow-up on the same day changed how Python releases are compared and which project links are accepted. An earlier pass is in this file's Git history.

**VERIFIED** means a test, a check or a live run confirmed it in this pass. **IMPLEMENTED BUT UNVERIFIED** means the code is there and we could not confirm it. **BLOCKED** means something outside this repository prevents it. **DEFERRED** means it was left for later on purpose.

## Checks

| Check | At `df3a46b` | Current code |
| --- | --- | --- |
| Type check and lint | Pass | Pass |
| Main tests | 446 of 446 | 490 of 490 |
| Evaluation tests | 16 of 16 | 16 of 16 |
| Browser tests, Chromium | 36 of 36 | 37 of 37 |
| Production build | Pass | Pass |
| Rescore of saved evaluation cases, offline | 20 of 20, latest run | 100 of 100, all five runs |

No test was deleted or skipped. Six existing test files changed some expected values, because the old values described the defects below. For example, a search result with a reassuring title is no longer listed as a concern.

## Audit findings

| Finding | Status | What changed | Proof |
| --- | --- | --- | --- |
| P0. A project summary could show another repository's facts | VERIFIED | The GitHub owner and name must match before any detail is used or sent to the model | `about.test.ts`, "a different or missing owner/repo never enters facts or the prompt" |
| P0. A reassuring headline counted as a concern | VERIFIED | Web results are unverified leads with a scope and tone, outside the evidence lists | `web-evidence.test.ts`, "reassuring, package-only and different version reports remain leads outside the assessment" |
| P0. Python requirements disappeared when two files existed | VERIFIED | Different conditions and conflicting versions stay as separate entries with a reason | `reconcile.test.ts`, "a lock marker and a different requirement marker survive as separate declarations" |
| P0. An empty or old lockfile hid dependencies | VERIFIED | The root manifest is always read next to the lockfile, and missing entries are shown | `reconcile.test.ts`, "an empty lockfile leaves all direct declarations visible with a gap" |
| P1. The latest version lookup accepted another package | VERIFIED | The returned name must match, and a mismatch returns an error, never a decision | `agent-tools.test.ts`, "the SDK returns structured unavailability…" |
| P1. MCP answers lost context | VERIFIED | They now have conditions, version source, separate coverage values, web lead scope and unverified upgrade flags | `agent-tools.test.ts` and the [saved reply](demo/latest-mcp-example.json) |
| P1. MCP answers stop at 50 entries | VERIFIED | `unlisted` and `truncation` say how many are left and point to the dashboard. There is no paging through MCP | `agent-tools.test.ts` |
| P1. A wheel counted as "no install script" | VERIFIED | Install behavior stays unknown. A release is compared with the previous one on whether it relies more on a source build | `registry/index.test.ts`, "a Python release is compared with the previous one on how much it relies on a source build" |
| P1. The evaluation was older than the code | VERIFIED | Fourth run on `f36a0d8` and a fifth on `f50eec0`, saved next to the other three | [eval/README.md](eval/README.md) |
| P1. No recent live evidence | VERIFIED | New scan, investigation, summary, repository and MCP captures | [traces/README.md](traces/README.md) |
| P1. The write-up described an openclaw scan with no saved trace | VERIFIED | Claim removed. The saved `webaudiofont` scan replaces it | [demo/write-up.md](demo/write-up.md) |
| P1. Outdated documents, and no MCP in the demo | VERIFIED | Documents updated, and the demo opens with a coding agent. All local links resolve | [demo/shot-list.md](demo/shot-list.md) |
| P2. Each kind of data has an expected provider | DEFERRED | We kept the fixed list on purpose, because it stops arbitrary calls. The documents say so | [README](README.md#where-produck-runs) |

## Also fixed

| Defect | Commit |
| --- | --- |
| A retried web search was not counted against the daily limit of 50 | `cef30a5` |
| A search result with a missing or odd body could break the reading template | `dab5779` |
| Conflicting names or versions inside a registry record were accepted | `ff54a8b` |
| Two long Python conditions could merge into one | `ff54a8b` |
| Extra Pipfile groups were ignored | `ff54a8b` |
| A cached project summary repeated old calls as if they were new | `dab5779` |
| Every Python release without a known advisory was incomplete | `9ebdb0c` |
| A project's own website was left out of its links | `f50eec0` |

## Live results

From a local production build at `f36a0d8`. One request is one scan, so none of these share an ID.

| What | Result |
| --- | --- |
| `check_package`, lodash 4.17.20 | `stop_and_review`. OSV answered, GitHub failed twice |
| `check_manifest`, a range with a condition | `incomplete`, with no outside call |
| Old npm stack | Four packages with known advisories, 8.6 seconds |
| Repository `surikov/webaudiofont` | 20 packages: four with known advisories, one suspicious, five incomplete |
| Project summary and investigation | Exa and the model answered |
| Six window sizes from 375 to 1920 px | No sideways scrolling in the scanner, findings, investigation, preview or repository view |

## Evidence and privacy

- **VERIFIED:** every trace matches the schema, and its totals match its own events. Both MCP replies match the published output schema.
- **VERIFIED:** no real email address in the published data, and the two secrets configured locally are in no tracked file and not in the Git history.
- **VERIFIED:** all ten screenshots were viewed. The replay image is offline.
- **VERIFIED:** earlier traces and evaluation runs are unchanged.

## Still open

| Item | Status |
| --- | --- |
| Public repository records from GitHub failed through Produck in every new capture, mostly with HTTP 502. Issues sometimes work | BLOCKED |
| GitHub releases, tags and global advisories need an account connection in Produck | BLOCKED |
| Two of 20 evaluated releases stay incomplete, because they have too few earlier versions | DEFERRED |
| A change inside a Python package's existing build code is not seen, because we never read package contents | DEFERRED |
| Declarations with complex version ranges next to a lockfile are listed as uncertain, even if the lockfile satisfies them | DEFERRED |
| No live scan has recorded a recovery. Tests cover the behavior | DEFERRED |
| Two real email addresses are in old commits of `fixtures/axios-replay.ts`. Someone must decide before the repository goes public | DEFERRED |
| The deployed site was not checked in this pass, and it does not have this branch | IMPLEMENTED BUT UNVERIFIED |
| Push, merge, deployment check, video and submission. See the [submission checklist](SUBMISSION-CHECKLIST.md) | DEFERRED |
