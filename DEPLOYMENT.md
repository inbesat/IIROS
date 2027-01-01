# Deployment

The team has deployed the app on Render at https://iiros-cn8x.onrender.com/ (MCP endpoint: `https://iiros-cn8x.onrender.com/api/mcp`), which redeploys when `main` changes. Merge only reviewed and tested changes, and repeat [the checks](#check-the-deployment) after each deploy. A redeploy restarts the app, so avoid merging during a demo.

The deployment currently runs without `DEMO_PASSWORD` (open access for judging). If `DEMO_PASSWORD` is enabled later, leave the Render health check path empty because the login answers 401. The manual steps under [Deploy](#deploy) are for a host you run yourself.

## Before you make it public

1. **Protect the Produck credits.** A scan can use up to 400 outside calls, many of them to Produck, so one visitor can use the daily limit of 1,000 Produck calls, or a 500-credit free plan, within minutes. Set `DEMO_PASSWORD` as described under [Password](#password). Without it the app has no login. Watch the credit balance during the demo.
2. **Set the spend limits** listed under [Spending](#spending). The code cannot set them.
3. **Decide about the Git history.** Older commits of `fixtures/axios-replay.ts` contain two real email addresses, which are also in npm's public records and news reports. Commits also show their authors' addresses. Making the repository public publishes both. Removing them means rewriting history, which the whole team must agree on.

## What the host must provide

| Need | Reason |
| --- | --- |
| One long-running Node process, exactly one instance | Reviews, previews, rate limits and daily limits live in memory |
| Node 22.15 or newer. Tested on 24.14.1 only | `engines` has no upper limit, so pin the version at the host |
| Streaming responses of at least 60 seconds, without buffering | Scans stream their progress |
| The original `Host` header | Reviews refuse a request whose `Origin` does not match it |
| HTTPS | The session cookie is `Secure` when the page is served over HTTPS |
| Outbound HTTPS | To agentic.tryproduck.com, registry.npmjs.org, pypi.org, raw.githubusercontent.com and the selected model host (api.groq.com or api.openai.com) |
| 512 MB of memory | The largest npm records (next, vite, typescript and five more) in one scan peaked at about 270 MB on Windows, without the web server, with Node's heap capped at 160 to 256 MB. Without a cap it reached 367 MB, so set `NODE_OPTIONS=--max-old-space-size=256` on a 512 MB host. That value also applies to the build, which can then run out of memory. Give the build its own limit: `npm ci --include=dev && NODE_OPTIONS=--max-old-space-size=1536 npm run build` |

Do not use serverless functions or more than one instance for the full app. If you must, leave `PHANTOM_SINGLE_PROCESS` unset. Scans and replays still work, reviews and alerts turn off, and each instance then has its own limits.

## Environment

Set these at the host. Never commit them.

| Variable | Value | Without it |
| --- | --- | --- |
| `PRODUCK_API_KEY` | Secret | Live scans finish, but every entry is incomplete |
| `GITHUB_TOKEN` | Optional fine-grained read-only PAT (public repo metadata only) | Recursive tree discovery uses unauthenticated `api.github.com` (60 req/hr shared per IP) instead of 5,000 req/hr; falls back to root manifests on rate limit |
| `GROQ_API_KEY` | Secret, optional | Explanations follow fixed rules |
| `OPENAI_API_KEY` | Optional alternative if Groq is unset | No OpenAI calls |
| `MODEL_ID` | Provider model ID, e.g. `openai/gpt-oss-20b` on Groq | Explanations follow fixed rules |
| `PHANTOM_SINGLE_PROCESS` | `1` | Reviews and alert previews are off |
| `ALERTS_ENABLED` | `false` | Alerts are off |
| `DEMO_PASSWORD` | Secret, long and random | Anyone with the link can use the app |

Set `ALERTS_ENABLED` to `true` only to show previews. There is no production sender or approval control. No webhook is needed.

## Sessions and restarts

- A finished live scan is kept in memory for 15 minutes, 32 scans at most. It holds the findings needed for follow-up, not the pasted file.
- A random `HttpOnly`, `SameSite=Strict` cookie ties a scan to one browser. It is `Secure` when the page uses HTTPS.
- A Discord preview lasts two minutes. Nothing can be sent.
- A restart ends running scans, forgets every session and resets the rate and daily limits. Users see "This scan has expired" and can scan again.

## Password

When `DEMO_PASSWORD` is set, every page, file and API route asks for the user name `demo` and that password. Everything else works as before. An empty value means no login. Restart after changing it.

- **Use HTTPS.** Basic Auth sends the password with every request, and only HTTPS hides it.
- **Use a long random password.** Wrong guesses are not limited. For example, run `node -p "crypto.randomBytes(18).toString('base64url')"`.
- **Type it into the browser's login box.** An address like `https://demo:password@host` leaves the password in the browser history and stops scans from starting.
- **Check the host's health check.** An HTTP check gets 401. Use a port check instead, or one that accepts 401.
- **Everyone shares one login.** To shut people out, change the password and restart. Browsers have no log out button, so close the browser to end a session.

The app never logs the password or puts it in a response or trace.

## Deploy

1. Record the previous artifact, commit and environment configuration securely. Check out the approved revision in a fresh app directory on Node 24.14.1.
2. Run `npm ci --include=dev`, `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. Store the complete app including .next, public assets and runtime modules.
3. Inject the server variables above at runtime. Use a single supervised instance. Run `npm run start -- --hostname 127.0.0.1 --port 3000` behind a local TLS proxy. Forward Host and original protocol. Disable response buffering and caching for /api. Set the upstream read timeout to at least 75 seconds.
4. Before routing demo traffic, perform the checks below. Reject the release if progress arrives only at completion or private routes bypass authentication.

## Check the deployment

1. The page loads over HTTPS. It asks for the login first, and a wrong password gets 401. Confirm unauthenticated POST /api/scan also returns 401.
2. The Axios replay shows REPLAY, 1 suspicious release and 1 incomplete.
3. The Old npm stack preset streams progress before the report. Confirm OSV execution in the trace or document any outage.
4. Investigate further on lodash finishes. "Explanation uses signal rules" means Groq was not used.
5. Scan `https://github.com/gelenmedya/rustyfiles`. Scanner v2 reads its root `Cargo.toml` (including during an `api.github.com` rate-limit fallback via `raw.githubusercontent.com`) and reports honest Rust comparison gaps.
6. Preview Discord message is unavailable when disabled. When enabled, confirm preview only with no send action.
7. Stop ends a running scan, and Download trace saves a file.
8. The page works on a phone.

### MCP and evidence readiness

Check unauthenticated POST requests to `/api/mcp` and `/api/about` for 401 when protected. Allow Streamable HTTP POST with JSON and event-stream Accept headers. Preserve Host and the original Origin. Keep response buffering off. In a local production rehearsal run `node demo/mcp.mjs` and `node demo/mcp.mjs --manifest`. Verify scan IDs, missing coverage and exact-version handling. Test the deployed URL only after team approval using a configured MCP client. The local SDK example is loopback-only.

Check that the selected project summary shows only matched repository details, and web references are labelled unverified. Check expired reviews after a restart and rehearse the rollback below before sharing access.

### When something fails

| What you see | Cause | What to do |
| --- | --- | --- |
| HTTP 503, or a long first load | A free Render service was asleep | Wait and reload. Open the site a few minutes before a demo |
| "Login required." | `DEMO_PASSWORD` is set | Log in as `demo` |
| Every live entry is incomplete | `PRODUCK_API_KEY` is missing, or Produck is down | Check the key and the Produck status. The axios replay still works |
| "GitHub repository unavailable (provider error, HTTP 502)" | A fault inside Produck. See [produck-check.md](produck-check.md) | Nothing. Verdicts do not depend on it |
| "GitHub ... unavailable because authorization failed" | Produck reports `auth_policy: "managed"` routes as `ready`, but execution returns HTTP 401. Further equivalent calls are skipped for that scan | Connect GitHub inside Produck if needed. OSV, Exa and direct registries continue normally |
| "This scan has expired" | The app restarted, or 15 minutes passed | Scan again |
| A scan stops or fails | Network or time limit | "Try again" repeats the same scan. "New scan" returns to the form |

### Health check

The app has no health route. For a port check, use the app's port. For a full check that spends no credits, run the offline replay and look for `final_report`:

```sh
curl -sN -u "demo:$DEMO_PASSWORD" -H "Content-Type: application/json" \
  -d '{"inputType":"preset","presetId":"preset-axios-replay"}' https://<your host>/api/scan | grep -c final_report
```

It prints `1` when the app works. It counts toward the 12 scans a minute, so run it by hand or every few minutes. It does not test Produck or the model.

## Roll back

1. **Turn off paid calls first if there is a problem.** Remove `PRODUCK_API_KEY` and both model keys, then restart. Replays keep working, and live scans report incomplete. `traces/missing-produck-key.json` shows this state.
2. **Return to the previous version.** Drain traffic, restore the previous artifact and compatible environment, restart one instance and repeat readiness checks before reopening.
3. **Undo it in Git.** On a new branch, run `git revert -m 1 <merge commit>`, then open a PR. Do not force-push.
4. **If a key may have leaked,** revoke it at the provider first, then set a new one.

There is no database, so nothing needs restoring. A restart ends running scans, forgets reviews and resets the daily limits. Save traces before a restart. Recheck provider spend before resuming.

## Spending

| Limit | Value | Set by |
| --- | --- | --- |
| Calls per scan, including later investigations | 400 | Code |
| Investigations | 5 per scan, 10 calls each | Code |
| Produck calls | 1,000 per UTC day | Code, resets on restart |
| Web searches | 50 per UTC day. Shared between investigations and project summaries, including retries | Code, resets on restart |
| Model explanations | 25 per UTC day, 512 output tokens each | Code, resets on restart |
| Project summaries | 100 per UTC day, 900 output tokens each. Successful AI summaries may be cached for an hour | Code, resets on restart |
| Produck plan | Free: 500 credits, no card. Pro: $10 a month for 2,000 | Account owner |
| Groq monthly limit | Blocks calls at the amount you choose. Paid plans only | Organization owner, under Settings, Billing, Limits |

Plan details were read on 2026-12-31. Produck does not say on its pricing page how many credits one call uses, so compare the balance before and after a scan.

## Abuse controls

| Control | Checked on a running server |
| --- | --- |
| 12 scan requests a minute for the whole server, including invalid ones | The 13th got 429 |
| 3 scans at once, including those from coding agents | The 4th got 429 |
| 12 project summaries a minute, 3 at once | Tests only |
| Login on every page, file and API route while `DEMO_PASSWORD` is set | 401 without it |
| 1 MiB per scan, 4 KiB per review request | Larger requests got 400 |
| JSON only on every route, and the page's own origin for reviews and alerts | Others got 400 |
| No choice of provider, model or address in a request | Got 400 |
| Reviews belong to one browser session for 15 minutes | Tests only |

The limits are shared, not per visitor, so one person can block everyone else. The app sets no Content-Security-Policy or frame headers. Add them at the host if it stays public.

See the [submission checklist](SUBMISSION-CHECKLIST.md).
