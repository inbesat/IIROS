# PhantomSBOM

PhantomSBOM reviews npm and Python dependency releases before you upgrade. It looks up published advisories, compares each release with earlier ones from the same package, and shows the evidence next to a list of what it could not check.

It gives you a reason to look at a release. It does not decide whether a release can be trusted.

- Input: a public GitHub repository, a pasted `package-lock.json`, `package.json` or `requirements.txt`, or a preset.
- Output: a report with verdicts, signals, gaps, a suggested next step and a trace of every outside call.
- It reads metadata only. It does not download package archives, install dependencies or run scanned code.

More detail: [project write-up](demo/write-up.md), [evaluation](eval/README.md), [scan API](src/app/api/scan/README.md), [trace examples](traces/README.md).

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
| `MODEL_ID` | Model explanations, together with one key below | Explanations follow fixed rules |
| `GROQ_API_KEY` | Groq as the model provider. Needs a gpt-oss model such as `openai/gpt-oss-20b` | OpenAI is used if its key is set |
| `OPENAI_API_KEY` | OpenAI as the model provider. Ignored when a Groq key is set | Explanations follow fixed rules |
| `ANTHROPIC_API_KEY` | Nothing yet. It is listed in `.env.example`, but no code calls Anthropic | No effect |
| `PHANTOM_SINGLE_PROCESS` | Set to `1` in production to allow follow-up investigations and alert previews. Use it only when one long-lived process serves every request | Both features are off in production |
| `ALERTS_ENABLED` | Set to `true` for Discord previews | No previews |
| `DISCORD_WEBHOOK_URL` | Discord previews, together with `ALERTS_ENABLED` | No previews |

There is no Discord sender. The app can show the exact message, but approving it answers that sending is turned off, and nothing is posted.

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

Nothing has been deployed yet. [DEPLOYMENT.md](DEPLOYMENT.md) covers what the host must provide, the settings, checks, spending limits and how to roll back.
<!-- P1-DEPLOYMENT-NOTES: end -->

## How a scan works

1. **Manifest.** Read the entries and their exact versions. A repository is read at its default branch, in the root folder only. If `package-lock.json` can be read, `package.json` is not used.
2. **Advisories.** Ask Produck about each exact version, within the call budget.
3. **Release metadata.** Compare up to 15 releases with up to 10 earlier stable versions on the same major line.
4. **Investigation.** Look for GitHub releases and issues about suspicious releases. You can also ask for this from the evidence panel.
5. **Report.** Show verdicts, signals, gaps and the calls made.

### Where Produck runs

The server connects to Produck over MCP at `https://agentic.tryproduck.com/mcp`, using its `search` and `execute` tools. The browser never contacts Produck.

When a scan needs a kind of data for the first time, the server searches Produck for a service, looks up the route and checks it against an allowlist in [routes.ts](src/lib/mcp/routes.ts). Only then does it call the route, using a template written by us. The report labels these steps "Produck search" and "Produck call".

| Through Produck | Used for | Status |
| --- | --- | --- |
| OSV | Published advisories | Works with `PRODUCK_API_KEY` |
| GitHub, public repository route | Archived status, as context only | Looked up last, for 5 seconds at most. Often unknown |
| GitHub, other routes | Advisory details, tags, releases and issues | Need a GitHub connection in Produck. Not connected, by choice, so this data is unavailable |

### Direct routes

These calls do not go through Produck. The report labels them "Direct call".

| Host | What the server reads |
| --- | --- |
| `registry.npmjs.org` | npm release metadata |
| `pypi.org` | PyPI release metadata |
| `raw.githubusercontent.com` | The three supported manifest files from a public repository |
| `api.groq.com` or `api.openai.com` | One choice from a fixed list of explanations |

### What the model does

The model picks one alternative explanation from a short fixed list of those that fit the signals. It never changes a score or a verdict, and it cannot add text or links. It receives signal names, the list and two yes or no facts, not package names or your manifest. If the model is unavailable, fixed rules pick instead and the report says so.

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

## Limitations and missing data

- **GitHub is not connected in Produck.** Tags, releases and issues are unavailable. A release without a recorded source commit gets a gap instead of a source check.
- **Archived status is often unknown.** The scan looks it up last, for 5 seconds at most, and only with calls it can spare. An unknown status is not listed as a gap.
- **Python releases stay incomplete unless an advisory matches.** PyPI's data does not show who uploaded a release, its provenance or its install scripts.
- **Large npm records are not read.** The limit is 4 MiB per record, which excludes packages such as react and typescript.
- **Large projects are only partly checked.** A scan stops at 45 seconds, 80 outside calls, 500 entries and 15 deep reviews. The report lists what was left out.
- **Version ranges are not resolved.** An entry without an exact version is incomplete, so a lockfile gives better results than `package.json`.
- **Private sources are skipped.** This covers Git, URL and file dependencies, other registries and private repositories.
- **State lives in the memory of one process.** Follow-up investigations work for 15 minutes after a scan, and a restart ends them.
- **The rules can flag a normal release.** The evaluation notes one case, axios 0.30.3.

In our live scans we found known advisories, but no suspicious release. The only suspicious release we can show is the axios 1.14.1 **REPLAY**. It is an offline reconstruction of one incident from 31 March 2026, with the advisory check turned off.

The evaluation of 20 current releases gave **0 flagged out of 11 completed, 9 incomplete**. That sample is small and hand-picked, so it does not measure the false alarm rate. See the [method, results and limitations](eval/README.md).

Only scan projects you are allowed to review.
