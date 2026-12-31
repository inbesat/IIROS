# Handoff · final stabilization

Working notes for whoever continues this branch. No secrets.

- **Branch:** `fix/iisor-final`, started from `origin/main` at `e70c301`. Local only. Not pushed.
- **Baseline before any change:** types clean, 523 of 523 tests, 20 of 20 on the latest evaluation run.

| Phase | State | Main files |
| --- | --- | --- |
| Misleading results | Done, tested | `src/lib/report/outcome.ts` and the findings components |
| Lockfile choice | Done, tested | `src/lib/parsers/lock-choice.ts`, `src/lib/parsers/index.ts` |
| optionalDependencies, counts, preset scope | Done, tested | `src/lib/parsers/index.ts`, `src/lib/report/outcome.ts`, `src/lib/agent/pipeline.ts` |
| Branding | Done, tested | `src/proxy.ts`, `src/app/api/review.ts`, `src/app/api/agent.ts`, `src/components/scan/status.ts` |
| Produck failures | Done, tested | `src/lib/mcp/context.ts`, `src/lib/agent/repository.ts` |
| Evaluation check for all runs | Done, 100 of 100 | `eval/run.ts`, `eval/summary.ts` |
| Produck live check | Done. One route is broken inside Produck | `produck-check.md`, `traces/iisor-final-*`, `demo/iisor-mcp-*` |
| Browser check and pictures | Done at 1440, 1280, 768, 390 and 360 px | `tests/ui/outcome.spec.ts`, `demo/screenshots/` |
| Documents | Done | See [FINAL-AUDIT.md](FINAL-AUDIT.md) |

## Results

537 of 537 main tests, 17 of 17 evaluation tests, 50 of 50 browser tests, 100 of 100 saved evaluation cases. Types, lint and the build pass. The commands are in the README under "Setup".

## Blocked or left for a person

- Produck returns HTTP 502 for the GitHub repository record. Archived status stays unknown.
- GitHub releases and tags need an account connection in Produck.
- Two real email addresses are in old commits of `fixtures/axios-replay.ts`. Decide before going public.
- Two Discord pictures show the old name. They need `ALERTS_ENABLED=true`, which was not allowed here.
- Do not touch the worktrees `PhantomSBOM-P1-Worktree` and `PhantomSBOM-P3-Worktree`.

## Next action

Review this branch, push it, open a pull request into `main`, and check the deployed site after merging. Then record the video with [the shot list](demo/shot-list.md).
