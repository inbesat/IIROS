# Offline replays

`axios-replay.ts` reconstructs the npm metadata of two compromised axios releases from 31 March 2026. Both were removed from npm, so this is a reconstruction, not a live reading. It holds metadata only: no package code, script contents or archives. Never install these versions.

## Results

Scored with `scoreRelease` on 2026-12-31. The rules and weights were not changed for these cases.

| | axios 1.14.1 | axios 0.30.4 |
| --- | --- | --- |
| Cutoff (UTC) | 2026-03-31 00:22:00 | 2026-03-31 01:01:00 |
| Score | 100 (140 before the cap) | 55 |
| Signals | Lost trusted publishing, new young dependency, publisher changed, new install script, no matching source | New young dependency, new install script |
| Could not check | None | Lost trusted publishing, publisher changed, no matching source |

These are two releases from one incident. They do not show general accuracy.

The 0.30.4 verdict is not settled. Its score is above the alert threshold of 40, but it has a missing check that `eval/PLAN.md` proposes to treat as essential. Under that proposal the verdict would be `GREY_INCOMPLETE`, not `ORANGE_SUSPICIOUS_RELEASE`. P1 assigns verdicts, so the team needs to choose.

## What is not known

- **0.30.4 email, provenance, gitHead and tag.** No listed report shows them, so they are not filled in from 1.14.1.
- **1.14.1 provenance.** Inferred as absent, because the release had no OIDC binding. No report shows the attestation field itself.
- **Baseline releases.** Read from npm on 2026-12-31 and assumed unchanged since publication.

## Email addresses

The real records show the maintainer's own address, and a different one on 1.14.1. Both are replaced here with `email.invalid` addresses. The replacements differ from each other, so the publisher check and the score are unchanged.

## Structure for P3

`loadPreset("preset-axios-replay")` returns `{ inputType: "replay", cases }`. Each case has:

| Field | Use |
| --- | --- |
| `cutoff` | Show it beside the REPLAY label |
| `evidence.release`, `evidence.baseline` | The release and its ten earlier versions, newest first |
| `sources[]` | Links with `kind` and `publishedAt`. Show `reconstruction` links apart from `contemporary` ones |

`axiosReplay` in the fixture file adds `reconstructed: true`, `baselineSource` and `fields`. For each release field, `fields` gives a status (`recorded`, `inferred` or `unknown`), its source links and a note. The report does not carry these yet.

In this data, `null` means unknown, with one exception: a `null` gitHead together with `matchingSource: false` means no source link exists.

## Other presets

- `preset-vulnerable-stack` returns a `package.json` with lodash 4.17.20, minimist 1.2.5, node-fetch 2.6.0 and qs 6.5.2. OSV listed advisories for all four on 2026-12-31. The Python half is missing, because a preset can hold only one manifest.
- `preset-live-repo` returns a `github_url` request for jsdom/jsdom, whose lockfile listed 218 entries on 2026-12-31.

## Fake reads for tests

`fake-reads.ts` has a `ScanContext` that answers from memory, and builders for npm, OSV and dependency records. It is for tests only. The readers it exercises:

| Import | Export |
| --- | --- |
| `src/lib/parsers/index.ts` | `parseInput` (handles all three presets, so P1 need not call `loadPreset` for the manifest) |
| `src/lib/registry/index.ts` | `inspectRelease` |
| `src/lib/advisories/index.ts` | `checkAdvisories` (keyed by `packageKey`) |
| `src/lib/parsers/diff-generator.ts` | `suggestFix` |
| `src/lib/agent/scoring.ts` | `scoreRelease`, `isSuspicious` |

For a replay, use `evidence` from `loadPreset`. Do not call `inspectRelease` or `checkAdvisories`.
