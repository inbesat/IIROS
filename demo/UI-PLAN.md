# IISOR UI plan

P3 frontend, Phase 1. Based on main at `fff9dc5` and the 1.2 contracts. Phase 2 built the findings page. Phase 3 built the inputs, scan states, activity and trace download. Phase 4 built the investigation and Discord sections.

## Finding card in five lines

1. **Verdict in words, then package**: "Suspicious release", name, exact version, ecosystem.
2. **What changed**: the highest-weight signal as before and after values, with its evidence link beside them.
3. **Why it matters**: triage score out of 100 with the signals behind it, or the matching advisory ID and severity.
4. **What we could not check**: coverage level and the first gap, with a count of the rest.
5. **What to do next**: the suggested review step, and a button that opens the full evidence.

A card never says "safe", "compromised" or "malicious". The score is a triage aid and is never shown as a probability.

## Direction

Reading this as: a release review tool for developers checking a lockfile, in a restrained dark, evidence-first style, dial ENERGY 2 / RHYTHM 2 / MOTION 2. Energy and motion were raised from 1 during Phase 2 at the user's request.

| Decision | Reason |
| --- | --- |
| Fixed dark theme | The Phase 2 brief asks for restrained dark surfaces. No toggle, so no second theme to test |
| Before and after pair as the repeated motif | It is the product's core idea. The same pair appears in the table, card and drawer |
| System sans font, system monospace for versions, hashes and diffs | No font download at build or run time. Monospace helps compare version strings |
| No green anywhere | Green reads as "safe", which the metadata cannot support |
| One accent, for the primary action, links and focus ring | Keeps attention on verdicts |
| Scroll effects use native CSS, with no package | Each finding's After value opens beside its Before value. Browsers without support, reduced motion and print show the finished page |
| Liquid glass on the header and evidence drawer only | They are the two surfaces that float above the page, so only they have blur, large corners and shadows. Report content stays flat |
| One WebGL glass block per listed package beside the headline | Core colors match the verdicts, and scrolling opens the blocks as the evidence comes into view. It repeats the counts, so it is hidden from screen readers and removed when WebGL is unavailable. No three.js package |

Colours are sampled from the intro film's crimson gradient, with contrast against page `#0E0406` and panel `#1F090D`:

| Use | Colour | Page | Panel |
| --- | --- | --- | --- |
| Text | `#F8ECEC` | 17.5 | 16.5 |
| Secondary text | `#CFA9AE` | 9.6 | 9.0 |
| Accent | `#FF8F9A` | 9.3 | 8.8 |
| Known advisory | `#FF4D5E` | 6.2 | 5.9 |
| Suspicious release | `#F2A65F` | 10.0 | 9.4 |
| Control borders | `#A04B58` | 3.3 | 3.1 |
| Hairlines | `#5C1622` | 1.5 | 1.4 |

Below threshold and Incomplete use neutral text. Every verdict is written out, so colour is never the only cue.

The logo is two bars, one per release, with a piece of the second out of place. `src/app/icon.svg`, `favicon.ico` and `apple-icon.png` use it, and so do the header and the landing page.

The check receipt is stamped "Needs review", "Changes noticed", "No signals found", "Not fully checked" or "Nothing to check". It never says safe or unsafe.

## Desktop, 1100px and wider

```text
+--------------------------------------------------------------------+
| IISOR           [ SAMPLE: invented data ] or [ REPLAY: cutoff ... ]|
| Input: Repository URL | Manifest | Preset             Scan / Stop  |
+--------------------------------------------------------------------+
| Target, scan time, status, brief                                   |
+----------------------------------------+---------------------------+
| WHAT CHANGED (about 62%)               | WHAT THE AGENT USED       |
| Verdict counts                         | Stage and current status  |
| Not deep-checked count, gaps           | Discovery goal            |
| Findings table                         |   candidates, selection   |
|   verdict, package, change, coverage   | Produck calls             |
| Below-threshold group                  | Direct calls              |
| Combined diff                          | Recovery, trace download  |
+----------------------------------------+---------------------------+
```

- The findings are the focal point. The activity pane is supporting proof.
- Selecting a finding opens the evidence drawer over the right pane, leaving the findings visible.
- The page scrolls as one document. The activity list does not follow new events if the user has scrolled it.

From 700 to 1099px the report uses the full width and activity moves below it. Below 700px each table row becomes a stacked block. These widths are starting points, to be adjusted where the content actually breaks.

