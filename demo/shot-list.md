# Demo script and shot list: 2 minutes 40 seconds

The limit is three minutes. Rehearse on the final build before recording.

"On screen" is text the app or terminal shows. "Caption" is text you add in the video editor.

## Before recording

1. Use Node.js 22.15 or newer. Off camera, set `PRODUCK_API_KEY`, `MODEL_ID` and one model key in `.env.local`. Leave `DEMO_PASSWORD` unset for the local recording.
2. Build and start the app off camera. In PowerShell, in the repository folder:

   ```powershell
   npm ci
   npm run build
   $env:PHANTOM_SINGLE_PROCESS = "1"
   $env:ALERTS_ENABLED = "false"
   npm start
   ```

   Open http://localhost:3000. Press Ctrl+C to stop the server afterward.
3. Connect your coding agent off camera and check that it lists both tools. For Claude Code:

   ```powershell
   claude mcp add --transport http iisor http://localhost:3000/api/mcp
   ```

4. Open the agent in a new, empty folder with a clean screen. Record that window and the browser window only. Never show `.env.local`, the server terminal, account details or the developer tools.
5. A full page load plays the IISOR intro. Keep it for shot 1 only. In every other tab, press Escape to skip it before recording.
6. Use a browser window of 1440 x 900 or larger. Hide bookmarks, notifications and other tabs.
7. Before recording the browser part, run the Old npm stack scan and a scan of `https://github.com/surikov/webaudiofont` in two tabs. Leave both reports open. A review session lasts 15 minutes, so record shot 6 within that time.
8. Open [eval/README.md](../eval/README.md) on GitHub in another tab, scrolled to "Results".
9. In rehearsal, a package check and the Old npm stack scan each took under 10 seconds, and the repository scan about 21. If you trim a wait, add the caption "Wait trimmed".

The agent's check and the browser scans are separate scans with separate IDs. Never say that the browser shows the agent's scan.

## Timeline

| Shot | Time | Length | Subject |
| --- | --- | ---: | --- |
| 1 | 0:00 to 0:15 | 15 s | The problem |
| 2 | 0:15 to 0:40 | 25 s | A coding agent calls `check_package` |
| 3 | 0:40 to 1:05 | 25 s | What Produck did |
| 4 | 1:05 to 1:30 | 25 s | REPLAY: axios, offline |
| 5 | 1:30 to 1:55 | 25 s | Repository scan in the dashboard |
| 6 | 1:55 to 2:15 | 20 s | Investigate further |
| 7 | 2:15 to 2:30 | 15 s | Gaps and the human decision |
| 8 | 2:30 to 2:40 | 10 s | Evaluation and trace |

## Shots

### 1. The problem (0:00 to 0:15)

- **Preparation:** reload the home page, so the intro waits with "Click or press any key to play".
- **Action:** click once and let the intro play. It takes about three seconds.
- **On screen:** "IISOR", "Is It Really Opensource?", then "See what ACTUALLY changed!"
- **Caption:** IISOR
- **Say:** "Coding agents install packages for us. When a release is compromised, the advisory comes later. But the release itself has often already changed. IISOR checks for that first."
- **If it fails:** this page needs no service. Reload it.

### 2. A coding agent calls check_package (0:15 to 0:40)

- **Preparation:** the agent is connected and its window is empty.
- **Optional opening, 3 seconds:** the homepage section "Use it from your coding agent", with the command in view. Its example is a saved reply, so never call it live.
- **Action:** type "I want to add lodash 4.17.20. Check it with IISOR first. Do not install anything." Let the tool call run.
- **On screen:** the `check_package` call, then `stop_and_review` and the advisory IDs
- **Caption:** Live call through MCP. Nothing is installed.
- **Say:** "Here an agent wants to add an old lodash. Before it installs anything, it calls our tool, check package. The answer is stop and review. There are four published advisories, and the publisher changed since the previous release."
- **If it fails:** run `node demo/mcp.mjs` in a clean terminal instead. It makes the same call. If the live services are down, show [the saved reply](latest-mcp-example.json) with the caption "Saved reply, 31 December 2026".

### 3. What Produck did (0:40 to 1:05)

