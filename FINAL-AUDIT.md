# Final audit

Work on `fix/final-stabilization`, 31 December 2026, from `7577c5a` to `52203a1` plus the documentation commits after it. Nothing has been pushed, deployed or submitted.

**VERIFIED** means a test, a check or a live run confirmed it in this audit. **BLOCKED** means something outside this repository prevents it. **DEFERRED** means it was left for later on purpose.

## Checks

| Check | At `7577c5a` | Final code |
| --- | --- | --- |
| Type check and lint | Pass | Pass |
| Main tests | 360 of 360 | 365 of 365 |
| Evaluation tests | 16 of 16 | 16 of 16 |
| Browser tests, Chromium | 31 of 31 | 31 of 31 |
| Production build | Pass | Pass |
| Rescore of the latest evaluation run | 20 of 20 the same | 20 of 20 the same |

All three evaluation runs also rescore the same, and the frozen version list is unchanged.

## Defects found and fixed

| Defect | Effect | Fix |
| --- | --- | --- |
| One failed Produck read closed the session that other reads were using | One bad repository lookup could make its neighbours fail too | `d1bcd5e`, two regression tests |
| Produck marks an upstream HTTP error as a tool error, and the app dropped the status inside it | A 403 looked like a general failure, and a 503 was never retried | `5134c22`, one regression test |
| The report called the previous release "Last release" | It could be read as the newest release | `52203a1` |
| Gap messages repeated "unavailable" | Harder to read | `52203a1` |

We did not prove that the first defect caused the failed lookups in the `stabilization` evaluation run. The saved results do not record a cause.

## Earlier fixes, checked against code and tests

| # | Item | Status | Evidence |
| ---: | --- | --- | --- |
| 1 | Repository identity, automatic lookup | VERIFIED | `src/lib/agent/repository.ts`, `archived-status.test.ts` |
| 2 | Repository identity, manual investigation | VERIFIED | "an unknown or renamed repository is a gap, never evidence" |
| 3 | Python conditions are kept | VERIFIED | "a pinned requirement with a marker keeps its advisory check" |
| 4 | Private index and `--no-index` | VERIFIED | "--no-index sends no package name anywhere" |
| 5 | Unreadable manifests stay visible | VERIFIED | "a repository scan reports files it could not read" |
| 6 | Publisher email privacy | VERIFIED | "publisher addresses stay out of complete and partial SSE" and the live scan |
| 7 | No sensitive data in public responses | VERIFIED | Same tests, a trace scan and a secret scan |
| 8 | Successful services counted correctly | VERIFIED | "telemetry lists only services with a successful call" |
| 9 | Direct and Produck calls kept apart | VERIFIED | `tests/ui/activity.test.ts` and the traces |
| 10 | Recovery reported honestly | VERIFIED | "only a successful retry after a transient error counts as recovery" |
| 11 | Investigation call limits | VERIFIED | `audit-fixes.test.ts`, "offline mode blocks all IO and live call budget is finite" |
| 12 | Replay stays offline | VERIFIED | The same test, and `traces/replay-axios.json` |
| 13 | Repository activity is context only | VERIFIED | "an investigation also reads the public repository record" |
| 14 | Upgrade suggestions are conditional | VERIFIED | `src/lib/parsers/diff-generator.ts`, `phase4.test.ts`, screenshots |
| 15 | Discord is preview only | VERIFIED | "no production delivery adapter", and no send button in the live app |
| 16 | Session expiry and cancellation | VERIFIED | `follow-up.spec.ts`, `transport.test.ts` |
| 17 | Responsive layout | VERIFIED | Six widths from 375 to 1920 px without sideways scrolling, plus the browser tests |
| 18 | Accurate evaluation reports | VERIFIED | All three runs recomputed from their saved evidence |

Test files without a path are in `tests/integration` or `tests/ui`.

## Evidence and privacy

- **VERIFIED:** every JSON and JSONL trace matches the current schema, and its totals match its own events. The tests enforce the totals.
- **VERIFIED:** no email address or credential pattern in the traces. The two secrets configured locally do not appear in 145 files or in the Git history.
- **VERIFIED:** `final-stack.json`, `final-investigation.jsonl` and all evaluation results are unchanged. The first set of captures is kept in `ebb5004`.
- **VERIFIED:** all nine screenshots were reviewed. Eight come from the final code with a live scan, and the replay image is offline.

## Still open

| Item | Status |
| --- | --- |
| Public GitHub reads through Produck returned HTTP 403 in the last captures. The reason is unknown. They worked in `final-stack.json` | BLOCKED |
| GitHub releases, tags and global advisories need an account connection in Produck | BLOCKED |
| The cause of the 12 failed advisory lookups in the `stabilization` run is unknown. The next run had none, which does not prove it is fixed for good | DEFERRED |
| No live scan has recorded a recovery. The behaviour is covered by tests only | DEFERRED |
| Nine of 20 evaluated releases stay incomplete because of data limits | DEFERRED |
| Two real email addresses are in old commits of `fixtures/axios-replay.ts`. Someone must decide before the repository goes public | DEFERRED |
| Public deployment, video and submission. See the [submission checklist](SUBMISSION-CHECKLIST.md) | DEFERRED |
