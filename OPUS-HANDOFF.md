# Handoff · submission pass

Working notes for whoever continues this branch. No secrets.

- **Branch:** `fix/submission-final`, started from `origin/main` at `3a1dd46`. Local only. Not pushed.
- **Baseline:** 554 of 554 tests, 100 of 100 saved evaluation cases, 56 of 57 browser tests in an outside audit.

| Phase | State | Main files |
| --- | --- | --- |
| 1. Review, core checks and extra evidence counted apart | Done, tested | `src/lib/report/outcome.ts`, `src/components/findings/`, `src/app/api/agent.ts` |
| 2. Copy buttons | Done, tested | `src/components/agents/copy-commands.tsx`, `tests/ui/agents.spec.ts` |
| 3. Lockfile reasons and version conflicts | Done, tested | `src/lib/parsers/lock-choice.ts`, `src/lib/parsers/reconcile.ts` |
| 4. Counts and units | Done, tested | `src/lib/report/outcome.ts`, `src/components/findings/report-view.tsx` |
| 5. Repeated GitHub failures | Done, tested | `src/lib/agent/pipeline.ts`, `src/lib/agent/repository.ts` |
| 6. Live checks | Done from a local production build. The deployed site needs a login | `traces/submission-*`, `demo/submission-mcp-*`, `produck-check.md` |
| 7. Six widths | Done | `tests/ui/widths.spec.ts` |
| 8 and 10. Documents and submission material | Done | README, write-up, shot list, checklist, deployment guide |
| 9. Fresh install and all checks | Done, all exit codes 0 | See [FINAL-AUDIT.md](FINAL-AUDIT.md) |

## Results

555 of 555 main tests, 17 of 17 evaluation tests, 69 of 69 browser tests, 100 of 100 saved evaluation cases. Types, lint and the build pass. The same results came from a new folder after `npm ci`.

## Blocked or left for a person

- The deployed site asks for a login, so its scans, replay and MCP tools were not checked. It still runs `main` without this branch.
- Produck returns HTTP 502 for the GitHub repository record. Archived status stays unknown.
- GitHub releases and tags need an account connection in Produck, which the team chose not to make.
- Two real email addresses are in old commits of `fixtures/axios-replay.ts`. Decide before going public.
- Two Discord pictures show the old name.
- Do not touch the other worktrees: `PhantomSBOM-Agents`, `PhantomSBOM-P1-Worktree` and `PhantomSBOM-P3-Worktree`.

## Next action

Push this branch, open a pull request into `main`, merge it, and log in to the deployed site to run the [deployment checks](DEPLOYMENT.md#check-the-deployment). Then record the video with [the shot list](demo/shot-list.md).