- **Preparation:** the finished Old npm stack report is open in the browser.
- **Action:** open "Agent activity". Move slowly over one "Produck search", one "Produck call" and one "Direct call". Then scroll to "What the agent used".
- **On screen:** the goal, the candidates, the selected service "osv", "Completed HTTP 200", and the counts
- **Caption:** A separate live scan in the dashboard
- **Say:** "This is a separate scan in the dashboard, so you can see the steps. We give Produck a goal, known vulnerabilities for a version. It finds OSV. We check the route against an approved list, and only then call it. npm data comes straight from npm, and it's labeled direct. Calls that failed are counted too."
- **If it fails:** if OSV is down, the entries say "Incomplete". Show that and say so, or show [latest-live-scan.json](../traces/latest-live-scan.json) as a saved trace.

### 4. REPLAY: axios, offline (1:05 to 1:30)

- **Preparation:** a new tab on the home page, with the intro skipped.
- **Action:** choose "Preset", keep "Axios replay, 31 March 2026", click "Start replay". Choose "Developer" above the report. Click "View evidence" on axios 1.14.1 and scroll through "What changed". Close it and hold on the 0.30.4 row.
- **On screen:** the REPLAY banner, "Suspicious release", "Triage score 100 of 100", then "Incomplete" and "Partial score 55 of 100"
- **Caption, for the whole shot:** REPLAY: offline reconstruction, not a live scan
- **Say:** "This is an offline replay of the axios incident from March 2026, rebuilt from public reports. The publishing method changed, and a dependency only hours old arrived with an install script. It scores one hundred. The second release stays incomplete, because key evidence is missing."
- **If it fails:** the replay needs no network. Restart the server and record again.

### 5. Repository scan in the dashboard (1:30 to 1:55)

- **Preparation:** the finished `surikov/webaudiofont` report is open, with "Developer" chosen.
- **Action:** hold on the headline and receipt, scroll to "About this project" and hold, then scroll to the counts and "Findings".
- **On screen:** the headline and receipt, "Written by AI from available repository information", "Unverified project links", the four verdict counts
- **Caption:** Live scan of a public repository
- **Say:** "You can also scan a whole repository. A model writes a short summary of the project, and it can't touch a verdict. Fixed rules score every package. Here some have published advisories, and some are incomplete because a check couldn't finish."
- **If it fails:** if the summary is missing, skip its sentence. If the counts differ from rehearsal, describe what is on screen. As a last resort show [the saved screenshot](screenshots/repository.png) and call it saved.

### 6. Investigate further (1:55 to 2:15)

- **Preparation:** the Old npm stack report, less than 15 minutes old, with the lodash evidence open.
- **Action:** click "Investigate further". Scroll from "Alternative explanation" to "Not found" and "Next step".
- **On screen:** "This does not change the verdict or score."
- **Caption:** GitHub releases need an account connection we have not made
- **Say:** "I can ask for more context. It looks at GitHub issues and searches the web through Produck. Headlines are leads to read, never proof. And it tells me what it couldn't reach."
- **If it fails:** a refused read appears under "Not found". That is a valid result, so show it. If the session has expired, scan again.

### 7. Gaps and the human decision (2:15 to 2:30)

- **Preparation:** the agent window from shot 2, scrolled to its answer.
- **Action:** highlight `notChecked` and `humanReview`. If the agent does not print them, open the saved reply.
- **On screen:** `"humanReview": "stop_before_install"` and `"notChecked"`
- **Caption:** A person decides
- **Say:** "Back to the agent. The answer also lists what was not checked, and it says that a person should review this before installing. The suggested version isn't verified either, and it tells you that."
- **If it fails:** use [the saved reply](latest-mcp-example.json) with the caption from shot 2.

### 8. Evaluation and trace (2:30 to 2:40)

- **Preparation:** the evaluation tab is open.
- **Action:** click "Download trace" in the report, then switch to the evaluation tab.
- **On screen:** the results table for all five runs
- **Caption:** Latest run: 0 flagged of 18 completed, 2 incomplete
- **Say:** "Every scan exports its trace. In our latest test, eighteen of twenty releases completed with no flags. Two were incomplete, and we say so."
- **If it fails:** open `eval/README.md` from the local folder in a Markdown viewer.

## Before publishing

Watch the whole video and check that:

- it is under three minutes
- REPLAY is visible for all of shot 4
- no key, server log, account detail or email address is visible
- the agent did not install anything
- nothing suggests that the agent and browser scans are the same scan
- saved material is labelled as saved
- the service names and counts you say match what is on screen
- the evaluation wording matches [eval/results.json](../eval/results.json)
