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
5. for a repository, says what the project is, from its README, GitHub and the web

Coding agents can ask too. The app is an MCP server with two tools, `check_package` and `check_manifest`, so an agent can check a package before it installs it. The answer has no outside text that could carry instructions for the agent.

You can open the evidence, ask for a further investigation and preview a Discord message. The preview is where alerts stop today: no sender exists, so nothing is posted.

## How it decides

Seven fixed signals each have a fixed number of points. A total of 40 or more marks a release as suspicious. A published advisory is always reported as a known advisory. If an essential check could not run, the verdict is "Incomplete", not a pass.

The language model has two small jobs. It writes the project summary, which is labelled as AI text. In an investigation, it picks one alternative explanation from a fixed list of those that fit the signals. It never changes a score or a verdict.

## How it uses Produck

The scan starts from a goal, such as "known vulnerabilities for a package version". The server searches Produck for a service that fits, looks up the route, checks our access and the input schema, and then calls it. The goals and the routes it may accept are fixed, so discovery cannot turn into an arbitrary call.

In our [saved live scan](../traces/final-stack.json) of four old npm packages, two services answered through Produck: OSV with the advisories and GitHub with a repository record. The scan made 2 searches, 8 Produck calls and 4 direct npm reads in 8.9 seconds, and found four known advisories. Three GitHub calls failed and no retry recovered one, and the report says so. A [follow-up investigation](../traces/final-investigation.jsonl) also read public GitHub issues.

For a flagged release, the server also searches the web through Exa, another Produck service, and links reports from known security publishers. For a repository, the same service finds pages about the project.

Package registry metadata comes from direct calls to npm and PyPI. The report labels both kinds, so you can see which data came from where. Every scan can be downloaded as a trace.

GitHub tags, releases and global advisories need an account connection in Produck, which we have not made. The report lists them as gaps.

## Why it is more than an advisory lookup

- **One job.** It reviews dependency releases, with seven rules about how packages are published.
- **Evidence first.** Each signal shows its before and after values, and each gap is listed next to them.
- **Honest failures.** A missing check makes a result incomplete. It never counts as a pass.
- **A person decides.** The tool changes nothing in your project. It suggests a step to review.

## Results

We fixed the rules and chose 20 current releases before scoring them, then ran the same set three times on 31 December 2026. There was no tuning, and every run is saved in [eval/results.json](../eval/results.json).

| Run | Completed | Incomplete | Flagged |
| --- | ---: | ---: | ---: |
| `initial` | 11 | 9 | 0 of 11 |
| `stabilization` | 4 | 16 | 0 of 4 |
| `postbuild` | 11 | 9 | 0 of 11 |

The middle run lost its first 12 advisory lookups to a temporary problem reaching the service, so those entries are incomplete. The last run gave the same outcomes as the first, with a median of 3.5 seconds for a completed release.

Nine releases were incomplete in the first and last runs. Four had npm records over the 4 MiB limit we had then. We now read records up to 48 MiB. Four are Python packages. We have since started reading PyPI's upload proofs, which these runs did not use. One had too few earlier versions to compare.

This is a small, hand-picked sample. No flags in 11 releases does not tell us how often normal releases would be flagged.

### Axios replay

**REPLAY:** these results come from an offline reconstruction of one incident, based on later public reports. They are separate from the 20 releases and do not measure accuracy.

| Release | Score | Verdict |
| --- | ---: | --- |
| axios 1.14.1 | 100 | Suspicious release, five signals |
| axios 0.30.4 | 55 | Incomplete, two signals and three gaps |

The advisory check is off in the replay, to show what release metadata alone could have revealed that night. The second release has a score above 40 but stays incomplete, because the available records do not say how it was published.

### Live scans

Our live scans found known advisories. A scan of openclaw checked all 146 readable npm entries in 31 seconds. It found two known advisories and flagged two releases whose publishing had changed, jszip 3.10.2 and music-metadata 12.8.5. The investigations found no report about either, so these may be ordinary changes.

## What is missing

- PyPI does not show who uploaded a release or its source commit. Python releases with only a source archive stay incomplete.
- A web search can miss a report. Finding nothing is not evidence that a release is fine.
- GitHub releases, tags and global advisories need an account connection. Public GitHub reads through Produck are often refused.
- Discord has a preview but no sender.
- Large projects get at most 150 release comparisons, within 60 seconds and 400 calls.
- One rule would flag the normal axios 0.30.3 release. That release was not among the 20.