## Phone reading order

1. SAMPLE or REPLAY banner, which stays visible while scrolling
2. Input, replaced by a one-line target summary after a scan starts. New scan brings it back with the text kept
3. Scan status and Stop
4. Verdict counts, then the not deep-checked count
5. Report brief and reasons the scan is incomplete
6. Known advisories, then suspicious releases, incomplete, and below threshold
7. Combined diff
8. Agent activity, which can be collapsed, with a call count
9. Trace download

The evidence drawer fills the screen. There is no page-level sideways scroll at 320px. Diffs scroll inside their own box, long names wrap, and touch targets are at least 44px.

## Input modes

| Mode | Fields | Checked before sending |
| --- | --- | --- |
| Repository URL | One URL | `https://github.com/owner/repo` only, with no query or fragment |
| Manifest | Uploaded file, with the type read from its name, or filename choice and pasted text | One of the eight supported names, not blank, whole request within 1 MiB |
| Preset | Three options with their descriptions | A known preset ID |

- Help text says to submit only projects the user is authorized to review.
- The browser uses the shared `ScanRequest` schema. The server remains the authority.
- Presets keep the spec's wording: the replay is labelled offline, and the old stack says nobody should install it.
- Replay is labelled from the moment it is selected, before any event arrives.
- "View sample report" is a separate action, not a scan. It loads through `loadSample`. A failed live scan never falls back to a sample.
- The form uses the default limits (150 release comparisons, 5 investigations). It has no controls for them.

## Banners by mode

| Mode | Banner | Trace download | Investigate | Discord |
| --- | --- | --- | --- | --- |
| Sample | "SAMPLE: invented data" | Off | Off | Off |
| Replay | "REPLAY: reconstructed metadata, cutoff [UTC time]" | On, "replay" in filename | Off | Off |
| Live | None. Target and scan time are shown | On after trace arrives | On if available | On if available |

Synthetic replay samples show both SAMPLE and REPLAY. Disabled actions say why in visible text.

## Scan states

| State | What the user sees | Available action |
| --- | --- | --- |
| Not started | What the tool reads, and that it never changes the project | Scan, view sample |
| Invalid input | Message beside the field, focus moves to it | Correct it |
| Connecting | "Starting scan" | Stop |
| Running | Stage name, detail and calls as they arrive | Stop |
| Early findings | Rows marked "Provisional" from `package_flagged` | Stop |
| Recoverable error | Notice in the activity list, scan continues | Stop |
| Report received, trace pending | Full report. "Preparing trace" on a disabled download | Read report |
| Complete | Report and trace ready | Download, new scan |
| Complete with gaps | "Incomplete review" above the counts, with reasons | Download, new scan |
| Fatal error | Server message, activity so far, "No report was produced" | Try again |
| Stopped | "Scan stopped", activity so far, no verdicts | Scan again|
| HTTP 400 | Server message. Input is kept | Correct it |
| HTTP 429 | "Scan limit reached. Wait a minute, then try again." | Manual retry only |
| Network failure | "Could not reach the scanner" | Try again |
| Broken stream | "The connection ended early". Any report is marked as having no trace | Try again |

Rules for the stream:

- `final_report` replaces every provisional row. Reading continues until `trace_ready` and the end of the stream.
- Starting a new scan aborts the old one. Each run has a local number, and events from older runs are dropped.
- Reset clears the report, trace, drawer, investigation and alert preview.
- A partial frame is buffered. An invalid frame ends the run as a broken stream.
- There is no invented percentage or time remaining. The contract does not supply either.
- Status changes are announced politely to screen readers. Individual calls are not.

The current live route ends with "Detection modules are not connected yet." The UI must show that message as it is.

## Verdicts and scores

| Data | Label | Score display |
| --- | --- | --- |
| `RED_KNOWN_ADVISORY` | Known advisory | Shown below the advisory, if above 0 |
| `ORANGE_SUSPICIOUS_RELEASE` | Suspicious release | "65 of 100, triage score" |
| `GREEN_NO_SIGNALS`, 1 to 39 | Below alert threshold | Score and signals stay visible |
| `GREEN_NO_SIGNALS`, 0 | No signals found | No score |
| `GREEN_NO_SIGNALS`, limited coverage | One of the two labels above plus "limited checks" | Same as above |
| `GREY_INCOMPLETE`, above 0 | Incomplete | "Partial score 20" |
| `GREY_INCOMPLETE`, 0 | Incomplete | "No score: checks incomplete" |

