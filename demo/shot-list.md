# Shot list: 120 seconds

Draft, checked against `main` at `c374b1d`. Rehearse it on the final build before recording, because P1 is changing the Discord wording. Recheck shots 2 and 3 too, because P1 has removed real email addresses from the axios replay.

"Add caption" means text you add in the video editor. "On screen" means text the app shows.

## Before recording

1. Use Node.js 22.15 or newer. Off camera, set the Produck key and one model key with `MODEL_ID` in `.env.local`.
2. Record from a production build, so no development badge appears. In PowerShell, open the repository folder and run these commands in the same window:

   ```powershell
   npm ci
   npm run build
   $env:PHANTOM_SINGLE_PROCESS = "1"
   $env:ALERTS_ENABLED = "true"
   $env:DISCORD_WEBHOOK_URL = "https://example.invalid/not-a-real-webhook"
   npm start
   ```

   Then open http://localhost:3000. Keep the fake webhook address exactly as written and never use a real one. The preview only needs a value to be set, and nothing is posted. Press Ctrl+C to stop the server.
3. Record only the browser window at 1440 x 900 or larger. Hide bookmarks, notifications and other tabs. Never show `.env.local`, a terminal with keys or a downloaded trace. Traces can contain publisher email addresses.
4. Rehearse "Old npm stack" with the lodash 4.17.20 row, which shots 5 to 7 use. Check that:
   - the row says "Known advisory"
   - "Investigate further" shows an "Alternative explanation". P1 saw one from the model in a live run. If "Not found" mentions the model, a fixed rule picked the explanation instead, so check the model settings.
   - "Preview Discord message" shows the exact message

   Live data changes. If lodash no longer fits, pick another "Known advisory" row that does, and update shots 5 to 7.
5. Open [eval/README.md](../eval/README.md) on GitHub in a second tab, scrolled to "Results".
6. If you trim waiting time, add the caption "Wait trimmed".

## Timeline

| Shot | Time | Length | Subject |
| --- | --- | ---: | --- |
| 1 | 0:00 to 0:10 | 10 s | Opening |
| 2 | 0:10 to 0:25 | 15 s | REPLAY: report |
| 3 | 0:25 to 0:42 | 17 s | REPLAY: evidence |
| 4 | 0:42 to 0:57 | 15 s | Live scan |
| 5 | 0:57 to 1:10 | 13 s | Live evidence |
| 6 | 1:10 to 1:27 | 17 s | Investigate further |
| 7 | 1:27 to 1:39 | 12 s | Discord preview |
| 8 | 1:39 to 1:54 | 15 s | Evaluation |
| 9 | 1:54 to 2:00 | 6 s | Close |

## Shots

### 1. Opening (0:00 to 0:10)

- **Clicks:** none. Start on the home page.
- **On screen:** "See what changed before you upgrade"
- **Add caption:** PhantomSBOM
- **Voice-over:** "Advisories describe problems people have already found. PhantomSBOM also shows what changed in a release, before you upgrade."

### 2. REPLAY: report (0:10 to 0:25)

- **Clicks:** "Preset", then "Axios replay, 31 March 2026", then "Start replay". Scroll to "Findings".
- **On screen:** the banner "REPLAY Offline metadata, cutoff 2026-03-31 01:01 UTC", then "1 package needs review"
- **Add caption, for all of shots 2 and 3:** REPLAY: offline reconstruction, not a live scan
- **Voice-over:** "This is a replay, not a live scan. It rebuilds the metadata of two compromised axios releases from March 2026. The advisory check is off."

### 3. REPLAY: evidence (0:25 to 0:42)

- **Clicks:** "View evidence" on axios 1.14.1. Scroll slowly through "What changed" to "Coverage". Then click "Close evidence" and hold on the axios 0.30.4 row.
- **On screen:** "REPLAY" at the top of the panel, "Suspicious release", "Triage score 100 of 100", then the 0.30.4 row with "Incomplete" and "Partial score 55 of 100"
- **Voice-over:** "Version 1.14.1 has five signals, including a different publishing method and a new dependency with an install script. The other release stays incomplete, because key data is missing."

