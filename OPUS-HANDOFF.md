# Handoff · final cleanup

Working notes for whoever continues this branch. No secrets.

- **Branch:** `fix/final-cleanup`, started from `origin/main` at `4650a50`. Pull requests 31 and 32 are merged.
- **Baseline:** 555 of 555 main tests, 17 of 17 evaluation tests, 69 of 69 browser tests, 100 of 100 saved evaluation cases.

| Phase | State | Main files |
| --- | --- | --- |
| 1. Repository answers reused after the lookups stop | Done, tested | `src/lib/agent/pipeline.ts`, `tests/integration/archived-status.test.ts` |
| 2. Repositories that cannot be scanned | Done, tested | `src/lib/report/repository-problem.ts`, `src/lib/parsers/index.ts`, `src/components/scan/repository-help.tsx` |
| 3. Findings browser test split by width | Done, tested three times | `tests/ui/findings.spec.ts` |
| 4. GitHub failure types | No defect found, more cases tested | `tests/integration/failures.test.ts` |
| 5. Fresh install and all checks | Done, all exit codes 0 | See [FINAL-AUDIT.md](FINAL-AUDIT.md) |
| 6. Deployed site | Blocked by the login | |

## Results

573 of 573 main tests, 17 of 17 evaluation tests, 95 of 95 browser tests, 100 of 100 saved evaluation cases. Types, lint and the build pass. The same results came from a new folder after `npm ci`.

## Blocked or left for a person

- The deployed site asks for a login, so its scans, replay and MCP tools were not checked.
- Produck returned HTTP 502 for the GitHub repository record on 1 January 2027. Archived status stays unknown.
- GitHub releases and tags need an account connection in Produck, which the team chose not to make.
- Two real email addresses are in old commits of `fixtures/axios-replay.ts`. Decide before going public.
- Two Discord pictures show the old name.
- Do not touch the other worktrees: `PhantomSBOM-Agents`, `PhantomSBOM-P1-Worktree` and `PhantomSBOM-P3-Worktree`.

## Next action

Push this branch, open a pull request into `main`, merge it, and log in to the deployed site to run the [deployment checks](DEPLOYMENT.md#check-the-deployment). Then record the video with [the shot list](demo/shot-list.md).
