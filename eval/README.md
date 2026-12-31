# Detection evaluation

Tested commit: `d068261` (merged `main`). Run on 2026-12-31. The detection code was unchanged from that commit.
The rules were fixed beforehand in [PLAN.md](PLAN.md), and the exact versions were saved in `versions.json` before the first score.

## Results

| Measure | Result |
| --- | --- |
| Comparison releases | 20 |
| Completed | 11 |
| Incomplete | 9 |
| Known advisories | 0 |
| Potential false alarms | 0 of 11 completed (0 of all 20) |
| Confirmed false alarms | 0. Nothing was flagged, so there was nothing to review |
| Median duration, completed cases | 2.7 s (11 cases) |
| Same result when repeated on the same responses | 20 of 20 |

| Replay, offline and reported separately | Score | Verdict |
| --- | ---: | --- |
| axios 1.14.1 | 100 | Suspicious release, five signals |
| axios 0.30.4 | 55 | Incomplete. Two signals, but its provenance is not documented |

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
| react 19.3.1 | Incomplete | npm record over 4 MiB |
| typescript 7.1.2 | Incomplete | npm record over 4 MiB |
| vite 8.4.6 | Incomplete | npm record over 4 MiB |
| @types/node 26.6.12 | Incomplete | npm record over 4 MiB |
| commander 15.1.0 | Incomplete | Only one earlier 15.x release |
| requests 2.34.2 | Incomplete | PyPI lacks provenance and install script data |
| flask 3.1.3 | Incomplete | Same |
| numpy 2.6.0 | Incomplete | Same, and dependency lists could not be compared |
| pydantic 2.14.4 | Incomplete | Same |

"Below threshold" is not a safety claim. All 11 scored 0.

## Limitations

- **Small sample.** Zero flags in 11 releases does not show a zero false alarm rate. For a random sample of that size, the true rate could still be as high as about 24% (95% bound), and these packages were hand-picked, not random.
- **No Python result.** All four PyPI cases are incomplete, and will stay so with PyPI's current data.
- **One rule was barely tested.** None of the 11 completed releases added a dependency, so the young-dependency lookup never ran on them.
- **A known false alarm source did not appear.** LOST_TRUSTED_PUBLISHING would flag the normal axios 0.30.3 release (PLAN.md, section 3). That package is not in this list.
- **GitHub is not connected in Produck.** Source tags, archived status and GitHub advisory details were unavailable. This left a gap in one completed case and changed no verdict.
- **The replays show one incident.** They are reconstructed from later reports and do not measure general accuracy.
- **Durations come from one run on one computer**, with one release per scan.

There has been no tuning. The first run is the only run.

## Commands

Tests for the evaluation itself (`npm test` does not include this folder yet):

```sh
node --conditions=react-server --experimental-strip-types --test "eval/*.test.ts"
```

Score the saved evidence again, offline, and recount with any human reviews:

```sh
node --conditions=react-server --experimental-strip-types eval/run.ts --check
```

Run everything live. This takes about a minute and needs `PRODUCK_API_KEY` in `.env.local`:

```sh
node --conditions=react-server --experimental-strip-types --env-file=.env.local eval/run.ts --label <name> --reason "<why>"
```

A saved run is never replaced. A later run needs a new label and a reason, and is added beside the first.

## Files

- `versions.json`: the 20 frozen versions. `freeze.ts` made it and will not overwrite it.
- `results.json`: each run with its commit, counts, verdicts, signals, gaps and durations.
- `evidence.json`: the release metadata behind each score. Email addresses are replaced with stable labels.

If a release is ever flagged, a person adds an entry to `reviews` in `results.json`: `name`, `reviewer`, `falseAlarm` and `reason`. Until then it counts only as a potential false alarm.
