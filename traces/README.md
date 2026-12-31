# Trace examples

Real output from production builds on 2026-12-31. Only a final line break was added. For invented data, see `samples/`.

| File | Scan | Result |
| --- | --- | --- |
| `final-stack.json` | Old npm stack preset, live | Four known advisories. OSV and GitHub answered through Produck. 2 searches, 8 calls, 4 direct npm reads, 3 failed calls, 0 recoveries, 8,885 ms |
| `final-investigation.jsonl` | A follow-up on lodash 4.17.20 from the same scan, one event per line | Public issues and repository record read through GitHub. Releases need an account connection. One model call |
| `screenshot-stack.json`, `screenshot-investigation.jsonl` | The same two steps on the final code, behind the [screenshots](../demo/screenshots) | Four known advisories. Only OSV answered through Produck. GitHub refused every public read with HTTP 403. 2 searches, 8 calls, 4 direct npm reads, 4 failed calls, 0 recoveries, 5,924 ms |
| `live-npm-stack.json` | Old npm stack preset, live, at `d742410` | Four known advisories |
| `live-repository.json` | github.com/surikov/webaudiofont, live, at `d742410` | Four known advisories, seven incomplete, nine below threshold. Five entries were over the review limit |
| `missing-produck-key.json` | Old npm stack preset on a server without a Produck key, at `389d346` | Four incomplete. No Produck call was made or counted |
| `replay-axios.json` | Axios replay, offline, at `389d346` | One suspicious release, one incomplete. No network call |

The two `final-` files were saved just before commit `24fd418`, from the code that became it.

A trace lists stages, searches, calls, durations and counts. By design it holds no keys, code, package names, repository names, publisher names or email addresses. `scanId` is random, and the server forgets it after 15 minutes. Byte and token counts are `null` because they were not measured.

`activity` separates services that were selected, attempted and successful. The older files do not have it. A follow-up investigation has its own events, so its calls are never added to the scan's counts.

## Reading a failed call

Some repository lookups are `failed`. GitHub answered with a redirect, refused the read, or the five-second limit for archived status ended. In files saved before commit `5134c22`, a refused read has no `statusCode`, because the app did not read it yet. A recovery is counted only when a retry succeeded. None of these files contains one.

`tests/integration/release.test.ts` checks every file against the trace schema and checks the totals against the events.
