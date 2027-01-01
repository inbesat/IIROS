<img src="src/app/icon.svg" alt="IIROS logo" width="72">

# IIROS

**See what changed in a dependency release before you upgrade.**

An advisory describes a problem someone has already found. A compromised release can be installed before that happens. On 31 March 2026, two compromised axios versions were published to npm and later removed. Their release metadata had already changed: a different publishing method, and a new dependency only hours old with an install script.

IIROS (short for "Is It Really Opensource?") reviews npm and Python releases for changes like these. It looks up published advisories through [Produck](https://agentic.tryproduck.com), compares each release with earlier ones, and shows the evidence next to a list of what it could not check.

![Report for the Old npm stack preset: four packages need review](demo/screenshots/desktop-findings.png)

It gives you a reason to look at a release. It does not decide whether a release can be trusted.

- **Input:** a public GitHub repository, an uploaded or pasted dependency file, or a preset. For npm packages: `package.json`, `package-lock.json`, `yarn.lock` or `pnpm-lock.yaml`. For Python: `requirements.txt`, `uv.lock`, `poetry.lock` or `Pipfile.lock`.
- **For coding agents:** an [MCP server](#use-it-from-a-coding-agent), so an agent can ask about a package before it installs it.
- **Output:** a report with verdicts, signals, gaps, a suggested next step and a trace of every outside call.
- **Metadata only.** It does not download package archives, install dependencies or run scanned code.

| Live agent activity | Offline axios replay |
| --- | --- |
| ![Produck search and call entries during a live scan](demo/screenshots/progress.png) | ![REPLAY evidence for axios 1.14.1, with before and after values](demo/screenshots/replay.png) |
| **Repository scan result and project summary** | **Follow-up investigation** |
| ![Repository scan with 3 packages that need review, the check receipt and an AI-written project summary](demo/screenshots/repository.png) | ![Investigation result with gaps, reason for stopping and next step](demo/screenshots/desktop-investigation.png) |

The project was first called PhantomSBOM. That name remains in the repository address, the `project` field and names of saved traces, some internal identifiers and older team notes.

More detail: [project write-up](demo/write-up.md), [evaluation](eval/README.md), [scan API](src/app/api/scan/README.md), [trace examples](traces/README.md), [final audit](FINAL-AUDIT.md).

## Two ways to run a review

```mermaid
flowchart TD
  Agent[Coding agent] -->|Streamable HTTP| Tools["/api/mcp • check_package • check_manifest"]
  Browser[Web dashboard] -->|POST /api/scan| Scan[Shared scan and deterministic rules]
  Tools --> Scan
  Scan -->|MCP search and execute| P[Produck Code Mode]
  P --> A[OSV / GitHub / Exa]
  Scan -->|Direct metadata| R[npm / PyPI / raw GitHub]
  Browser -->|Separate requests| Follow[Project summary and manual investigation]
  Follow --> P
  Follow --> R
  Follow --> M[Optional model]
  Scan -->|Optional explanation| M
  Scan -->|SSE findings and trace| Browser
  Tools -->|Structured result| Agent
```

In the browser, choose **Repository** and enter a public GitHub URL, or choose **Upload a file** to select, drop or paste a supported file. Choose **Preset** for the offline replay or an authorized live example. Start the scan, inspect activity, then open a finding with **View evidence**. Review the gaps before following any suggestion. **Download trace** saves the scan events. Project summaries and manual reviews have their own activity lists.

A report opens on **Simple**, which says in plain words what was found, why it matters and what to do. Choose **Developer** for the full table, coverage, sources and service calls. Both show the same results, and switching makes no new calls. The Simple sentences are fixed text, not written by AI.

## Setup

You need Node.js 22.15 or newer.

```sh
git clone https://github.com/inbesat/IIROS.git
cd IIROS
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

The evaluation tests are separate:

```sh
node --conditions=react-server --experimental-strip-types --test "eval/*.test.ts"
node --conditions=react-server --experimental-strip-types eval/run.ts --check
```

`npm run test:ui` builds the app and tests it in a browser with all keys blanked. The Playwright install is needed once. `--check` rescores the saved evidence of all five runs offline. Add `--run <name>` for one of them. See [eval/README.md](eval/README.md).

<!-- P1-DEPLOYMENT-NOTES: start -->
## Deployment

The team has deployed the app on Render at https://iiros-cn8x.onrender.com/ (MCP endpoint: `https://iiros-cn8x.onrender.com/api/mcp`). It redeploys when `main` changes. [DEPLOYMENT.md](DEPLOYMENT.md) covers what the host must provide, the settings, checks, spending limits and how to roll back.
<!-- P1-DEPLOYMENT-NOTES: end -->

## Use it from a coding agent

The app is also an MCP server, at `/api/mcp`. The homepage has a section with the right command for the address you opened, and a Copy button. For Claude Code, against production:

```sh
claude mcp add --transport http iiros https://iiros-cn8x.onrender.com/api/mcp
```

Or against a local server:

```sh
claude mcp add --transport http iiros http://localhost:3000/api/mcp
```

For protected servers use your client’s secret store for HTTP Basic authentication as `demo`. Keep credentials out of commands, URLs and recordings.

| Tool | Input | Answer |
| --- | --- | --- |
| `check_package` | npm or PyPI, a name and optionally an exact version. Without one it checks the latest | One decision for that release |
| `check_manifest` | The text of a supported dependency file | Packages that need review or are incomplete, and counts |

### Reproducible local SDK demo

Start the app on port 3000. Run the official SDK client in another terminal. Set `PORT` in that shell for another local port. With Basic authentication enabled, load the password locally using Node’s `--env-file=.env.local` option. Each command starts an independent scan.

```sh
node demo/mcp.mjs
node demo/mcp.mjs --manifest
```

The requests and complete captured replies are in [package example](demo/submission-mcp-example.json) and [manifest example](demo/submission-mcp-manifest.json). [A third reply](demo/iisor-mcp-outage.json) shows what an agent gets when Produck is down: `incomplete`, never a pass. The demo prints the result and never installs anything.

```json
{"name":"check_package","arguments":{"ecosystem":"npm","name":"lodash","version":"4.17.20"}}
```

```json
{"name":"check_manifest","arguments":{"filename":"requirements.txt","content":"requests>=2; os_name==\"posix\""}}
```

Part of the real reply for lodash 4.17.20, from a local production server on 1 January 2027:

```json
{
  "package": "lodash", "version": "4.17.20", "decision": "stop_and_review", "triageScore": 25,
  "advisoryCoverage": "full", "comparisonCoverage": "full",
  "suggestedVersion": "4.18.0", "suggestedVersionVerified": false,
  "humanReview": "stop_before_install",
  "signals": [{ "id": "PUBLISHER_CHANGED", "weight": 25 }],
  "notChecked": ["REPOSITORY_IDENTITY_OR_STATUS"],
  "supplementaryGaps": ["REPOSITORY_STATUS"]
}
```

The full reply also lists four advisories. OSV answered through Produck, and both GitHub calls failed. The manifest example is incomplete on purpose. It has a range and a condition, so nothing was looked up.

A decision can be `stop_and_review`, `incomplete` or `no_alert`. A `no_alert` entry can still list signals below the threshold. `outcome` gives the headline, coverage and notes for the whole answer, and `totals` gives the counts. `coverage` describes the core checks. `supplementaryGaps` lists extra evidence that could not be read, such as the GitHub repository record, and never changes a decision. Each listed entry includes version source, conditional status, coverage, advisory IDs, signal weights and a human review step. Headline prose stays out. The response separates unverified links from advisories. No suggested version or installation is verified. Without an explicit version, a registry selection may differ from the local resolver. An unavailable selection has no established release.

Manifest output lists up to 50 review entries. Check `unlisted` and `truncation`, then open the file in the dashboard to review all retained entries. The 500-entry parser limit is separate. The same response includes scan activity. Browser scans have different IDs and review sessions.

## How a scan works

1. **Manifest.** Read the repository root at its default branch. Compare `package.json` or `requirements.txt` with [one lockfile](#which-lockfile-a-repository-scan-uses). Missing, incompatible and uncertain declarations remain visible. Supported ranges can use a unique compatible lock resolution. A standalone upload has no companion files.
2. **Advisories.** Ask Produck about each exact version. Above 10 versions, one Produck call looks up 20 of them inside its sandbox and returns only the fields we use, so 500 entries need about 25 calls.
3. **Release metadata.** Compare up to 150 releases, six at a time, with up to 10 earlier stable versions on the same major line. For Python, this includes PyPI's upload proofs.
4. **Investigation.** For suspicious releases, look for GitHub releases, GitHub issues and reports on the web. You can also ask for this from the evidence panel.
5. **Report.** Show verdicts, signals, gaps and the calls made.

### Which lockfile a repository scan uses

All six lockfiles are tried, and at most one per language is used. Lockfiles are never merged, because each can describe a different install.

1. If `package.json` has a valid `packageManager`, such as `pnpm@9.1.0`, that manager's lockfile is used when it lists packages.
2. Otherwise, among the lockfiles that list packages, the one that covers most of the declared packages is used.
3. If that is a tie, or no declared packages are available to compare, the fixed order decides: npm, Yarn, pnpm, and uv, Poetry, Pipfile.

An empty or broken lockfile never hides one that works, or the packages declared in `package.json` or `requirements.txt`. With several lockfiles, the report names the one it used, the others and the reason, such as "it covers 2 of 2 packages declared in package.json. yarn.lock covers 1 of 2". If a declared version conflicts with the lockfile, both are listed, and the declared one is marked as not in the lockfile. If two could apply and nothing says which, the report calls the result partial. A name that any lockfile takes from a private registry is never looked up.

As in npm, an entry in `optionalDependencies` replaces an entry of the same name in `dependencies`. Workspaces are covered through the root lockfile. Without one, their own files are not read, and the report says so.

### About this project

The server validates the GitHub owner and repository name before using facts. A README from the requested path can still support a summary if repository details fail. Exa links require a project-specific URL and remain unverified. The optional AI summary uses the README and matched metadata. It cannot influence a verdict. A matching GitHub description can serve as fallback.

### Web evidence

Produck searches via Exa. Up to three [approved publisher](src/lib/agent/web.ts) headlines are shown as unverified leads with publisher, available date, link, version scope and any reassuring language detected. A version mention establishes no impact. Neither search headlines nor issue titles count as evidence for the concern. Failed or empty searches cannot establish safety.

### Where Produck runs

The server connects to Produck over MCP at `https://agentic.tryproduck.com/mcp`, using its `search` and `execute` tools. The browser never contacts Produck.

When a scan needs a kind of data for the first time, the server searches Produck for a service, looks up the route and checks it against an allowlist in [routes.ts](src/lib/mcp/routes.ts). Only then does it call the route, using a template written by us. The report labels these steps "Produck search" and "Produck call".

| Through Produck | Used for | What we have seen |
| --- | --- | --- |
| OSV | Published advisories | Works with `PRODUCK_API_KEY` |
| GitHub, public repository | Archived status, as context only | Worked earlier. On 1 January 2027 it failed for every repository we tried, [inside Produck](produck-check.md) |
| GitHub, public issues | Public discussion, in investigations | Has worked. We found no related issue |
| Exa web search | Security reports in investigations, and project pages | Works. May use paid credits |
| GitHub releases, tags, global advisories | Matching releases and source tags, second advisory source | Refused. Need a GitHub account connected in Produck |

The [latest saved scan](traces/submission-stack.json) of four old npm packages found known advisories in all four in 11.1 seconds. It used 2 Produck searches, 7 Produck calls and 4 direct npm reads. OSV answered every lookup. All three GitHub calls failed, two of them with HTTP 502. An [earlier scan](traces/final-stack.json) did get one GitHub answer, so expect it to vary.

The [latest repository scan](traces/submission-repository.json), of `surikov/webaudiofont`, covered 18 packages in 20 releases, in 18 seconds. Two packages have known advisories, in two releases each. One more package has a suspicious release, and five are incomplete. One Produck call looked up the advisories of all 20 releases. The [probe notes](produck-check.md) list every service we tried.

IIROS dynamically discovers and validates available services within an approved set of defensive capabilities. The server asks Produck at runtime which service and route fit a goal, and whether we have access. The goals and the routes it may accept are a fixed list, so it cannot invent a new operation. If OSV is unavailable, the scan can look for a match in GitHub's advisories, but that alone never counts as a complete check.

A failed GitHub read names its cause, such as "account connection required", "access refused, HTTP 403" or "provider error, HTTP 502". A read that fails with 502, 503 or 504 is retried once. After two repositories in a row fail this way, the scan asks for no others, and the report says so. An answer it already has still reaches every package from the same repository. The report counts a recovery only if the retry worked. No live scan has had one so far.

### Direct routes

These calls do not go through Produck. The report labels them "Direct call".

| Host | What the server reads |
| --- | --- |
| `registry.npmjs.org` | npm release metadata |
| `pypi.org` | PyPI release metadata |
| `raw.githubusercontent.com` | The supported dependency files and the README of a public repository |
| `api.groq.com` or `api.openai.com` | One choice from a fixed list of explanations, and the project summary |

### What the model does

The model has two jobs. It writes the summary in "About this project", from available README text and validated GitHub details.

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

### What the headline says

A verdict describes one release. The headline describes the whole scan, and the browser, the receipt, the downloaded summary and the MCP answer all take it from [the same code](src/lib/report/outcome.ts). It never hides a gap or a small change:

| Headline | When |
| --- | --- |
| "2 packages need review" | A known advisory or a suspicious release |
| "Changes observed below the alert threshold" | Something changed, but no release reached 40 points |
| "No signals found in completed checks" | Every check of every entry finished, apart from those a replay turns off |
| "No advisories found in the releases checked" | All advisory lookups finished, but some release checks did not |
| "Partial results: …" | Dependencies or checks are missing |
| "Insufficient evidence to assess this project" | No check finished |

A package can need review and also have unfinished checks. The report counts both, and never uses one to hide the other.

Missing coverage is repeated under every headline, including one with findings. A replay also says that advisory checks were unavailable. The Simple view says the same in plainer words.

### What the numbers count

| Word | Meaning |
| --- | --- |
| Unique package | One name in one ecosystem. PyPI spellings such as `Demo_Lib` and `demo-lib` are one package |
| Resolved release | One package at one exact version |
| Dependency entry | One line of the result. Two Python conditions, or two declared ranges, can share a release |

| Advisory match | One advisory for one release. The same advisory in two releases counts twice |
| Unfinished checks | Unique packages where an advisory lookup or a release check did not finish |
| Extra evidence missing | Unique packages whose GitHub or web evidence could not be read. This never changes a verdict |

Headlines and the receipt count unique packages. The five verdict counts and the coverage list count entries. An entry appears in one verdict count only, and "Below threshold" is separate from "No signals".

## Results

We fixed the rules and chose 20 current releases before scoring them, then ran the same set five times on 31 December 2026. Every run is kept.

| Run | Completed | Incomplete | Flagged | Median, completed |
| --- | ---: | ---: | ---: | ---: |
| `initial` | 11 | 9 | 0 | 2.7 s |
| `stabilization` | 4 | 16 | 0 | 3.6 s |
| `postbuild` | 11 | 9 | 0 | 3.5 s |
| `audit-v3` | 14 | 6 | 0 | 6.4 s |
| `python-comparison`, current code | 18 | 2 | 0 | 6.5 s |

The `stabilization` run lost its first 12 advisory lookups to a temporary problem reaching the service. In `audit-v3`, three npm releases completed that were too large to read before. `python-comparison` completed the four Python packages, because we changed how Python releases are compared after seeing the earlier runs. TypeScript and commander stayed incomplete. Zero flags in 18 completed releases is not a false alarm rate. The sample is small and hand-picked, and incomplete cases are not passes. See the [method and limitations](eval/README.md).

**REPLAY, offline.** Two axios releases from one incident, rebuilt from later public reports, with the advisory check turned off. They do not measure accuracy.

| Release | Score | Verdict |
| --- | ---: | --- |
| axios 1.14.1 | 100 | Suspicious release, five signals |
| axios 0.30.4 | 55 | Incomplete. Essential evidence is missing |

## Privacy and coverage

Use authorized public inputs. Registry and advisory queries can reveal names and versions to providers. Repository reads disclose the requested path. The name of a scanned repository, and of a package under investigation, goes to a web search provider. A README excerpt goes to the model provider. Avoid confidential manifests. Publisher email comparison stays on the server. Results show names and change descriptions. The trace contains call metadata and timing. Review state expires in memory.

Distinct Python conditions stay separate. We count declarations after deduplication, without evaluating markers or assuming every branch is installed. Identical releases can share outside calls. Counts separate unsupported, invalid, truncated, exact, advisory and deep checks. Suggested changes are illustrative. Verify replacement versions and regenerate any hashes yourself.

## Limitations and missing data

- **Only npm and Python files in the repository root are read.** The supported files are listed [above](#iiros). For other projects the page explains this and offers an upload or an example instead. GitHub answers 404 for a missing file, a missing repository and a private one, so those cases share one message. An outage, a refusal, a timeout and a damaged or oversized file each have their own.
- **GitHub is not connected in Produck.** Tags, releases and global advisories are unavailable. A release without a recorded source commit gets a gap instead of a source check.
- **Archived status is often unknown.** The scan looks it up last, for 5 seconds at most, and only with calls it can spare. Missing or renamed repository identities leave status unknown. Check the evidence gaps.
- **Python distribution uncertainty.** Upload proofs and available wheels or sources describe published files. We do not know which file an installer will pick, and we do not read build code. We check whether a release relies more on building from source than the previous one did. If it does, or if we cannot tell, the result is incomplete unless a known advisory takes priority. A change inside existing build code is not seen.
- **Large projects get fewer release comparisons.** A scan stops at 60 seconds, 400 outside calls, 500 entries and 150 release comparisons. Every exact version can still get its advisory lookup. The report lists what was left out.
- **A web search can miss a report.** Finding nothing is not evidence that a release is fine.
- **Arbitrary ranges are not resolved.** An entry without an exact version is incomplete, so a lockfile gives better results than `package.json`.
- **Private sources are skipped.** This covers Git, URL and file dependencies, other registries and private repositories.
- **State lives in the memory of one process.** Follow-up investigations work for 15 minutes after a scan, and a restart ends them.
- **The rules can flag a normal release.** The evaluation notes one case, axios 0.30.3.
- **Produck can be unavailable.** In one evaluation run, 12 of 20 advisory lookups failed. Those entries are reported as incomplete.

Only scan projects you are allowed to review.
