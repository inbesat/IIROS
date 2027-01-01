# Submission checklist

Produck Quackathon. Deadline: 1 January 2027, 8 PM IST. Team target: 6 PM IST.

The app is deployed on Render from `main`. The final branch reaches it only after its pull request is merged. Nothing has been submitted yet. Tick a box only after someone has checked it.

## 1. Repository

- [x] Pull requests 31, 32, 33 (`fix/final-cleanup`), 35 (`fix/about-summary-parallel`) and 36 (`chore/rename-iisor-to-iiros`) are merged into `main`
- [ ] Review and merge the final stabilization branch (`fix/final-stabilization-iiros`) into `main`
- [ ] Decide about the two real email addresses in old commits of `fixtures/axios-replay.ts`. See [DEPLOYMENT.md](DEPLOYMENT.md#before-you-make-it-public)
- [ ] Make the repository public, or give the judges access
- [ ] Open it in a private browser window. Check that the README images and links work
- [ ] Clone it into a new folder and run `npm ci`, `npm test` and `npm run build`

## 2. Credentials and accounts

- [ ] `.env.local` is not in the repository, in the video or in any upload
- [ ] The Produck credit balance covers rehearsals, recording and judging
- [ ] The model provider has a monthly spending limit
- [ ] Optional: connect GitHub in Produck. This may change what the scan can check, so rehearse again and update the documents

## 3. Live demo

- [ ] Rehearse the [shot list](demo/shot-list.md) on the final build
- [ ] The Old npm stack scan shows OSV under "Successful services via Produck" or "Services through Produck"
- [ ] The axios replay shows 100 for 1.14.1 and "Incomplete" with 55 for 0.30.4
- [ ] A coding agent lists both tools and `check_package` answers for lodash 4.17.20
- [ ] `node demo/mcp.mjs` works against the recording server, as the fallback

## 4. Video

- [ ] Under three minutes, target 2:40
- [ ] All items under "Before publishing" in the shot list are checked
- [ ] Uploaded, and the link opens in a private window

## 5. Write-up and screenshots

- [ ] [demo/write-up.md](demo/write-up.md) fits the length limit in the submission form
- [ ] [Screenshots](demo/screenshots) match the version you submit
- [ ] Every number still matches the [evaluation](eval/README.md) and the [traces](traces/README.md)

## 6. Deployment

- [ ] After the merge, Render shows the latest `main` commit as live at https://iiros-cn8x.onrender.com/
- [ ] The settings match [DEPLOYMENT.md](DEPLOYMENT.md#environment). Set `ALERTS_ENABLED` to `true` only to show the Discord preview
- [ ] Decide whether to keep `DEMO_PASSWORD` unset (open judging access) or set it and share it privately with judges
- [ ] Open the site a few minutes early. On the free plan it sleeps, and the first request can answer 503
- [ ] Complete the deployment checks on https://iiros-cn8x.onrender.com/ (including phone viewport and MCP endpoint `https://iiros-cn8x.onrender.com/api/mcp`)
- [ ] If the deployment is not shared, say so in the form and link the video instead

## 7. Sensitive files

- [ ] `private/`, `*.log` and `.env.local` are ignored and not committed
- [ ] No raw browser logs or unreviewed traces are attached to the submission

## 8. Submit

- [ ] Read the current rules and required fields on the submission portal
- [ ] Add the repository link, video link, write-up and team members
- [ ] Submit before 6 PM IST
- [ ] Save the confirmation, with a screenshot and the time
