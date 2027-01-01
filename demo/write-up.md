# IIROS: project write-up

## The problem

An advisory describes a problem someone has already found and published. A compromised release can be installed before that happens.

On 31 March 2026, two compromised versions of axios were published to npm and later removed. The release metadata had already changed: the publishing method was different, and there was a new dependency only hours old with an install script. IIROS puts changes like these in front of a person before they upgrade.

## What it does

You give it a public repository, a dependency file or a preset. For each exact version, within its limits, it:

1. looks up published advisories in OSV through Produck
2. compares the release with up to 10 earlier versions of the same package
3. shows each change with its evidence, a triage score and a suggested step
4. lists every check that could not run
5. for a repository, says what the project is, from its README, GitHub and the web

Coding agents can ask too. The app is an MCP server with two tools, `check_package` and `check_manifest`, so an agent can check a package before it installs it. The answer gives a decision, scores, advisory IDs, links, gaps and the step a person should take. It leaves out advisory text, README text and web headlines, because those could carry instructions for the agent. [Here is a real reply](submission-mcp-example.json).

You can open the evidence, ask for a further investigation and preview a Discord message. The preview is where alerts stop today: no sender exists, so nothing is posted.

## How it decides

Seven fixed signals each have a fixed number of points. A total of 40 or more marks a release as suspicious. A published advisory is always reported as a known advisory. If an essential check could not run, the verdict is "Incomplete", not a pass.

The language model has two small jobs. It writes the project summary, which is labelled as AI text. In an investigation, it picks one alternative explanation from a fixed list of those that fit the signals. It never changes a score or a verdict.

## How it uses Produck

The scan starts from a goal, such as "known vulnerabilities for a package version". The server searches Produck for a service that fits, looks up the route, checks our access and the input schema, and then calls it. IIROS dynamically discovers and validates available services within an approved set of defensive capabilities. It cannot turn discovery into an arbitrary call.

In our [latest saved scan](../traces/submission-stack.json) of four old npm packages, OSV answered every advisory lookup through Produck, and the scan found known advisories in all four in 11.1 seconds. It made 2 searches, 7 Produck calls and 4 direct npm reads. All three GitHub calls failed, and the report says so.

For a flagged release, the server also searches the web through Exa, another Produck service. It links reports from known security publishers as unverified leads. A headline never counts as evidence and never changes a score. For a repository, the same service finds pages about the project.

Package registry metadata comes from direct calls to npm and PyPI. The report labels both kinds, so you can see which data came from where. Every scan can be downloaded as a trace.

GitHub tags, releases and global advisories depend on Produck's managed GitHub authorization, which has returned `connect_required` or HTTP 401 (`composio_tool_failed`) when unconfigured. After an authorization failure, IIROS suppresses redundant equivalent requests for the rest of that scan, records skipped calls separately from executed ones, and lists the missing evidence as gaps while OSV, Exa and direct registry checks continue normally.

The deployed demo is live at https://iiros-cn8x.onrender.com/ (MCP endpoint: `https://iiros-cn8x.onrender.com/api/mcp`). The default Public repository preset scans `https://github.com/surikov/webaudiofont` (a smaller real public repository), while any supported public GitHub URL (such as `jsdom/jsdom`) can still be pasted into the repository field.

## Why it is more than an advisory lookup

- **One job.** It reviews dependency releases, with seven rules about how packages are published.
- **Evidence first.** Each signal shows its before and after values, and each gap is listed next to them.
- **Honest failures.** A missing check makes a result incomplete. It never counts as a pass. One set of rules writes the headline for the page, the receipt and the agent, so a small change or a gap is never reported as nothing found. A failed GitHub read is listed as missing extra evidence, and does not make a finished advisory lookup look unfinished.
- **Clear limits.** It reads npm and Python files in the repository root. A project it cannot read gets an explanation and a way to continue, never an empty result that looks like a pass. An outage is not described as an unsupported project.
- **A person decides.** The tool changes nothing in your project. It suggests a step to review.

## Results

We fixed the rules and chose 20 current releases before scoring them, then ran the same set five times on 31 December 2026. No weight or threshold changed, and every run is saved in [eval/results.json](../eval/results.json).

| Run | Completed | Incomplete | Flagged |
| --- | ---: | ---: | ---: |
| `initial` | 11 | 9 | 0 of 11 |
| `stabilization` | 4 | 16 | 0 of 4 |
| `postbuild` | 11 | 9 | 0 of 11 |
| `audit-v3` | 14 | 6 | 0 of 14 |
| `python-comparison`, current code | 18 | 2 | 0 of 18 |

The `stabilization` run lost its first 12 advisory lookups to a temporary problem reaching the service, so those entries are incomplete.

In the latest run, all 20 advisory lookups finished. The four Python packages completed for the first time. After seeing the earlier runs, we changed that check to ask whether a release relies more on building from source than the previous one. TypeScript and commander stayed incomplete, with too few earlier versions to compare.

This is a small, hand-picked sample. No flags in 18 releases does not tell us how often normal releases would be flagged.

### Axios replay

**REPLAY:** these results come from an offline reconstruction of one incident, based on later public reports. They are separate from the 20 releases and do not measure accuracy.

| Release | Score | Verdict |
| --- | ---: | --- |
| axios 1.14.1 | 100 | Suspicious release, five signals |
| axios 0.30.4 | 55 | Incomplete, two signals and three gaps |

The advisory check is off in the replay, to show what release metadata alone could have revealed that night. The second release has a score above 40 but stays incomplete, because the available records do not say how it was published.

### Live scans

A [repository scan](../traces/submission-repository.json) of `surikov/webaudiofont` covered 18 npm packages, in 20 releases, in 18 seconds. It found two packages with known advisories and one with a suspicious release, and left five packages incomplete. OSV and Exa answered through Produck. GitHub did not. During our last tests Produck was down for a few minutes, and [the reply from that time](iisor-mcp-outage.json) says "incomplete". A suspicious release is a reason to look, not proof of a compromise.

## What is missing

- PyPI does not show who uploaded a release or its source commit. It also cannot tell us which file an installer would pick. We compare the listed files with the previous release, but we never read build code.
- A web search can miss a report. Finding nothing is not evidence that a release is fine.
- GitHub releases, tags and global advisories need an account connection. The public repository record failed for every repository we tried, [inside Produck](../produck-check.md).
- Discord has a preview but no sender.
- A repository scan uses one lockfile per language and says which. Large projects get at most 150 release comparisons, within 60 seconds and 400 calls.
- One rule would flag the normal axios 0.30.3 release. That release was not among the 20.
