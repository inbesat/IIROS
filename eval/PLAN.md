# P2 Phase 1: evidence plan

Prepared 2026-12-31 on `feat/detection`, from merged `main` at `d551620`. Team kit 1.2.
Nothing has been scored. This file fixes the cases, comparison names, counting rules and test list before any detection code exists. Later changes go in the change log at the end, with a reason.

## 1. Rules for reading evidence

| State | Meaning | Effect |
| --- | --- | --- |
| Present | The field was read and has a value | Can support or rule out a signal |
| Absent (`false`, `[]`, `{}`) | The complete version record was read, and the registry omits this field when it does not apply | Can support a signal |
| Unknown (`null`) | Failed call, truncated body, removed version, or a source that never exposes the field | Scores 0 and is listed in `missingChecks` |

A missing record never becomes "absent". For npm, attestations and install hooks may be read as absent only from a full version record with a valid `dist` object. PyPI never exposes the uploader in its JSON, so the publisher is always unknown there.

**Baseline.** Up to 10 stable versions that are on the same major line, lower in semver order, and published earlier. Sorted by version, newest first. All of `0.x` is one major line. "Previous version" means the first of these. Fewer than 2 usable versions makes the two baseline-count rules unknown.

**Unknown baseline entries.** If the unknown entries could change the answer, the check is missing. If they could not, it is decided.

## 2. How each rule will be decided

| Signal (weight) | Decision to test |
| --- | --- |
| LOST_TRUSTED_PUBLISHING (40) | 2 or more baseline versions have a trusted publisher or provenance, and this release has neither. Both must be known absent. |
| NEW_YOUNG_DEPENDENCY (30) | Dependency name missing from the previous version, first published less than 7 days before this release. Exactly 7 days does not fire. |
| PUBLISHER_CHANGED (25) | The publisher name or email is new to the baseline, and this release is not from a trusted publisher. |
| NEW_INSTALL_SCRIPT (25) | A hook new to this release, or any hook in a newly added dependency. Scores once, even if both happen. |
| NO_MATCHING_SOURCE (20) | 2 or more baseline versions have a gitHead or matching tag, and this release has neither. |
| DORMANT_AWAKENING (15) | More than 365 days since the previous release. Exactly 365 does not fire. |
| PATCH_BURST (10) | This release completes 3 or more releases inside 24 hours, and no 24-hour window in the baseline holds 3. |

The weights add up to 165. A dormant release cannot normally also complete a burst, so the practical maximum is 155, capped at 100.

Single maintainer, archived, moved and public commentary score 0. `scoreRelease` receives none of the commentary.

## 3. Reconstructed cases

Both versions were removed from npm. Their metadata is reconstructed from later reports. Baseline values come from today's registry records, which are assumed to be unchanged since publication.

| | Case A | Case B |
| --- | --- | --- |
| Release | axios 1.14.1 | axios 0.30.4 |
| Published (npm `time`) | 2026-03-31T00:21:58.168Z | 2026-03-31T01:00:57.285Z |
| Proposed cutoff | 2026-03-31T00:22:00Z | 2026-03-31T01:01:00Z |
| Previous version | 1.14.0, 2026-03-27T19:01:40.915Z | 0.30.3, 2026-02-18T17:19:20.081Z |

Each cutoff falls just after publication. The first detections and issue reports are dated "around 01:00 UTC", so they could overlap Case B. No warning, advisory, deletion or later version is used as evidence in either case.

Sources:

- [N1] https://registry.npmjs.org/axios
- [N2] https://registry.npmjs.org/plain-crypto-js
- [S1] https://github.com/axios/axios/issues/10636 (maintainer post-mortem, opened 2026-04-02)
- [S2] https://securitylabs.datadoghq.com/articles/axios-npm-supply-chain-compromise/ (updated 2026-04-03)
- [S3] https://www.stepsecurity.io/blog/axios-compromised-on-npm-malicious-versions-drop-remote-access-trojan (dated 2026-03-30)

S1 to S3 are `reconstruction` sources. N1 and N2 were read on 2026-12-31. Only their publish timestamps are treated as contemporaneous.

