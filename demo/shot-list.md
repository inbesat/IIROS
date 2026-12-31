# Demo script and shot list: 2 minutes 40 seconds

The limit is three minutes. Rehearse on the final build before recording.

"On screen" is text the app shows. "Caption" is text you add in the video editor.

## Before recording

1. Use Node.js 22.15 or newer. Off camera, set `PRODUCK_API_KEY`, `MODEL_ID` and one model key in `.env.local`.
2. Record from a production build. In PowerShell, in the repository folder:

   ```powershell
   npm ci
   npm run build
   $env:PHANTOM_SINGLE_PROCESS = "1"
   $env:ALERTS_ENABLED = "true"
   npm start
   ```

   Open http://localhost:3000. Press Ctrl+C to stop the server afterward.
3. Record only the browser window at 1440 x 900 or larger. Hide bookmarks, notifications and other tabs. Never show `.env.local`, a terminal or the developer tools.
4. Rehearse the Old npm stack scan. A scan took 8 to 9 seconds in our runs, and an investigation about 7. Note what GitHub does today, because it has both answered and refused.
5. Open [eval/README.md](../eval/README.md) on GitHub in a second tab, scrolled to "Results".
6. If you trim waiting time, add the caption "Wait trimmed".

## Timeline

| Shot | Time | Length | Subject |
| --- | --- | ---: | --- |
| 1 | 0:00 to 0:15 | 15 s | The problem |
| 2 | 0:15 to 0:40 | 25 s | REPLAY: axios, offline |
| 3 | 0:40 to 1:20 | 40 s | Live scan with Produck |
| 4 | 1:20 to 1:50 | 30 s | Findings and gaps |
| 5 | 1:50 to 2:10 | 20 s | Investigate further |
| 6 | 2:10 to 2:25 | 15 s | Discord, preview only |
| 7 | 2:25 to 2:40 | 15 s | Trace, evaluation and close |

## Shots

### 1. The problem (0:00 to 0:15)

- **Action:** none. Start on the home page.
- **On screen:** "See what changed before you upgrade"
- **Caption:** PhantomSBOM
- **Say:** "When a package release is compromised, the advisory comes later. But the release itself has often already changed. PhantomSBOM shows you those changes before you upgrade."
- **If it fails:** this page needs no service. Reload it.

### 2. REPLAY: axios, offline (0:15 to 0:40)

- **Action:** choose "Preset", keep "Axios replay, 31 March 2026", click "Start replay". Click "View evidence" on axios 1.14.1 and scroll slowly through "What changed". Close it and hold on the 0.30.4 row.
- **On screen:** the REPLAY banner with its cutoff, "Suspicious release", "Triage score 100 of 100", then "Incomplete" and "Partial score 55 of 100"
- **Caption, for the whole shot:** REPLAY: offline reconstruction, not a live scan
- **Say:** "This is an offline replay of the axios incident from March 2026, rebuilt from public reports. The publishing method changed. A dependency only hours old arrived with an install script. It scores one hundred. The second release scores fifty-five, but we call it incomplete, because key evidence is missing."
- **If it fails:** the replay needs no network. Restart the server and record again.

### 3. Live scan with Produck (0:40 to 1:20)

- **Action:** "New scan", "Preset", "Old npm stack", "Start scan". Keep "Agent activity" in view while it runs. When the report appears, scroll to "What the agent used".
- **On screen:** "Produck search" with the goal, candidates and selected service, "Produck call" with the HTTP status, "Direct call" for npm, then the counts
- **Caption:** Live scan. The replay has ended.
- **Say:** "Now a live scan of four old npm packages. The server gives Produck a goal: find known vulnerabilities for a package version. Produck offers OSV. We check the route and our access against an approved list, and then call it. Release history comes straight from npm, and those calls are labeled direct. At the end you get the full count: services that answered, calls that failed, and anything that was recovered."
- **If it fails:** if OSV is unavailable, the entries say "Incomplete". Either show that and say "Produck is unavailable right now, so the report calls these incomplete", or record later. Never present the replay or a sample as the live scan. Older evidence is in [final-stack.json](../traces/final-stack.json), and must be described as a saved trace.

### 4. Findings and gaps (1:20 to 1:50)

- **Action:** scroll to "Findings", click "View evidence" on lodash 4.17.20. Pause on "Published advisories", "What changed" and "Coverage".
- **On screen:** "Known advisory", the advisory IDs with fixed versions, the publisher change, "Could not check"
- **Caption:** Live scans so far: known advisories, no suspicious release
- **Say:** "All four have published advisories. For lodash you see each one, the version that fixes it, and what changed since the previous release. Here the publisher is different, which adds twenty-five points. That's a reason to look, not a verdict. Fixed rules do the scoring, never the language model. And if a check could not run, it's listed right here."
- **If it fails:** if lodash looks different on the day, describe what is on screen, and change the line to match.

### 5. Investigate further (1:50 to 2:10)

- **Action:** in the same panel, scroll to "Investigation" and click "Investigate further". Scroll from "Alternative explanation" to "Not found", "Why the review stopped" and "Next step".
- **On screen:** "This does not change the verdict or score."
- **Caption:** GitHub releases need an account connection we have not made
- **Say:** "I can ask for more. It looks for GitHub releases and issues, and tells me what it couldn't reach. The model can only pick one harmless explanation from a fixed list. It can't change the score."
- **If it fails:** a refused GitHub read appears under "Not found". That is a valid result, so show it. If "Not found" mentions the model, a fixed rule chose the explanation, so replace the last two sentences with "Here a fixed rule suggested the explanation."

### 6. Discord, preview only (2:10 to 2:25)

- **Action:** scroll to "Discord alert" and click "Preview Discord message". Hold on the message.
- **On screen:** "Preview only. Discord delivery is disabled." and "Exact message"
- **Caption:** Preview only. Nothing is sent.
- **Say:** "This is the message a teammate would review. It is only a preview. There's no send button, and nothing goes to Discord."
- **If it fails:** previews expire after two minutes, so create a new one. If the feature is unavailable, check both variables from step 2.

### 7. Trace, evaluation and close (2:25 to 2:40)

- **Action:** close the panel, click "Download trace", then switch to the evaluation tab.
- **On screen:** the results table for all three runs
- **Caption:** Latest run: 0 flagged of 11 completed, 9 incomplete
- **Say:** "Every scan exports its trace. In our latest test of twenty releases, eleven completed with no flags, and nine were incomplete. It's a small sample, and we show the gaps. That's PhantomSBOM."
- **If it fails:** open `eval/README.md` from the local folder in a Markdown viewer.

## Before publishing

Watch the whole video and check that:

- it is under three minutes
- REPLAY is visible for all of shot 2
- no key, terminal or email address is visible
- nothing suggests that a Discord message was sent
- the service names and counts you say match what is on screen
- the evaluation wording matches [eval/results.json](../eval/results.json)
