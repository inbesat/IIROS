# Trace examples

These are real files from the **Download trace** button, saved on 2026-12-31 from production builds. The two live files come from commit `d742410`, the other two from `389d346`. Only a final line break was added. For invented data, see `samples/`.

| File | Scan | Result |
| --- | --- | --- |
| `live-npm-stack.json` | Old npm stack preset, live | Four known advisories |
| `live-repository.json` | github.com/surikov/webaudiofont, live | Four known advisories, seven incomplete, nine below threshold. Five entries were over the review limit |
| `missing-produck-key.json` | Old npm stack preset on a server without a Produck key | Four incomplete. No Produck call was made or counted |
| `replay-axios.json` | Axios replay, offline | One suspicious release, one incomplete. No network call |

A trace lists stages, searches, calls, durations and counts. By design it holds no keys, code, package names, repository names, publisher names or email addresses. `scanId` is random, and the server forgets it after 15 minutes. Byte and token counts are `null` because they were not measured.

In the live traces, some repository lookups have the status `failed`. GitHub answered with a redirect or "not found", or the five-second limit for archived status ended. GitHub is not connected in Produck, so tag, release and advisory routes that need it are refused.

`tests/integration/release.test.ts` checks these files against the trace schema.