- The four counts come from `summary`: known advisory, suspicious release, below threshold, incomplete.
- "Not deep-checked" comes from `target.notChecked` and stays outside those four, because a package can be in both.
- If fewer packages are listed than scanned, show "Showing 10 of 42 dependencies".
- Table columns are verdict, package and version, main change, and coverage. Rows sort by verdict, then score, then name.

## Evidence drawer

Order: verdict and package, advisories, signals, gaps, investigation, repository context, suggested step and diff.

- Each signal shows its weight, before value, after value, evidence text and link together. A null link shows "No source link". An empty value shows "Not recorded".
- Publisher changes show names only. If only the address changed, the row says "Same name, different email address". The scoring evidence is not altered.
- Archived or single-maintainer repositories appear under "Context, not scored".
- `NO_ACTION` reads "No change suggested". All other suggestions say "for review". Nothing is applied automatically.
- The drawer uses the native dialog: Escape closes it, focus stays inside and then returns to the opening row.
- All report text is plain text. Links must be http or https, show their hostname, and open with `noopener noreferrer`.

## Evidence gaps

| Gap | Wording |
| --- | --- |
| Version is only a range | "No exact version. Release checks did not run." |
| Check failed or was missing | The `couldNotCheck` text, never "none found" |
| PyPI limits | "Partly checked" on the row, details in the drawer |
| Fixed version is null | "No fixed version listed" |
| Bytes or tokens are null | "Not measured", never 0 |
| Tokens are present | "Estimated" beside the number |
| Replay advisory check | "Disabled for this replay", kept apart from failures |

Known advisories keep their gaps visible too.

## No findings

This is a normal result and gets the same care as a flagged one.

```text
Changes observed below the alert threshold
12 unique packages, 12 resolved releases, 12 dependency entries
3 changed below the threshold, 9 without signals

This covers the metadata checks listed below. It does not prove
the packages are safe.

[Review the 3 below threshold]   [Choose a package to investigate]
```

- The numbers above are layout examples. The build uses report values only.
- If any package has limited or failed checks, or any dependency was not deep-checked or listed, the page says "Partial results", in the heading or right under it.
- With zero dependencies it reads "No dependencies found in this manifest".
- Nothing is investigated automatically. The investigate button appears only for a completed live scan.

## Agent activity

- Events appear in arrival order under their stage. Produck and direct calls have separate text labels.
- A search shows its goal, the services found and the one selected. With no selection it says "No suitable service selected".
- "Recovered" appears only for a real `quirk_healed` event. `error_retried` reads "Needed a second attempt", because the server uses it for a second attempt that worked.
- "Investigation skipped" is shown as a normal outcome.

## Trace export

The download stays disabled until `trace_ready` arrives with the report's scan ID. It saves the validated trace unchanged as `iisor-trace-<scanId>.json`, or `iisor-replay-trace-<scanId>.json`. Stopped, fatal and broken scans show "No trace available". Later investigation calls are not in this file, and the UI says so.

## Investigate further

For one selected package in a completed live scan, in the evidence drawer. States: available, running, result, failed (try again), limit reached and scan expired.

- It is offered for any verdict with an exact version, and never starts by itself. A package with only a range would use one of the five reviews and find nothing.
- A package investigated during the scan shows that result and no button.
- The result shows what supports the concern, what speaks against it, an alternative explanation, what was not found and the calls made. Empty lists are stated. A fixed line says "This does not change the verdict or score." The verdict and score are always read from the original report.
- When follow-up is off, one line says why: sample, replay, unfinished scan or not offered by the server.

## Discord approval preview

1. Offered for known advisories and suspicious releases in a completed live scan. Creating a preview sends nothing.
2. The preview shows the exact message as plain text, the expiry time, and "Nothing has been sent".
3. "Approve and send" is the approval. It locks on the first click and sends only the `previewId`. The second click of a double-click is ignored.
4. The result follows the returned status. `disabled` reads "Nothing was sent". `accepted` through `fake` says that no real message was sent.

