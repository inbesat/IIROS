# Trace examples

Real output from production builds on 2026-12-31 and 2027-01-01. Only a final line break was added. For invented data, see `samples/`.

| File | Scan | Result |
| --- | --- | --- |
| `submission-stack.json` | Old npm stack preset, live, on `fix/submission-final` | Four packages with known advisories. OSV answered. 2 searches, 7 calls, 4 direct npm reads, 3 failed GitHub calls, 0 recoveries, 11,057 ms |
| `submission-investigation.jsonl` | A follow-up on lodash 4.17.20 from the same scan | GitHub issues, Exa and the model answered. GitHub releases need an account connection. The repository record failed twice |
| `submission-repository.json` | github.com/surikov/webaudiofont, live, on `fix/submission-final` | 18 packages in 20 releases: four releases with known advisories, one suspicious, five incomplete, ten with no alert, of which one is below the threshold. 6 searches, 6 calls, 28 direct calls, 10 failed calls, 0 recoveries, 18,025 ms |
| `screenshot-v6-stack.json`, `screenshot-v6-repository.json` | The same two inputs, scanned again for the current pictures | The same counts, in 8,784 ms and 16,311 ms |
| `iisor-final-stack.json` | Old npm stack preset, live, on `fix/iisor-final` | Four packages with known advisories. OSV answered. 2 searches, 7 calls, 4 direct npm reads, 3 failed GitHub calls, 0 recoveries, 9,491 ms |
| `iisor-final-investigation.jsonl` | A follow-up on lodash 4.17.20 from the same scan | GitHub issues, Exa and the model answered. GitHub releases need an account connection. The repository record failed twice with HTTP 502 |
| `iisor-final-repository.json` | github.com/surikov/webaudiofont, live, on `fix/iisor-final` | 18 packages in 20 releases: four releases with known advisories, one suspicious, five incomplete, ten below threshold. OSV and Exa answered. 6 searches, 6 calls, 28 direct calls, 10 failed calls, 0 recoveries, 17,916 ms |
| `screenshot-v5-stack.json`, `screenshot-v5-repository.json` | The same two inputs, scanned again for an earlier set of pictures | The same counts, in 9,117 ms and 18,556 ms |
| `latest-live-scan.json` | Old npm stack preset, live, at `f36a0d8` | Four packages with known advisories. Only OSV answered through Produck. 2 searches, 7 calls, 4 direct npm reads, 3 failed GitHub calls, 0 recoveries, 8,609 ms |
| `latest-investigation.jsonl` | A follow-up on lodash 4.17.20 from the same scan, one event per line | GitHub issues, Exa and the model answered. GitHub releases need an account connection. The repository record failed twice with HTTP 502 |
| `latest-repository.json` | github.com/surikov/webaudiofont, live, at `f36a0d8` | 20 packages: four packages with known advisories, one suspicious release, five incomplete, ten below threshold. OSV and Exa answered. 6 searches, 6 calls, 26 direct calls, 8 failed calls, 0 recoveries, 20,757 ms |
| `latest-project-summary.jsonl` | "About this project" for the same repository, a separate request | README, Exa and the model answered. GitHub failed twice with HTTP 502 |
| `screenshot-v4-stack.json` | Old npm stack preset, live, at `be4c148`, behind the two Discord pictures and an earlier set of the others | Four packages with known advisories. 2 searches, 7 calls, 4 direct npm reads, 3 failed GitHub calls, 0 recoveries, 10,473 ms |
| `screenshot-v3-stack.json` | A second run of the Old npm stack preset, at `f36a0d8`, behind an earlier set of screenshots | Four packages with known advisories. 2 searches, 7 calls, 4 direct npm reads, 3 failed GitHub calls, 0 recoveries, 8,854 ms |
| `final-stack.json` | Old npm stack preset, live | Four known advisories. OSV and GitHub answered through Produck. 2 searches, 8 calls, 4 direct npm reads, 3 failed calls, 0 recoveries, 8,885 ms |
| `final-investigation.jsonl` | A follow-up on lodash 4.17.20 from the same scan, one event per line | Public issues and repository record read through GitHub. Releases need an account connection. One model call |
| `screenshot-stack.json`, `screenshot-investigation.jsonl` | The same two steps at `52203a1`, behind an earlier set of screenshots | Four known advisories. Only OSV answered through Produck. GitHub refused every public read with HTTP 403. 2 searches, 8 calls, 4 direct npm reads, 4 failed calls, 0 recoveries, 5,924 ms |
| `live-npm-stack.json` | Old npm stack preset, live, at `d742410` | Four known advisories |
| `live-repository.json` | github.com/surikov/webaudiofont, live, at `d742410` | Four known advisories, seven incomplete, nine below threshold. Five entries were over the review limit |
| `missing-produck-key.json` | Old npm stack preset on a server without a Produck key, at `389d346` | Four incomplete. No Produck call was made or counted |
| `replay-axios.json` | Axios replay, offline, at `389d346` | One suspicious release, one incomplete. No network call |

The [screenshots](../demo/screenshots) were retaken on `fix/submission-final`. The landing page was retaken on `fix/final-cleanup`. The two Discord preview pictures are older, from `be4c148`, because alerts stayed off this time. Their message begins with the old name, and it now begins with IISOR. The replay image is offline.

Replies from the MCP server are separate scans with their own IDs. They are saved as [package](../demo/submission-mcp-example.json) and [manifest](../demo/submission-mcp-manifest.json) examples, not as traces. [One more](../demo/iisor-mcp-outage.json) was made while Produck was down. The other two `iisor-mcp-` files are from the day before. The two `latest-mcp-` files are older and have no `outcome` or `totals`.

In `submission-repository.json` and `iisor-final-repository.json`, four of the ten failures are GitHub calls and six are optional dependency files. In the older `latest-repository.json`, four of the eight failures are GitHub calls and four are optional dependency files that could not be read, which is normal when a repository does not have them.

The two `final-` files were saved just before commit `24fd418`, from the code that became it.

A trace lists stages, searches, calls, durations and counts. By design it holds no keys, code, package names, repository names, publisher names or email addresses. `scanId` is random, and the server forgets it after 15 minutes. Byte and token counts are `null` because they were not measured.

`activity` separates services that were selected, attempted and successful. The older files do not have it. A follow-up investigation has its own events, so its calls are never added to the scan's counts.

## Reading a failed call

Some repository lookups are `failed`. GitHub answered with a redirect, refused the read, or the five-second limit for archived status ended. In files saved before commit `5134c22`, a refused read has no `statusCode`, because the app did not read it yet. A recovery is counted only when a retry succeeded. None of these files contains one.

`tests/integration/release.test.ts` checks every file against the trace schema and checks the totals against the events.
