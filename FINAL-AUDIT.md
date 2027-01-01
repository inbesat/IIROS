# Final audit

## Production stabilization pass, 1 January 2027

On `fix/final-stabilization-iiros`, from `5fa34a9` (which includes PRs 31, 32, 33, 35 and 36). Nothing in this pass is on the deployed site until merged and redeployed.

| Check | Result |
| --- | --- |
| Type check (`npm run typecheck`) | Pass |
| ESLint (`npm run lint`) | Pass (0 errors, 9 pre-existing warnings in `private/`) |
| Main tests (`tests` + `src`) | 590 of 590 (0 skipped) |
| Evaluation tests (`eval/*.test.ts`) | 17 of 17 (0 skipped) |
| Combined automated tests (`{tests,src,eval}/**/*.test.ts`) | 607 of 607 (0 skipped) |
| Rescore of saved evaluation cases (`eval/run.ts --check`) | 100 of 100 (5 runs x 20 frozen releases) |
| Production build (`npm run build`) | Pass |
| Browser tests (`npm run test:ui`, `msedge` channel, 4 workers) | 94 of 95 (1 timeout flake in `intro.spec.ts:5`); `intro.spec.ts` passed 3 of 3 standalone. Runner exited cleanly with no leftover processes on ports 3100/3101 |
| Fresh `npm ci` in isolated directory | Not re-run (no `package.json` or `package-lock.json` changes in this pass) |

| Finding | Status | What changed | Proof |
| --- | --- | --- | --- |
| P0. Managed GitHub routes reported `auth_status: "ready"` (`auth_policy: "managed"`) and returned HTTP 401 (`composio_tool_failed`) on every package (33 tag 401s + 1 issue + 1 release in production `jsdom/jsdom` scan) | VERIFIED | `searchTemplate()` now returns `authPolicy`; `createContext()` serializes unverified auth scopes with a single-flight probe and suppresses subsequent executions for the scan after HTTP 401 (shared across matching `provider:managed` routes, leaving `public` GitHub routes, OSV, and Exa unaffected) or 2 consecutive HTTP 403s on a route. Suppressed calls spend zero execution budget and are tracked honestly in `activity.skippedAuth` | `tests/integration/auth-suppression.test.ts` (16/16), live Produck probe in `produck-check.md` |
| P1. Default Public repository preset used `jsdom/jsdom` (217 entries, 210 calls, 86 incomplete) instead of the smaller demo repo `surikov/webaudiofont` | VERIFIED | Switched `LIVE_REPO_URL` to `https://github.com/surikov/webaudiofont` while keeping full URL input for `jsdom/jsdom` and other repos | `src/lib/agent/presets.ts`, `presets.test.ts`, `phase4.test.ts` |
| P1. Production URL and active docs lagged behind the new Render deployment (`https://iiros-cn8x.onrender.com/`) and merged PRs | VERIFIED | Updated `README.md`, `DEPLOYMENT.md`, `SUBMISSION-CHECKLIST.md`, `demo/write-up.md`, and `produck-check.md` | Live `HEAD /` 200 OK and live MCP `check_package` check |
| P1. Browser runner teardown on Windows | VERIFIED | Clean exit with zero listeners left on ports 3100/3101 after `npm run test:ui` | Port check via `Get-NetTCPConnection` |

Scores, weights, thresholds and verdict rules did not change.

## Final cleanup, 1 January 2027

On `fix/final-cleanup`, from `4650a50`, the merged `main`. Nothing here is on the deployed site until this branch is merged.

| Check | At `4650a50` | Now |
| --- | --- | --- |
| Type check and lint | Pass | Pass |
| Main tests, `npm test` | 555 of 555 | 573 of 573 |
| Evaluation tests | 17 of 17 | 17 of 17 |
| Browser tests, Chromium, normal concurrency | 69 of 69, and 68 of 69 in an outside audit | 95 of 95 |
| The findings and repository tests, three times in a row | Not run | 111 of 111 |
| Production build | Pass | Pass |
| Rescore of saved evaluation cases, offline | 100 of 100 | 100 of 100 |
| All of the above except the three repeats, after `npm ci` in a new folder, without keys | Pass | Pass |

The 100 cases are five runs of the same 20 releases, not 100 releases.