| Problem | Behaviour |
| --- | --- |
| Expired locally or 410 | Approval disappears. The user can create a new preview. Time left is measured on the server's clock |
| Scan expired (410 on a preview or investigation) | Both actions end for every package, and the page suggests a new scan |
| 400 or 409 on approval | The server's message, and "This attempt sent nothing" |
| Feature unavailable | "Discord alerts are not enabled on this server" |
| Any other failure after approval | "Delivery unknown. Check Discord before creating another preview." No automatic retry, and this preview stays locked |

Screenshots in `demo/screenshots/` come from live scans on a local server, except the offline axios replay and the landing page, whose crowd labels are invented. [traces/README.md](../traces/README.md) lists the scans behind them.

The two Discord pictures are older and show the previous product name.

Tests use a fake transport only. No real message is ever sent.

## Sample states needed from P1

This is the original request. All text below should be synthetic and marked SAMPLE. I checked draft versions of every state below against the shared schemas, and all validate without a contract change.

### One mixed report, needed for Phase 2

Suggested loader name: `mixed`. Target counts: 42 scanned, 8 deep-inspected, 34 not checked, 10 listed.

| ID | Package state | Must include |
| --- | --- | --- |
| M1 | Known advisory, full coverage | Fixed version, upgrade suggestion, non-empty diff |
| M2 | Known advisory, limited coverage | Null fixed version, one signal, one gap |
| M3 | Suspicious, score 65 | Two signals (40 and 25), one empty before value, one null source link, an investigation with evidence and gaps |
| M4 | Suspicious, score 40 | Exact threshold, limited coverage, no previous-version suggestion |
| M5 | Below threshold, score 25 | One signal, full coverage |
| M6 | No signals, score 0 | Full coverage. Same name as M5 with another version |
| M7 | PyPI, score 0 | Limited coverage and gap text |
| M8 | Incomplete, score 20 | One signal and a gap |
| M9 | Incomplete, failed coverage | Several gaps |
| M10 | Unresolved range | Null version, declared range |

Please also include one very long package name and one text field containing HTML-like text, to test wrapping and escaping.

### Transcripts and other reports

| ID | State | Needed for |
| --- | --- | --- |
| T1 | `mixed` transcript: search with a selection, search without one, successful, failed and `error_retried` calls, one recovery, direct success and failure, provisional flags | Phase 3 |
| T2 | Fatal transcript: phase update, then a nonrecoverable error, with no report | Phase 3 |
| R1 | Replay with a suspicious release and the advisory check disabled | Phase 2 |
| R2 | Zero dependencies | Phase 2 |

### Review responses, needed for Phase 4

| ID | State |
| --- | --- |
| V1 | Investigation response with evidence, and one with nothing found |
| V2 | Alert preview, both valid and expired |
| V3 | Alert approval result |
| V4 | Error bodies for expired, unavailable and limit reached |

P3 will create split frames, stale events, network failures and a 500-row list inside its own tests.

## P1's answers

P1 delivered `mixed`, `empty` (R2) and `replay-suspicious` (R1) in PR #5. T1 and T2 are still to come. Details are in `samples/README.md` and `src/app/api/scan/README.md`.

| Request | Answer |
| --- | --- |
| Fatal sample | Still open. T2 needs a transcript-only loader |
| UI tests | `@playwright/test` and `npm run test:ui` added. Browser tests end in `.spec.ts` |
| Package key | Accepted. Pass `version: finding.currentVersion` |
| Skipped entries | Listed in `incompleteReasons`, for example "unsupported entries: 2" |
| Replay traces | Stage 1 detail is "REPLAY · offline evidence only" |
| Disabled advisory check | "Advisory checks disabled" appears in `checksRun`, never in `couldNotCheck` |
| Replay cutoff | Each case has its own time in `checksRun`. The report shows the later one |
| Review errors | 429 is a limit, 503 is unavailable or a failed attempt, 410 is expired, 409 is a conflict, 502 is unconfirmed delivery |
| Alert result | `accepted` or `disabled`. The live value is always `disabled` |
| Alert destination | Not named in the preview |

## Phase 2 entry and first tests

Done with the six shared samples. `tests/ui/findings.spec.ts` runs the browser checks.

First tests:

1. Every sample keeps its SAMPLE label, and replay shows both labels.
2. Zero, below threshold and incomplete have different text.
3. Counts match `summary`, with not deep-checked kept separate.
4. HTML-like text renders as text, and other link protocols are not rendered.
5. The drawer opens, closes and returns focus by keyboard.
6. No page-level sideways scroll at 320px.
