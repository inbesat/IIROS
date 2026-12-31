# PhantomSBOM audit v3

Branch fix/final-audit-v3 in E:/PhantomSBOM-Shared. Clean starting checkout 6e834e7 was already merged into df3a46b8361fa110c3e822b8bc9033a70521b6f8. Verified remote main by git ls-remote and created this branch there. Includes MCP and eight manifest formats. No AGENTS.md found. Other worktrees untouched.

## In progress

Baseline logs v3base*.log record exit codes for npm run typecheck, npm run lint, npm test, evaluation tests and offline check, npm run test:ui -- --workers=2 (includes npm run build). Playwright uses TEMP/phantom-audit-browser. Keep logs local. Never print .env or send messages, deploy, submit or push.

Owners for this pass are merging (P4–5), context (P2–3), tools (P6–7) and lead (integration, live evidence, evaluation, UI and docs). Remaining order is integrate focused fixes, commit tested source, append unique frozen evaluation, collect sanitized live artifacts, rerun release suite, update submission docs and commit. Preserve all earlier runs and traces.

## Baseline update

TypeScript and ESLint exit 0. Playwright's production build succeeded and both protected and unprotected servers started. Main tests executing. Previous three frozen runs read and preserved (11, 4, 11 completions). All three use hash 2cca5d6c9f322e5cdde7b8a6a6c6d7f34526eb02510fddc91a05dc889cceefa3. Existing credentials available. Added local demo/mcp.mjs SDK client for same-session evidence. Planned fix for missing Exa retry accounting, preserve original 45 s evaluation method.

## Baseline complete

All exits 0. npm test 446/446, eval tests 16/16, zero skipped, eval/run.ts --check 20/20 identical. npm run test:ui -- --workers=2 built the production app then passed 36/36 in 4.2 minutes. Fixed Exa retry spending cap and verified tests/integration/search-budget.test.ts (1/1). Added real API browser test for long conditional declarations and empty lock. Next run suite after parser, agent and context integration.

## Handoff to Opus — user requested switch

Read the original full brief, which is kept outside this repository. Continue on fix/final-audit-v3. No external publishing, changes to credentials, messages or scanned package installation. Preserve working changes and historical captures.

- cef30a5 Exa retry cap and baseline. dab5779 identity validation, neutral web/issue leads, UI and regression tests. ff54a8b lock reconciliation, registry checks, PyPI uncertainty, structured MCP outputs, demo/mcp.mjs. f36a0d8 API documentation.
- Focused suites passed 93 context, 115 parser/integration, 45 registry/SDK (including 12 SDK), 1 budget. Overlap, do not add together. Intermediate production build passed (v3prebuild.log), typecheck and focused lint passed. Final suite still required. README.md and DEPLOYMENT.md partially edited and uncommitted.
- At handoff 20:35 IST Dec 31 the unique audit-v3 live evaluation was running, 15/20 logged. Do NOT duplicate. Session 99984 runs evaluation then npm run build. Inspect v3live.log, eval/results.json, eval/evidence.json and v3build.log for EXIT 0. Tested HEAD f36a0d8. Keep all runs. Evaluation retains original 45s deadline.
- Two PowerShell jobs already queued after v3build.log EXIT 0. Session 88500 starts loopback production on port 3198 with PHANTOM_SINGLE_PROCESS=1 and ALERTS_ENABLED=true. Session 53077 waits 12 seconds then runs node --env-file=.env.local demo/mcp.mjs --save and --manifest --save with PORT=3198, then node --experimental-strip-types private/v3review.mjs using PLAYWRIGHT_BROWSERS_PATH=$env:TEMP/phantom-audit-browser. Look for v3package.log, v3manifest.log, v3review.log. Jobs may stop if app closes. Check files and listener before reruns. Stop only this audit server when done, before next build.
- Expected demo/latest-mcp-example.json and demo/latest-mcp-manifest.json use AgentResponse from src/app/api/agent.ts (validate structuredContent, node --conditions=react-server --experimental-strip-types). Keep in demo because all JSON under traces must be ProduckTraceExport. Expected traces/latest-live-scan.json, latest-investigation.jsonl, latest-project-summary.jsonl and latest-repository.json plus demo/screenshots/*.png. Inspect all actual files before accepting. Browser script uses Old npm stack, lodash follow-up, surikov/webaudiofont and offline replay. If interrupted, resume only missing sections. Never overwrite prior genuine traces. private/review.mjs predates this pass, leave it alone. private/v3review.mjs is temporary. No v3 live provider claims until verified.
- Finish phases 8–14. Check MCP results, traces, provider limitations, screenshot quality and privacy. Recheck earlier trace totals. Run complete final suite per prompt and verify exit codes. Baseline matching browser installed in TEMP/phantom-audit-browser. New Playwright conditional upload + empty lock test tests/ui/audit-v3.spec.ts and web labels need actual full run. Run builds sequentially, machine 8GB. Check all relative links. Update README (old evaluation section, include actual structured output), DEPLOYMENT, FINAL-AUDIT, SUBMISSION-CHECKLIST, produck-check, demo/write-up, demo/shot-list (2:40 MCP first, separate browser session), eval/README and traces/README. Review staged changes, commit results/docs/tracker, git diff --check and clean status. Provide 20-item report + issue mapping.

## Opus pass, phases 8 to 14

All queued jobs from the handoff had finished with EXIT 0, so none was rerun. The audit server on port 3198 was stopped after use.

- Reviewed every source change since df3a46b against the audit. No new code defect found, so no source file changed in this pass.
- Fresh evaluation audit-v3 kept beside the other three (d67de9e). 14 completed, 6 incomplete, 0 flagged. All 80 saved cases rescore the same.
- Live captures validated against their schemas and checked for addresses and secrets (26fba08).
- Retook two screenshots. One had been taken before the first call appeared, the other was cropped during a fade. The scan behind them is traces/screenshot-v3-stack.json.
- Rewrote the final audit, write-up, demo script, evaluation, trace and Produck notes. Removed the openclaw claim, which had no saved trace.
- Final results are in FINAL-AUDIT.md.

Left for the team: push, pull request, merge, deployment check, video and submission.

## Follow-up, same day

- `9ebdb0c` compares Python releases with the previous one on source builds. `f50eec0` accepts a project's own website. Fifth evaluation run `python-comparison` on `f50eec0`: 18 completed, 2 incomplete, 0 flagged.
- Main tests 490/490, evaluation tests 16/16, browser tests 37/37, type check and lint clean, 100 of 100 saved cases rescore the same.
