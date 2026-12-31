# PhantomSBOM

**See what changed in a dependency release before you upgrade.**

An advisory describes a problem someone has already found. A compromised release can be installed before that happens. On 31 March 2026, two compromised axios versions were published to npm and later removed. Their release metadata had already changed: a different publishing method, and a new dependency only hours old with an install script.

PhantomSBOM reviews npm and Python releases for changes like these. It looks up published advisories through [Produck](https://agentic.tryproduck.com), compares each release with earlier ones, and shows the evidence next to a list of what it could not check.

![Report for the Old npm stack preset: four packages need review](demo/screenshots/desktop-findings.png)

It gives you a reason to look at a release. It does not decide whether a release can be trusted.

- **Input:** a public GitHub repository, an uploaded or pasted dependency file, or a preset. For npm packages: `package.json`, `package-lock.json`, `yarn.lock` or `pnpm-lock.yaml`. For Python: `requirements.txt`, `uv.lock`, `poetry.lock` or `Pipfile.lock`.
- **For coding agents:** an [MCP server](#use-it-from-a-coding-agent), so an agent can ask about a package before it installs it.
- **Output:** a report with verdicts, signals, gaps, a suggested next step and a trace of every outside call.
- **Metadata only.** It does not download package archives, install dependencies or run scanned code.

| Live agent activity | Offline axios replay |
| --- | --- |
| ![Produck search and call entries during a live scan](demo/screenshots/progress.png) | ![REPLAY evidence for axios 1.14.1, with before and after values](demo/screenshots/replay.png) |
| **Follow-up investigation** | **On a phone** |
| ![Investigation result with gaps, reason for stopping and next step](demo/screenshots/desktop-investigation.png) | ![Findings on a phone](demo/screenshots/phone-findings.png) |

More detail: [project write-up](demo/write-up.md), [evaluation](eval/README.md), [scan API](src/app/api/scan/README.md), [trace examples](traces/README.md), [final audit](FINAL-AUDIT.md).

## Setup

You need Node.js 22.15 or newer.

```sh
git clone https://github.com/inbesat/Phantom-.git
cd Phantom-
npm ci
npm run dev
```

Open http://localhost:3000. The sample reports and the axios replay work without any key.

For live advisory lookups, copy `.env.example` to `.env.local`, fill in the values you need and restart the server. `.env.local` is ignored by Git. Keep it that way.

### Environment variables

All of these are read on the server only.

| Name | Needed for | Without it |
| --- | --- | --- |
| `PRODUCK_API_KEY` | Advisory lookups and every other Produck call | Registry reads still run, but every entry is incomplete |
| `MODEL_ID` | Model explanations and project summaries, together with one key below | Explanations follow fixed rules, and "About this project" shows the GitHub description |
| `GROQ_API_KEY` | Groq as the model provider. Needs a gpt-oss model such as `openai/gpt-oss-20b` | OpenAI is used if its key is set |
| `OPENAI_API_KEY` | OpenAI as the model provider. Ignored when a Groq key is set | Explanations follow fixed rules |
| `PHANTOM_SINGLE_PROCESS` | Set to `1` in production to allow follow-up investigations and alert previews. Use it only when one long-lived process serves every request | Both features are off in production |
| `ALERTS_ENABLED` | Set to `true` for Discord previews | No previews |
| `DEMO_PASSWORD` | HTTP Basic login as `demo` on pages and APIs | Open access |

Discord is preview only. Production has no sender and offers no approval button.

### Production build

```sh
npm run build
npm start
```

Follow-up investigations need `PHANTOM_SINGLE_PROCESS=1` in a production build. `npm run dev` turns them on by itself.

### Checks

```sh
npm run lint
npm run typecheck
npm test
npx playwright install chromium
npm run test:ui
```

`npm run test:ui` builds the app and tests it in a browser with all keys blanked. The Playwright install is needed once. The evaluation has its own commands in [eval/README.md](eval/README.md).

<!-- P1-DEPLOYMENT-NOTES: start -->
## Deployment

The team has deployed the app on Render. It redeploys when `main` changes, and its address is not published here. [DEPLOYMENT.md](DEPLOYMENT.md) covers what the host must provide, the settings, checks, spending limits and how to roll back.
<!-- P1-DEPLOYMENT-NOTES: end -->

## Use it from a coding agent

The app is also an MCP server, at `/api/mcp`. For Claude Code, against a local server:

```sh
claude mcp add --transport http phantomsbom http://localhost:3000/api/mcp
```

With `DEMO_PASSWORD` set, add `--header "Authorization: Basic <base64 of demo:password>"`.

| Tool | Input | Answer |
| --- | --- | --- |
| `check_package` | npm or PyPI, a name and optionally an exact version. Without one it checks the latest | One decision for that release |
| `check_manifest` | The text of a supported dependency file | Packages that need review or are incomplete, and counts |

The decision is `stop_and_review`, `incomplete` or `no_alert`. The answer holds IDs, numbers and links, but no text from registries, advisories or web pages, because an agent might follow instructions hidden in it. Each call runs the same scan as the page and counts toward the same limits. In our tests one package took about 4 seconds.

## How a scan works

1. **Manifest.** Read the entries and their exact versions. A repository is read at its default branch, in the root folder only. A lockfile is used before the file it was made from, in this order: `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, then `package.json`. For Python the first of `uv.lock`, `poetry.lock` and `Pipfile.lock` is read, and `requirements.txt` adds only what that lockfile does not cover.
2. **Advisories.** Ask Produck about each exact version. Above 10 versions, one Produck call looks up 20 of them inside its sandbox and returns only the fields we use, so 500 entries need about 25 calls.
3. **Release metadata.** Compare up to 150 releases, six at a time, with up to 10 earlier stable versions on the same major line. For Python, this includes PyPI's upload proofs.
4. **Investigation.** For suspicious releases, look for GitHub releases, GitHub issues and reports on the web. You can also ask for this from the evidence panel.
5. **Report.** Show verdicts, signals, gaps and the calls made.

In a test on 31 December 2026, all 146 readable npm entries of [openclaw](https://github.com/openclaw/openclaw) got both checks in 31 seconds.

### About this project

For a repository, the page also says what the project is. The server reads its README and GitHub details, searches the web for it, and asks the model for a summary of at most 80 words. This is labelled as AI text and never reaches a verdict or the trace. Without a model, the page shows the GitHub description.

### Web evidence

The web search runs through Produck with Exa. It keeps up to three results from a [fixed list of security publishers](src/lib/agent/web.ts), and only if the title names the package and a security concern. They are links to read. They never change a score or a verdict. A package is searched only if a public registry record confirms its name.

### Where Produck runs

The server connects to Produck over MCP at `https://agentic.tryproduck.com/mcp`, using its `search` and `execute` tools. The browser never contacts Produck.

When a scan needs a kind of data for the first time, the server searches Produck for a service, looks up the route and checks it against an allowlist in [routes.ts](src/lib/mcp/routes.ts). Only then does it call the route, using a template written by us. The report labels these steps "Produck search" and "Produck call".

| Through Produck | Used for | What we have seen |
| --- | --- | --- |
| OSV | Published advisories | Works with `PRODUCK_API_KEY` |
| GitHub, public repository | Archived status, as context only | Has worked, but often fails or is refused |
| GitHub, public issues | Public discussion, in investigations | Has worked. We found no related issue |
| Exa web search | Security reports in investigations, and project pages | Works. May use paid credits |
| GitHub releases, tags, global advisories | Matching releases and source tags, second advisory source | Refused. Need a GitHub account connected in Produck |

The [saved live scan](traces/final-stack.json) found four known advisories in 8.9 seconds. It used 2 Produck searches, 8 Produck calls and 4 direct npm reads. OSV and GitHub both answered. Three GitHub calls failed, and none was recovered by a retry. GitHub later refused every public read with HTTP 403, so a scan today may show OSV only. The [probe notes](produck-check.md) list every service we tried.

Discovery is dynamic within limits. The server asks Produck at runtime which service and route fit a goal, and whether we have access. The goals and the routes it may accept are a fixed list, so it cannot invent a new operation. If OSV is unavailable, the scan can look for a match in GitHub's advisories, but that alone never counts as a complete check.

A read that fails with 502, 503 or 504 is retried once. The report counts a recovery only if the retry worked. No live scan has had one so far.

### Direct routes

These calls do not go through Produck. The report labels them "Direct call".

| Host | What the server reads |
| --- | --- |
| `registry.npmjs.org` | npm release metadata |
| `pypi.org` | PyPI release metadata |
| `raw.githubusercontent.com` | The supported dependency files and the README of a public repository |
| `api.groq.com` or `api.openai.com` | One choice from a fixed list of explanations, and the project summary |

### What the model does

The model has two jobs. It writes the summary in "About this project", from the README, GitHub details and web page titles.

In an investigation, it picks one alternative explanation from a short fixed list of those that fit the signals. It never changes a score or a verdict, and here it cannot add text or links. For this it receives signal names, the list and four yes or no facts about the evidence, not package names or your manifest. If the model is unavailable, fixed rules pick instead and the report says so.

## Scoring

Fixed code adds up the signals. The total stops at 100, and the alert threshold is 40.

| Signal | Points | Fires when |
| --- | ---: | --- |
| `LOST_TRUSTED_PUBLISHING` | 40 | At least two earlier releases had trusted publishing or provenance, and this one has neither |
| `NEW_YOUNG_DEPENDENCY` | 30 | It adds a dependency first published less than 7 days earlier |
| `PUBLISHER_CHANGED` | 25 | The publisher name or email is new, and is not a trusted publisher |
| `NEW_INSTALL_SCRIPT` | 25 | The release, or a dependency it adds, brings an install script |
| `NO_MATCHING_SOURCE` | 20 | No source commit or tag matches, although at least two earlier releases had one |
| `DORMANT_AWAKENING` | 15 | More than 365 days passed since the previous release |
| `PATCH_BURST` | 10 | Three or more releases came out within 24 hours, which the earlier releases never did |

The score is a triage aid for ordering reviews. It is not a probability. Missing data adds no points and is listed as a gap. Archived status, the number of maintainers and public comments never add points.

The first matching row decides the verdict:

| Verdict | Condition |
| --- | --- |
| Incomplete | The exact version is unknown |
| Known advisory | A published advisory matches, even if other checks have gaps |
| Incomplete | The advisory check did not finish, or one of the first two signals or the install script signal could not be decided |
| Suspicious release | The score is 40 or more |
| Below threshold | The score is under 40. This is not a safety claim |

## Results

We fixed the rules and chose 20 current releases before scoring them, then ran the same set three times on 31 December 2026. Every run is kept.

| Run | Completed | Incomplete | Flagged | Median, completed |
| --- | ---: | ---: | ---: | ---: |
| `initial` | 11 | 9 | 0 | 2.7 s |
| `stabilization` | 4 | 16 | 0 | 3.6 s |
| `postbuild` | 11 | 9 | 0 | 3.5 s |

The middle run lost its first 12 advisory lookups to a temporary problem reaching the service. Zero flags in 11 completed releases is not a false alarm rate. The sample is small and hand-picked, and incomplete cases are not passes. See the [method and limitations](eval/README.md).

**REPLAY, offline.** Two axios releases from one incident, rebuilt from later public reports, with the advisory check turned off. They do not measure accuracy.

| Release | Score | Verdict |
| --- | ---: | --- |
| axios 1.14.1 | 100 | Suspicious release, five signals |
| axios 0.30.4 | 55 | Incomplete. Essential evidence is missing |

Our live scans found known advisories. The openclaw scan also flagged two releases, jszip 3.10.2 and music-metadata 12.8.5, because their publishing changed. The investigations found no report about either, so these may be ordinary changes.

## Privacy and coverage

Use authorized public inputs. Registry and advisory queries can reveal names and versions to providers. Repository reads disclose the requested path. The name of a scanned repository, and of a package under investigation, goes to a web search provider. A README excerpt goes to the model provider. Avoid confidential manifests. Publisher email comparison stays on the server. Results show names and change descriptions. The trace contains call metadata and timing. Review state expires in memory.

Distinct Python conditions stay separate. We count declarations after deduplication, without evaluating markers or assuming every branch is installed. Identical releases can share outside calls. Counts separate unsupported, invalid, truncated, exact, advisory and deep checks. Suggested changes are illustrative. Verify replacement versions and regenerate any hashes yourself.

## Limitations and missing data

- **GitHub is not connected in Produck.** Tags, releases and global advisories are unavailable. A release without a recorded source commit gets a gap instead of a source check.
- **Archived status is often unknown.** The scan looks it up last, for 5 seconds at most, and only with calls it can spare. Missing or renamed repository identities leave status unknown. Check the evidence gaps.
- **Python checks rest on less data.** PyPI shows whether a release has an upload proof from trusted publishing, but not who uploaded it or its source commit. A trusted upload that skipped the proof counts as having none. A release with a wheel counts as having no install code, because installing a wheel only copies files. We do not open the wheel, so code that runs later, on import or when Python starts, is not covered. A release with only a source archive stays incomplete.
- **Large projects get fewer release comparisons.** A scan stops at 60 seconds, 400 outside calls, 500 entries and 150 release comparisons. Every exact version can still get its advisory lookup. The report lists what was left out.
- **A web search can miss a report.** Finding nothing is not evidence that a release is fine.
- **Version ranges are not resolved.** An entry without an exact version is incomplete, so a lockfile gives better results than `package.json`.
- **Private sources are skipped.** This covers Git, URL and file dependencies, other registries and private repositories.
- **State lives in the memory of one process.** Follow-up investigations work for 15 minutes after a scan, and a restart ends them.
- **The rules can flag a normal release.** The evaluation notes one case, axios 0.30.3.
- **Produck can be unavailable.** In one evaluation run, 12 of 20 advisory lookups failed. Those entries are reported as incomplete.

Only scan projects you are allowed to review.
