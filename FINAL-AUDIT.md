# Final audit

Final pass, 1 January 2027 in India, on `fix/iisor-final`. It starts from `e70c301`, the merged `main`. Earlier passes are in this file's Git history.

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
