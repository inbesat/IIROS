# PhantomSBOM audit v3

Branch fix/final-audit-v3 in E:/PhantomSBOM-Shared. Clean starting checkout 6e834e7 was already merged into df3a46b8361fa110c3e822b8bc9033a70521b6f8. Verified remote main by git ls-remote and created this branch there. Includes MCP and eight manifest formats. No AGENTS.md found. Other worktrees untouched.

## In progress

Baseline logs v3base*.log record exit codes for npm run typecheck, npm run lint, npm test, evaluation tests and offline check, npm run test:ui -- --workers=2 (includes npm run build). Playwright uses TEMP/phantom-audit-browser. Keep logs local. Never print .env or send messages, deploy, submit or push.

Owners for this pass are merging (P4–5), context (P2–3), tools (P6–7) and lead (integration, live evidence, evaluation, UI and docs). Remaining order is integrate focused fixes, commit tested source, append unique frozen evaluation, collect sanitized live artifacts, rerun release suite, update submission docs and commit. Preserve all earlier runs and traces.

## Baseline update

TypeScript and ESLint exit 0. Playwright's production build succeeded and both protected and unprotected servers started. Main tests executing. Previous three frozen runs read and preserved (11, 4, 11 completions). All three use hash 2cca5d6c9f322e5cdde7b8a6a6c6d7f34526eb02510fddc91a05dc889cceefa3. Existing credentials available. Added local demo/mcp.mjs SDK client for same-session evidence. Planned fix for missing Exa retry accounting, preserve original 45 s evaluation method.

## Baseline complete

All exits 0. npm test 446/446, eval tests 16/16, zero skipped, eval/run.ts --check 20/20 identical. npm run test:ui -- --workers=2 built the production app then passed 36/36 in 4.2 minutes. Fixed Exa retry spending cap and verified tests/integration/search-budget.test.ts (1/1). Added real API browser test for long conditional declarations and empty lock. Next run suite after parser, agent and context integration.