| Finding | Status | What changed | Proof |
| --- | --- | --- | --- |
| A package listed after two GitHub outages lost an answer that the scan already had for its repository | VERIFIED | The scan still asks for nothing new, but goes through the remaining packages and reuses known answers | `tests/integration/archived-status.test.ts` |
| A repository without a supported file ended with one unexplained sentence | VERIFIED | The form names the supported tools and files. The result explains the cause and leads to another repository, the upload or an example | `tests/ui/repository-help.spec.ts` |
| An outage, a refusal, a timeout and a damaged file all gave the same message as an unsupported project | VERIFIED | Each has its own message. GitHub answers 404 for missing and private repositories alike, so those stay together | `tests/integration/repository-problems.test.ts` |
| One browser test covered eight widths, six reports and 80 evidence panels, and ran out of time on a busy computer | VERIFIED | Sixteen independent tests with the same checks. Each panel has to close before the next one opens | `tests/ui/findings.spec.ts` |
| A copy button test failed once in the fresh install, because it pressed a key before the page was ready | VERIFIED | The test waits until the button is enabled. With slowed scripts, the old order fails and the new one passes. The app did not change | `tests/ui/agents.spec.ts` |
| The browser test command was reported to end slowly | Not reproduced | It ended within one second of the last test, with exit code 0 and no server left on its ports | Timed run |
| GitHub answers 401, 403, 404, 429, 502, 503, 504, redirects, empty and malformed records, a missing connection | VERIFIED, no defect found | More cases are tested. None retries more than once or reports a false recovery | `tests/integration/failures.test.ts` |
| Scans, MCP and reports on the deployed site | BLOCKED | The site needs a login, which a person has to enter | HTTP 401 on `/`, `/api/scan` and `/api/mcp` |

Scores, weights, thresholds and verdict rules did not change.

## Submission pass, 1 January 2027

On `fix/submission-final`, merged as pull request 32. It starts from `3a1dd46`. The counts below were true for that pass.

| Check | At `3a1dd46` | Now |
| --- | --- | --- |
| Type check and lint | Pass | Pass |
| Main tests, `npm test` | 537 of 537 | 555 of 555 |
| Evaluation tests | 17 of 17 | 17 of 17 |
| Browser tests, Chromium | 56 of 57 in an outside audit | 69 of 69 |
| Production build | Pass | Pass |
| Rescore of saved evaluation cases, offline | 100 of 100 | 100 of 100 |
| All of the above after `npm ci` in a new folder, without keys | Not run | Pass |

The 100 cases are five runs of the same 20 releases, not 100 releases.

| Finding | Status | What changed | Proof |
| --- | --- | --- | --- |
| P0. A package could need review, have unfinished checks, and the report said "Incomplete: 0" | VERIFIED | Review, no final verdict, unfinished checks, missing extra evidence, finished checks and disabled checks are counted apart, and can overlap | `tests/ui/evidence-gaps.test.ts` |
| P0. "Checks completed" appeared while a GitHub read had failed | VERIFIED | It now says "Core checks completed", and the missing extra evidence is listed next to it, in both views, the receipt, the summary and the MCP reply | The same file, `tests/integration/archived-status.test.ts` |
| P0. Two copy buttons could both say "Copied", and the message never left | VERIFIED | One shared result. The latest click wins, and the message leaves after two seconds | `tests/ui/agents.spec.ts`, run five times in a row |
| P1. A lockfile chosen for its coverage was said to come first in the order | VERIFIED | The reason gives the real cause and the coverage of each file | `lock-choice.test.ts` |
| P1. A declared version that conflicts with the lockfile looked like a second install | VERIFIED | It is marked as declared and not in the lockfile | `lock-choice.test.ts`, `tests/ui/evidence-gaps.test.ts` |
| P1. "Below threshold" also counted packages without any signal | VERIFIED | Two separate counts, with their unit | `tests/ui/evidence-gaps.test.ts`, `tests/ui/widths.spec.ts` |
| P1. Every package repeated a GitHub request that kept failing | VERIFIED | The scan stops after two repositories in a row fail, and says so | `tests/integration/archived-status.test.ts` |
| P2. Main views at 360, 390, 768, 1024, 1280 and 1440 px | VERIFIED | No sideways scrolling | `tests/ui/widths.spec.ts` |
| Scans, MCP and reports on the deployed site | BLOCKED | The site answers, and refuses every page and API route without the login. A person must log in to check the rest | HTTP 401 on `/`, `/api/scan` and `/api/mcp` |

Scores, weights, thresholds and verdict rules did not change. [Live results](traces/README.md) are from a local production build.

## Earlier pass

1 January 2027 in India, on `fix/iisor-final`, merged as pull request 31. It starts from `e70c301`, the merged `main`. Older passes are in this file's Git history. The test counts, results and open items below were true for that pass.

