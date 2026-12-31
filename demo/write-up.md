# PhantomSBOM: project write-up

## The problem

An advisory describes a problem someone has already found and published. A compromised release can be installed before that happens.

On 31 March 2026, two compromised versions of axios were published to npm and later removed. The release metadata had already changed: the publishing method was different, and there was a new dependency only hours old with an install script. PhantomSBOM puts changes like these in front of a person before they upgrade.

## What it does

You give it a public repository, a dependency file or a preset. For each exact version, within its limits, it:

1. looks up published advisories in OSV through Produck
2. compares the release with up to 10 earlier versions of the same package
3. shows each change with its evidence, a triage score and a suggested step
4. lists every check that could not run

You can open the evidence, ask for a further investigation and preview a Discord message. The preview is where alerts stop today: no sender exists, so nothing is posted.

## How it decides

Seven fixed signals each have a fixed number of points. A total of 40 or more marks a release as suspicious. A published advisory is always reported as a known advisory. If an essential check could not run, the verdict is "Incomplete", not a pass.

The language model has a small job. It picks one alternative explanation from a fixed list of those that fit the signals. It never changes a score or a verdict.

## How it uses Produck

The server searches Produck for a service that can answer the current question, looks up the route, checks it against our allowlist and then calls it. OSV advisories work this way. Package registry metadata comes from direct calls to npm and PyPI. The report labels both kinds, so you can see which data came from where.

We chose not to connect GitHub in Produck. Tags, releases and issues are therefore unavailable, and the report lists them as gaps.

## Results

We fixed the rules and chose 20 current releases before scoring them, then ran the evaluation once on 31 December 2026. There was no tuning. The numbers come from [eval/results.json](../eval/results.json) and apply to commit `d068261`. Lookup code changed after that commit, so the live results still belong to that commit.

We later rescored the 20 saved releases offline with the code at `c374b1d`, and all 20 gave the same result. This does not recheck live lookups or timings.

**0 flagged out of 11 completed, 9 incomplete.**

| Measure | Result |
| --- | --- |
| Releases | 20 |
| Completed | 11 |
| Flagged | 0 of the 11 completed |
| Incomplete | 9 |
| Known advisories | 0 |
| Median time for a completed release | 2.7 s |
| Same result when rescored on the same responses, during the run | 20 of 20 |

Four of the nine incomplete releases have npm records over our 4 MiB limit. Four are Python packages, where PyPI lacks data we need. One had too few earlier versions to compare.

This is a small, hand-picked sample. No flags in 11 releases does not tell us how often normal releases would be flagged.

### Axios replay

**REPLAY:** these results come from an offline reconstruction of one incident, based on later public reports. They are separate from the 20 releases and do not measure accuracy.

| Release | Score | Verdict |
| --- | ---: | --- |
| axios 1.14.1 | 100 | Suspicious release, five signals |
| axios 0.30.4 | 55 | Incomplete, two signals and three gaps |

The advisory check is off in the replay, to show what release metadata alone could have revealed that night. The second release has a score above 40 but stays incomplete, because the available records do not say how it was published.

### Live scans

Our live scans found known advisories. They did not find a suspicious release.

## What is missing

- Python releases stay incomplete unless an advisory matches.
- npm records over 4 MiB are not read.
- GitHub evidence is unavailable while GitHub is not connected.
- Discord has a preview but no sender.
- Large projects are only partly checked, within 45 seconds and 80 calls.
- One rule would flag the normal axios 0.30.3 release. That release was not among the 20.
