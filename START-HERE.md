# PhantomSBOM • team kit 1.2

One shared repository, three PCs. Every role ZIP contains an identical shared/ backup. Only the lead copies the CONTENTS of shared/ to the root of a new, empty PhantomSBOM repo, once. The standalone Shared ZIP contains those same files at its root. Never overlay a teammate's clone with another ZIP. The repository becomes authoritative after first commit. Keep phase prompts outside Git.

## Lead only

Create a blank GitHub repo with no auto-generated README. Invite both teammates. Open a terminal in the new local folder containing these shared files. Replace REPO_URL with your actual GitHub URL.

    git init -b main
    git add .gitignore .env.example *.md phantomsbom.spec.json
    git diff --cached --stat
    git commit -m "Share PhantomSBOM team baseline"
    git remote add origin REPO_URL
    git push -u origin main

## Everyone

Teammates clone with git clone REPO_URL PhantomSBOM then cd PhantomSBOM. The lead stays in the existing folder. Each person runs ONLY their branch command from TEAM.md, for example

    git switch -c feat/backend
    git status -sb

Open that clone in your coding agent. Paste MASTER-PROMPT.md once and wait for its summary. Then paste your role's prompts one at a time. Each numbered file is a complete message. Phase numbers are local to each role. Read TEAM.md for sync points. After a context reset repeat the master, give the last handoff, then resume the pending phase.

## Publish a milestone manually

Review git status and git diff. Stage only owned paths with git add followed by their names. Inspect git diff --cached for secrets, then

    git commit -m "Describe milestone"
    git push -u origin HEAD

Open a PR to main. P1 reviews tests and merges. With a clean working tree on your feature branch, sync after each shared merge.

    git fetch origin
    git merge origin/main

If a conflict crosses ownership, coordinate with the owner before resolving. Never force push. After baseline, run npm ci in the reviewed app root when the lockfile changes. Never do this in an uploaded project. No API keys needed for UI and fixture work.

## Finish

Use the January 1, 2027 6 PM IST internal target, two hours before the deadline in the team's kickoff notes. Verify current portal instructions. Prepare a public repo, short write-up and a video under three minutes. Verify public access and keep the submission receipt.