**VERIFIED** means a test, a check or a live run confirmed it in this pass. **BLOCKED** means something outside this repository prevents it. **DEFERRED** means it was left for later on purpose.

## Checks

| Check | At `e70c301` | Now |
| --- | --- | --- |
| Type check and lint | Pass | Pass |
| Main tests, `npm test` | 507 of 507 | 537 of 537 |
| Evaluation tests | 16 of 16 | 17 of 17 |
| Browser tests, Chromium | Not run at this commit | 50 of 50 |
| Production build | Pass | Pass |
| Rescore of saved evaluation cases, offline | 20 of 20, latest run only | 100 of 100, all five runs |

No test was deleted or skipped. Some expected values changed, because the old ones described the defects below, such as "Nothing found" next to a changed publisher.

## Audit findings

| Finding | Status | What changed | Proof |
| --- | --- | --- | --- |
| P0. A report could say nothing was found next to a change below the threshold, or next to gaps | VERIFIED | One set of rules writes every headline, stamp, note and summary: [outcome.ts](src/lib/report/outcome.ts) | `tests/ui/outcome.test.ts`, `tests/integration/outcome.test.ts`, `tests/ui/outcome.spec.ts` |
| P0. The first lockfile won without a reason | VERIFIED | `packageManager` decides, then coverage of the declared packages, then a fixed order. The report names the choice | `lock-choice.test.ts` |
| P1. `dependencies` won over `optionalDependencies` | VERIFIED | An optional entry replaces the other one, as in npm | `lock-choice.test.ts`, `src/lib/parsers/index.test.ts` |
| P1. Packages, releases and entries were counted as one thing | VERIFIED | Each has its own count and label | `tests/ui/outcome.test.ts` |
| P1. The Old npm stack preset looked as if it covered every language | VERIFIED | The report says "Scope: npm dependencies." | `tests/integration/outcome.test.ts` |
| P1. The old product name was still visible in places | VERIFIED | Login prompt, alert text, messages and trace file names say IISOR. Internal identifiers and saved evidence keep the old name | `password.test.ts`, `phase4.test.ts` |
| P1. A failed GitHub read did not say why | VERIFIED | The gap names the cause and the HTTP status | `tests/integration/failures.test.ts` |
| P2. The evaluation check covered one run | VERIFIED | It covers all five, and new runs are included by themselves | `eval/evaluation.test.ts` |
| P2. The label "Notes" broke in the middle in the activity list | VERIFIED | It stays on one line | Checked on screen |

Scores, weights and thresholds did not change. In the axios replay, 1.14.1 still scores 100, and 0.30.4 still scores 55 and is incomplete.

## Live results

| What | Result |
| --- | --- |
| [Old npm stack](traces/iisor-final-stack.json) | Four packages with known advisories, 9.5 seconds |
| [Repository `surikov/webaudiofont`](traces/iisor-final-repository.json) | 18 packages in 20 releases: 3 need review, 5 incomplete, 17.9 seconds |
| [Investigation of lodash 4.17.20](traces/iisor-final-investigation.jsonl) | GitHub issues, Exa and the model answered |
| [`check_package`](demo/iisor-mcp-example.json) and [`check_manifest`](demo/iisor-mcp-manifest.json) | `stop_and_review` and `incomplete` |
| [`check_package` while Produck was down](demo/iisor-mcp-outage.json) | `incomplete`, with the advisory check listed as not done |
| Five widths from 360 to 1440 px, real server | No sideways scrolling and no console error in the landing page, replay, stack and repository reports |

## Still open

| Item | Status |
| --- | --- |
| The GitHub repository record fails with HTTP 502 for every repository, [inside Produck](produck-check.md) | BLOCKED |
| GitHub releases, tags and global advisories need an account connection in Produck | BLOCKED |
| Two of 20 evaluated releases stay incomplete, because they have too few earlier versions | DEFERRED |
| Workspace files are not read without a root lockfile. The report says so | DEFERRED |
| Package contents are never read, so a change inside existing build code is not seen | DEFERRED |
| No live scan has recorded a recovery. Tests cover the behavior | DEFERRED |
| Two Discord pictures show the previous name. Retaking them means turning previews on | DEFERRED |
| Two real email addresses are in old commits of `fixtures/axios-replay.ts`. Decide before the repository goes public | DEFERRED |
| Merge, deployment check, video and submission. See the [submission checklist](SUBMISSION-CHECKLIST.md) | DEFERRED |