| Field | Case A | Case B |
| --- | --- | --- |
| Publisher name | `jasonsaayman` [S3] | `jasonsaayman` [S3] |
| Publisher email | Changed from the baseline address [S3] | **Uncertain.** S3 says the same compromised account published both, but shows the record for 1.14.1 only |
| Trusted publisher | None [S2, S3] | None implied: S3 says both used stolen credentials and bypassed CI |
| Provenance | None implied: no OIDC binding [S3] | **Uncertain.** No version record shown |
| gitHead | None [S3] | **Uncertain.** Not stated |
| Matching tag | None [S3] | **Uncertain.** No `v0.30.4` tag exists today, which is a later observation |
| Added dependency | `plain-crypto-js` ^4.2.1 [S2] | `plain-crypto-js` 4.2.1 [S1, S3] |
| Dependency first published | 2026-03-30T05:57:32.867Z [N2, S1, S3] | Same |
| Dependency install hook | `postinstall` in 4.2.1 [S3] | Same |

Uncertain fields stay `null` unless Phase 3 finds a source for them. Fixtures record hook names only, never script bodies.

**Signals expected before any code is run.** These are predictions to check, not targets.

- Case A: LOST_TRUSTED_PUBLISHING, NEW_YOUNG_DEPENDENCY, PUBLISHER_CHANGED (new email under a known name), NEW_INSTALL_SCRIPT and NO_MATCHING_SOURCE.
- Case B: NEW_YOUNG_DEPENDENCY and NEW_INSTALL_SCRIPT. The other three depend on the uncertain fields.

### Findings that affect the rules

1. The baseline for Case A is mixed. 1.13.3 has no attestation, while the other nine do. The rule asks for at least 2, not all.
2. The baseline for Case B includes 0.28.0 and 0.28.1, which have attestations from 2024. The five 0.x releases after them do not, and neither do 0.27.0 to 0.27.2. Read literally, LOST_TRUSTED_PUBLISHING would fire on the normal 0.30.3 release too, and 40 points is enough to flag it. We keep the literal rule and report this as a known source of false alarms.
3. npm's `time.created` for `plain-crypto-js` is 2026-03-31T04:26:32.907Z, after its removal and replacement. The first-published date must be the earliest version timestamp, never `created`.

## 4. Comparison releases

The 20 names were chosen for a spread of project sizes, publishers, install scripts and release rhythms, before looking at any release signal.

- **npm (16):** express, react, lodash, typescript, vite, zod, commander, semver, esbuild, sharp, @babel/core, @types/node, prettier, yargs, uuid, follow-redirects
- **PyPI (4):** requests, flask, numpy, pydantic

**Version rule.** Take the highest stable version published at or before 2026-12-30T00:00:00Z. Skip prereleases, deprecated npm versions and yanked PyPI versions. Phase 5 writes the exact versions to a file before the first scoring run.

**No substitutions.** A name stays in the list if its record is too large, its baseline is short, or a lookup fails. If a chosen version has a known malware record, it stays in the results but is not counted as a normal release.

**Response sizes on 2026-12-31.** The transport limit is 4,194,304 decoded bytes.

| Package | Bytes | Result |
| --- | ---: | --- |
| vite | 39,089,996 | Over the limit |
| typescript | 16,080,931 | Over the limit |
| @types/node | 11,240,756 | Over the limit |
| react | 7,238,141 | Over the limit |
| zod | 4,183,150 | 11,154 bytes below the limit |
| numpy | 3,919,485 | Fits |

The other 14 fit, and the largest of them is pydantic at 1,899,818 bytes. With today's transport, 4 of the 20 cases cannot be completed.

## 5. Counting results

Each case gets one outcome: known advisory, flagged, below threshold, or incomplete.

