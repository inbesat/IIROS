# Deployment

Nothing has been deployed yet. A person follows these steps after the release PR is merged.

## Before you make it public

1. **Protect the Produck credits.** A large scan can use 80 Produck calls, so one visitor can use the daily limit of 1,000 calls, or a 500-credit free plan, within minutes. Set `DEMO_PASSWORD` as described under [Password](#password). Without it the app has no login. Watch the credit balance during the demo.
2. **Set the spend limits** listed under [Spending](#spending). The code cannot set them.
3. **Decide about the Git history.** Older commits of `fixtures/axios-replay.ts` contain two real email addresses, which are also in npm's public records and news reports. Commits also show their authors' addresses. Making the repository public publishes both. Removing them means rewriting history, which the whole team must agree on.

## What the host must provide

| Need | Reason |
| --- | --- |
| One long-running Node process, exactly one instance | Reviews, previews, rate limits and daily limits live in memory |
| Node 22.15 or newer. Tested on 24.14.1 only | `engines` has no upper limit, so pin the version at the host |
| Streaming responses of at least 45 seconds, without buffering | Scans stream their progress |
| The original `Host` header | Reviews refuse a request whose `Origin` does not match it |
| HTTPS | The session cookie is `Secure` when the page is served over HTTPS |
| Outbound HTTPS | To agentic.tryproduck.com, registry.npmjs.org, pypi.org, raw.githubusercontent.com and api.groq.com |
| 512 MB of memory | Measured peak was 143 MB with three scans at once, on Windows |

Do not use serverless functions or more than one instance for the full app. If you must, leave `PHANTOM_SINGLE_PROCESS` unset. Scans and replays still work, reviews and alerts turn off, and each instance then has its own limits.

## Environment

Set these at the host. Never commit them.

| Variable | Value | Without it |
| --- | --- | --- |
| `PRODUCK_API_KEY` | Secret | Live scans finish, but every entry is incomplete |
| `GROQ_API_KEY` | Secret, optional | Explanations follow fixed rules |
| `MODEL_ID` | `openai/gpt-oss-20b` | Same |
| `PHANTOM_SINGLE_PROCESS` | `1` | Reviews and alert previews are off |
| `ALERTS_ENABLED` | `false` | Alerts are off |
| `DEMO_PASSWORD` | Secret, long and random | Anyone with the link can use the app |

Leave `DISCORD_WEBHOOK_URL` unset. No sender exists, so approving an alert never sends anything.

## Password

When `DEMO_PASSWORD` is set, every page, file and API route asks for the user name `demo` and that password. Everything else works as before. An empty value means no login. Restart after changing it.

- **Use HTTPS.** Basic Auth sends the password with every request, and only HTTPS hides it.
- **Use a long random password.** Wrong guesses are not limited. For example, run `node -p "crypto.randomBytes(18).toString('base64url')"`.
- **Type it into the browser's login box.** An address like `https://demo:password@host` leaves the password in the browser history and stops scans from starting.
- **Check the host's health check.** An HTTP check gets 401. Use a port check instead, or one that accepts 401.
- **Everyone shares one login.** To shut people out, change the password and restart. Browsers have no log out button, so close the browser to end a session.

The app never logs the password or puts it in a response or trace.

## Deploy

Any host that meets the table works. On Render, for example, create a web service with these settings:

| Setting | Value |
| --- | --- |
| Branch | `main`, with automatic deploys off |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm run start` |
| Instances | 1 |
| Extra variable | `NODE_VERSION=24.14.1` |

`npm run start` listens on all addresses and uses the host's `PORT`. Render's free plan stops after 15 idle minutes and takes about a minute to wake. It also forgets open reviews and the day's limits, so open the page shortly before a demo.

## Check the deployment

1. The page loads over HTTPS. It asks for the login first, and a wrong password gets 401.
2. The Axios replay shows REPLAY, 1 suspicious release and 1 incomplete.
3. The Old npm stack preset finishes with known advisories. This uses Produck calls.
4. Investigate further on lodash finishes. "Explanation uses signal rules" means Groq was not used.
5. Preview Discord message says alerts are not enabled.
6. Stop ends a running scan, and Download trace saves a file.
7. The page works on a phone.

## Roll back

1. **Turn off paid calls first if there is a problem.** Remove `PRODUCK_API_KEY` and `GROQ_API_KEY`, then restart. Replays keep working, and live scans report incomplete. `traces/missing-produck-key.json` shows this state.
2. **Return to the previous version.** Redeploy the last good commit. Render's Deploys page has a Rollback button, which also turns automatic deploys off.
3. **Undo it in Git.** On a new branch, run `git revert -m 1 <merge commit>`, then open a PR. Do not force-push.
4. **If a key may have leaked,** revoke it at the provider first, then set a new one.

There is no database, so nothing needs restoring. A restart ends running scans, forgets reviews and resets the daily limits. The last commit before this release is `c374b1d`. Its replay still shows the real email addresses in the API response.

## Spending

| Limit | Value | Set by |
| --- | --- | --- |
| Calls per scan, including later investigations | 80 | Code |
| Investigations | 5 per scan, 8 calls each | Code |
| Produck calls | 1,000 per UTC day | Code, resets on restart |
| Groq calls | 25 per UTC day, 512 output tokens each | Code, resets on restart |
| Produck plan | Free: 500 credits, no card. Pro: $10 a month for 2,000 | Account owner |
| Groq monthly limit | Blocks calls at the amount you choose. Paid plans only | Organization owner, under Settings, Billing, Limits |

Plan details were read on 2026-12-31. Produck does not say on its pricing page how many credits one call uses, so compare the balance before and after a scan.

## Abuse controls

| Control | Checked on a running server |
| --- | --- |
| 12 scan requests a minute for the whole server, including invalid ones | The 13th got 429 |
| 3 scans at once | The 4th got 429 |
| Login on every page, file and API route while `DEMO_PASSWORD` is set | 401 without it |
| 1 MiB per scan, 4 KiB per review request | Larger requests got 400 |
| JSON only on every route, and the page's own origin for reviews and alerts | Others got 400 |
| No choice of provider, model or address in a request | Got 400 |
| Reviews belong to one browser session for 15 minutes | Tests only |

The limits are shared, not per visitor, so one person can block everyone else. The app sets no Content-Security-Policy or frame headers. Add them at the host if it stays public.

## Release checklist

- [ ] All three roles tested the same `main` commit
- [ ] The Git history decision is made, before the repository becomes public
- [ ] The repository has a README and a licence. It has neither today
- [ ] Produck credits are enough for the demo and judging
- [ ] A Groq limit is set, or the account is on the free plan
- [ ] `DEMO_PASSWORD` is set at the host, and shared only with people who need it
- [ ] Keys are set at the host only, `ALERTS_ENABLED` is `false` and the instance count is 1
- [ ] Every step under "Check the deployment" passes on the public address
- [ ] Someone has tried one rollback
- [ ] The video is under three minutes and labels samples and replays
- [ ] The current portal instructions were read, and the submission receipt was saved