### 4. Live scan (0:42 to 0:57)

- **Clicks:** "New scan", then "Preset", then "Old npm stack", then "Start scan". Show "Agent activity" while it runs.
- **On screen:** "Scanning: Old npm stack", then entries labelled "Produck search", "Produck call" and "Direct call"
- **Add caption:** Live scan. REPLAY has ended.
- **Voice-over:** "Now a live scan of old npm packages. Produck finds and calls the advisory service. Release metadata comes directly from npm, and each call is labelled."

### 5. Live evidence (0:57 to 1:10)

- **Clicks:** scroll to "Findings", then "View evidence" on lodash 4.17.20. Pause on "Published advisories", then on "Coverage".
- **On screen:** "Known advisory", "lodash", the advisory ID, its fixed version if listed, and "Could not check"
- **Add caption:** Live scans so far: known advisories, no suspicious release
- **Voice-over:** "This is lodash, with its published advisories and any gaps. Our live scans found known advisories like this, but no suspicious release."

### 6. Investigate further (1:10 to 1:27)

- **Clicks:** in the same panel, scroll to "Investigation", then "Investigate further". Pause on "Alternative explanation", then scroll to "Not found" and "Calls made".
- **On screen:** "This does not change the verdict or score.", "Alternative explanation", "Not found"
- **Add caption:** GitHub is not connected, by choice
- **Voice-over:** "I can ask for more. GitHub isn't connected, by choice, so releases and issues are unavailable, and it says so. Any model explanation comes from a fixed list and never changes the verdict."
- **Note:** if "Alternative explanation" reads "None recorded", the package has no signals. That is a normal result, but go back to rehearsal and choose a row that has one.

### 7. Discord preview (1:27 to 1:39)

- **Clicks:** in the same panel, scroll to "Discord alert", then "Preview Discord message". Hold on the message. Do not click "Approve and send".
- **On screen:** "Exact message" and the expiry time. Check the other wording after P1's change.
- **Add caption:** Preview only. No Discord sender exists.
- **Voice-over:** "This is the exact Discord message a person would review. It's only a preview. Sending isn't built, so nothing is posted."

### 8. Evaluation (1:39 to 1:54)

- **Clicks:** switch to the second tab with the "Results" table. Hold still.
- **On screen:** the results table from `eval/README.md`
- **Add caption:** 0 flagged out of 11 completed, 9 incomplete. Tested commit d068261.
- **Voice-over:** "We tested twenty current releases, chosen before scoring. Zero were flagged out of eleven completed, and nine were incomplete. It's a small sample, not a false alarm rate."

### 9. Close (1:54 to 2:00)

- **Clicks:** switch back to the app tab.
- **On screen:** the live report
- **Add caption:** PhantomSBOM, and the public repository link once it is confirmed
- **Voice-over:** "PhantomSBOM: the evidence, and the gaps, before you upgrade."

## If something goes wrong

- **The live scan has no known advisory, or Produck is unavailable:** record again later. Do not use a sample report or the replay as a live result.
- **"Investigate further" is refused or fails:** show the message as it appears, or record again. Do not describe a result you did not get.
- **The preview is unavailable:** run the commands again from step 2 of "Before recording" and start a new scan. Previews expire after two minutes.
- **A suspicious release appears in the live scan:** stop and have a person check it. Then update the caption and voice-over in shot 5, and the live scan statements in the README and write-up.

## Before publishing

A person watches the whole video and checks that:

- REPLAY is visible throughout shots 2 and 3
- no key, webhook address or email address is visible
- nothing says or suggests that a Discord message was sent
- the evaluation wording matches [eval/results.json](../eval/results.json)
- the video is two minutes or less