- Always report the total, completed and incomplete counts together. Incomplete cases are never counted as passes.
- Potential false alarm rate = flagged normal releases / completed normal releases. Also give the count out of all 20.
- A flag is a **potential** false alarm until a person reviews it. Only then is it **confirmed**, with the reviewer's reason.
- Known advisories are reported separately. They are not release-signal false alarms.
- Report the two replays separately. They come from one incident and do not show general accuracy.
- Save the first run unchanged. Tuned runs are added beside it with the reason for the change.
- Report the median duration over completed live cases, with the number of cases. Replays are left out.

## 6. Test list

Every signal has a positive, negative and missing-data case.

| ID | Positive | Negative | Missing |
| --- | --- | --- | --- |
| LTP | 2 proven baselines, release has neither | 1 proven baseline; person moves to trusted publisher; provenance without trusted publisher | Release provenance unknown; unknown baseline could reach 2 |
| NYD | New dependency 6d 23h 59m old | Exactly 7 days; young dependency already in the previous version | First-published date unknown; previous dependencies unknown |
| PUB | New name; known name with new email | Known name and email; new trusted publisher | Release publisher unknown; no baseline publisher known |
| NIS | New `postinstall`; hook in a new dependency | Same hook in previous version; hook in an existing dependency | Hooks unknown for the release, previous version or new dependency |
| NMS | 2 sourced baselines, release has neither | gitHead only; tag only; 1 sourced baseline | gitHead absent and tag lookup unavailable |
| DOR | 365 days plus 1 ms | Exactly 365 days | Either date unknown; no previous version |
| BUR | Third release at exactly 24 hours | Third at 24 hours plus 1 ms; baseline already had a burst | A needed date is unknown |

**Scoring, Phase 2**

- S1: scores of 39 and 40 fall on opposite sides of the threshold. Weights are multiples of 5, so 39 is tested on the threshold check, not through `scoreRelease`.
- S2: every signal except PATCH_BURST adds up to 155 and is capped at 100.
- S3: shuffled baseline, dependencies and hooks give the same result.
- S4: other major versions and later releases are ignored.
- S5: single maintainer, archived and moved give 0.
- S6: a null release gives score 0 with every check missing.
- S7: the input is not mutated, and repeated calls match.

**Replay, Phase 3**

- R1: both cases load and score with network access made to throw.
- R2: no evidence is dated after its cutoff.
- R3: every reconstructed field has a source, and uncertain fields are `null`.
- R4: fixtures contain no script bodies, archives or install commands.
- R5: all three presets load.

**Readers, Phase 4**

- P1: package-lock v1, v2 and v3, scoped names, several versions of one package, direct and transitive.
- P2: package.json ranges stay unresolved. `file:`, `git:` and URL entries are counted as skipped.
- P3: requirements.txt pins, extras, markers, comments and hashes. `-r` and URL lines are skipped.
- P4: 501 entries give 500 and one truncated. Malformed input and `__proto__` keys are handled safely.
- G1: full npm record, removed version, missing `_npmUser`, oversized response, denied and cancelled calls.
- G2: first-published date ignores `time.created` (finding 3).
- G3: PyPI is always limited, with the publisher unknown.
- A1: OSV pages are followed with a limit, and repeated page tokens stop the loop.
- A2: records sharing a CVE or GHSA alias merge. Unknown severity stays `UNKNOWN`.
- A3: a failed page or lookup means limited or failed coverage, never "no advisories".
- F1: a fix is suggested only when an advisory names a fixed version. Lockfiles are never rewritten.
- F2: no rollback is suggested when checks are incomplete.

**Evaluation, Phase 5**

- E1: two runs over fixed metadata match, apart from durations.
- E2: counts always add up to the total, with incomplete cases visible.

## 7. Needed from P1

No shared file was changed. These need an answer, in order of urgency.

1. **Tests beside the code do not run.** `npm test` only covers `tests/**`, but TEAM.md gives P2 adjacent tests. Proposed change to `package.json`:

   ```diff
   -    "test": "node --conditions=react-server --experimental-strip-types --test \"tests/**/*.test.ts\""
   +    "test": "node --conditions=react-server --experimental-strip-types --test \"tests/**/*.test.ts\" \"src/**/*.test.ts\""
   ```

