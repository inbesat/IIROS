# Detection evaluation

Twenty current releases, frozen in `versions.json` before the first score, and two offline replays. The rules were fixed beforehand in [PLAN.md](PLAN.md). Five live runs on 2026-12-31 are saved, and none has been replaced or edited.

## Results

| Measure | `initial` | `stabilization` | `postbuild` | `audit-v3` | `python-comparison` |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tested commit | `d068261` | `24fd418` | `7577c5a` | `f36a0d8` | `f50eec0` |
| Comparison releases | 20 | 20 | 20 | 20 | 20 |
| Completed | 11 | 4 | 11 | 14 | 18 |
| Incomplete | 9 | 16 | 9 | 6 | 2 |
| Known advisories | 0 | 0 | 0 | 0 | 0 |
| Flagged, out of completed | 0 of 11 | 0 of 4 | 0 of 11 | 0 of 14 | 0 of 18 |
| Median duration, completed cases | 2,735 ms | 3,576 ms | 3,470 ms | 6,382 ms | 6,524 ms |
| Same result when repeated on the same responses | 20 of 20 | 20 of 20 | 20 of 20 | 20 of 20 | 20 of 20 |

`python-comparison` tested the current detection code. The other four describe older code. All five used the same frozen list, SHA-256 `2cca5d6c…`.

Always read the flagged count with the incomplete count. An incomplete case is not a pass.

### What changed in `python-comparison`

- **All four Python releases now complete.** The install script check asks whether a release adds something new. For Python it now compares how much this release and the previous one rely on building from source. If that did not grow, the release added no new build step.
- **We made this change after seeing the earlier runs.** It was not in the plan. It changes how one check is decided, not a weight, the threshold or the frozen list. The extra completed cases are not independent proof that the check works.
- **It does not read build code.** A package that already builds from source could change that code, and we would not see it. Each Python result still says that the chosen file depends on the environment.

### What changed in `audit-v3`

- **react, vite and @types/node now complete.** Their npm records were over the old 4 MiB limit. The limit is now 48 MiB. TypeScript can be read too, but has fewer than two earlier 7.x releases to compare.
- **All four Python releases stayed incomplete.** We could read their upload proofs. But PyPI cannot tell us which file an installer would pick, so this version left the install check undecided for every Python release.
- **Advisory coverage was full for all 20 releases.**
- **Completed cases took longer.** The runs were hours apart on one laptop, with different load and more data to read. We did not measure the cause.

### Why `stabilization` completed fewer cases

In `stabilization`, the advisory lookup through Produck was unavailable for the first 12 releases, express to @types/node, and worked for the last 8. That turned 7 releases that complete in the other runs into incomplete ones. The other 5 are incomplete in every run.

- npm answered during the same scans, so the network was up.
- The scoring and lookup code did not change between `24fd418` and `7577c5a`, and the last 8 lookups worked within the same run.
- `postbuild` started less than three minutes later. It had full advisory coverage for all 20 releases and the same 20 outcomes as `initial`.

This points to a temporary problem between the app and Produck. The runs did not record an HTTP status, so the cause is unknown. One good run shows that the lookup recovered, not that it cannot happen again.

The medians are not a speed comparison. The `stabilization` one covers only 4 cases, and each run is a single pass on one computer.

### Fixes after `postbuild`

Two transport fixes came later (`d1bcd5e` and `5134c22`), and the later runs include them. The app now reads the HTTP status inside a Produck error, so it can retry a 502, 503 or 504 once. We cannot say whether that would have helped the `stabilization` run. All 100 saved cases give the same verdict, score, signals and gaps when rescored offline with the current code.

| Replay, offline and reported separately | Score | Verdict |
| --- | ---: | --- |
| axios 1.14.1 | 100 | Suspicious release, five signals |
| axios 0.30.4 | 55 | Incomplete. Two signals, but its provenance is not documented |

The replays gave the same result in all five runs.

Outcomes in `python-comparison`:

| Release | Outcome | Reason if incomplete, or gap |
| --- | --- | --- |
| express 5.3.0 | Below threshold | |
| lodash 4.18.1 | Below threshold | |
| zod 4.6.7 | Below threshold | |
| semver 7.8.6 | Below threshold | |
| esbuild 0.28.2 | Below threshold | |
| sharp 0.35.6 | Below threshold | |
| @babel/core 8.1.9 | Below threshold | Source check missing: no gitHead, and GitHub is not connected |
| prettier 3.10.3 | Below threshold | |
| yargs 18.2.1 | Below threshold | |
| uuid 14.0.3 | Below threshold | |
| follow-redirects 1.16.3 | Below threshold | |
| react 19.3.1 | Below threshold | |
| vite 8.4.6 | Below threshold | Source check missing: no gitHead, and GitHub is not connected |
| @types/node 26.6.12 | Below threshold | Same as vite |
| typescript 7.1.2 | Incomplete | Fewer than two earlier 7.x releases |
| commander 15.1.0 | Incomplete | Fewer than two earlier 15.x releases |
| requests 2.34.2 | Below threshold | PyPI shows no source commit or uploader, and the chosen file depends on the environment |
| flask 3.1.3 | Below threshold | Same as requests |
| numpy 2.6.0 | Below threshold | Same as requests |
| pydantic 2.14.4 | Below threshold | Same as requests |

"Below threshold" is not a safety claim. All 18 scored 0.

## Limitations

- **Small sample.** Zero flags in 18 releases does not show a zero false alarm rate. For a random sample of that size, the true rate could still be as high as about 15% (95% bound), and these packages were hand-picked, not random.
- **Little Python evidence.** Four Python releases completed in one run, and none was flagged. That says nothing about how well the scan catches a bad Python release.
- **One rule was barely tested.** None of the 11 releases that completed in `initial` added a dependency, so the young-dependency lookup never ran on them.
- **A known false alarm source did not appear.** LOST_TRUSTED_PUBLISHING would flag the normal axios 0.30.3 release (PLAN.md, section 3). That package is not in this list.
- **GitHub is not connected in Produck.** Source tags, archived status and GitHub advisory details were unavailable. This left a gap in seven completed `python-comparison` cases and changed no verdict.
- **The replays show one incident.** They are reconstructed from later reports and do not measure general accuracy.
- **Durations come from one computer**, with one release per scan.

No weight, threshold, release or saved result changed between runs. What the scanner can read changed in `audit-v3`, and how Python installs are compared changed in `python-comparison`, as described above.

## Commands

Tests for the evaluation itself (`npm test` does not include this folder):

```sh
node --conditions=react-server --experimental-strip-types --test "eval/*.test.ts"
```

Score the saved evidence of all five runs again, offline, and recount with any human reviews. It compares verdict, score, signals, gaps and advisory coverage, writes nothing and exits with 1 on any difference. Add `--run <name>` for one run:

```sh
node --conditions=react-server --experimental-strip-types eval/run.ts --check
```

Run everything live. This takes about two minutes and needs `PRODUCK_API_KEY` in `.env.local`:

```sh
node --conditions=react-server --experimental-strip-types --env-file=.env.local eval/run.ts --label <name> --reason "<why>"
```

A saved run is never replaced. A later run needs a new label and a reason, and is added beside the first.

## Files

- `versions.json`: the 20 frozen versions. `freeze.ts` made it and will not overwrite it.
- `results.json`: each run with its commit, counts, verdicts, signals, gaps and durations.
- `evidence.json`: the release metadata behind each score. Email addresses are replaced with stable labels.

If a release is ever flagged, a person adds an entry to `reviews` in `results.json`: `name`, `reviewer`, `falseAlarm` and `reason`. Until then it counts only as a potential false alarm.