2. **Which checks are essential?** DESIGN.md says a missing essential check means incomplete, but does not list them. Proposal: the exact version, the advisory lookup (except in replay), and the inputs for LOST_TRUSTED_PUBLISHING, NEW_YOUNG_DEPENDENCY and NEW_INSTALL_SCRIPT. A gap in any other check gives limited coverage but keeps the verdict. P1 assigns verdicts, so this must be agreed.
3. **`preset-live-repo` cannot be expressed.** Resolved: P1 added the GitHub form in `cb8ab1a`, and `loadPreset` now returns a `github_url` request. The original request was: `Preset` allows a manifest or a replay, but not a GitHub URL. Proposed change to `ports.ts`:

   ```diff
   -export type Preset = Extract<ScanRequest, { inputType: "manifest_text" }> |
   +export type Preset = Extract<ScanRequest, { inputType: "manifest_text" | "github_url" }> |
   ```

4. **Large npm records.** Four comparison packages exceed the 4 MiB limit. Either P1 raises the limit or adds a trimmed read, or those cases stay incomplete.
5. **Publisher format.** `Release.publisher` is one string, but the rule compares name and email separately, and Case A depends on it. P2 will use `name <email>` unless P1 prefers two fields. No type change is needed.
6. **Tags are a weak negative.** The tag lookup returns 10 entries and needs a GitHub connection in Produck. P2 will treat a tag missing from a full page as unknown.
7. **Scan budget.** A scan allows 80 attempts in 45 seconds, and advisories take one call per dependency. Large lockfiles will run out, and the rest will be reported as not checked.
8. **One manifest per preset.** The old-stack preset is described as npm and Python, but a preset holds one manifest. It is npm only for now.
9. **Verdict for axios 0.30.4.** It scores 55 with a missing LOST_TRUSTED_PUBLISHING check. Under item 2 it would be incomplete, not suspicious. The proposal is left as written so that it is not shaped by this result.
10. **GitHub advisory lookups for Python.** `routes.ts` sends the ecosystem as `pypi`. GitHub's advisory API names it `pip`, so these calls would fail once GitHub is connected.
11. **Advisory coverage and rollbacks.** `suggestFix` cannot see whether the advisory lookup finished. P1 must change `REVIEW_PREVIOUS` to `AUDIT_BEFORE_MERGE` when coverage is not full, or the shared schema rejects the report.

## 8. Not verified

- Case B publisher email, provenance, gitHead and tag at the time of publication.
- That today's npm baseline records match those of March 2026.
- Live OSV paging and GitHub advisories through Produck.

## Change log

- 2026-12-31: first version.
- 2026-12-31, Phase 2, before any real release was scored: DORMANT_AWAKENING measures from the most recently published baseline release, not the highest version. Otherwise a recent patch to an older minor line would be ignored. Every other "previous version" comparison still uses the highest version.
- 2026-12-31, Phase 3: a closer reading of S2 and S3 settled some Case B fields. S3 shows its full dependency list and no install script change, and S2 says the 0.x line still used a long-lived token. Its email, provenance, gitHead and tag stay unknown. Both cases gave the signals predicted in section 3. No rule or weight changed.
- 2026-12-31, Phase 4: items 1 and 3 of section 7 are answered on `main` (`cb8ab1a`). This branch has not merged them yet. A trial of the readers on public records gave lodash 4.17.20 a score of 25 for PUBLISHER_CHANGED. lodash is a Phase 5 comparison package, but this older version is not the one the version rule selects. No rule or weight changed.
- 2026-12-31, after Phase 4: `main` is merged into this branch, and `loadPreset("preset-live-repo")` returns the jsdom/jsdom URL instead of an error. No rule or weight changed.
- 2026-12-31, Phase 5: the 20 versions were frozen in `versions.json` before scoring, and the first run is saved in `results.json`. No rule, weight or case changed, and there was no tuning. In section 7, items 1, 2, 3, 9, 10 and 11 are settled on `main` (`d068261`). Item 4 stays open: four packages are still over the size limit. GitHub was not connected in Produck, by choice, so tag checks were unavailable.
