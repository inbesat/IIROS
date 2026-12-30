# Ownership and handoffs

| Role | Branch | Files |
|---|---|---|
| P1 backend | feat/backend | Root setup and lockfile, scripts/, src/lib/schemas/, src/lib/mcp/, src/lib/agent/{orchestrator,prompts}.ts, src/app/api/, samples/, traces/, integration tests, deployment notes |
| P2 detection | feat/detection | src/lib/{parsers,registry,advisories}/, src/lib/agent/{scoring,presets}.ts, fixtures/, eval/, adjacent tests |
| P3 frontend | feat/frontend | src/app/{page.tsx,layout.tsx,globals.css}, src/components/, public/, UI tests, README.md, demo/ |

P1 may scaffold placeholder UI files only before the baseline merge. Then P3 takes ownership. P1 owns shared documentation changes. Request dependencies through P1. Keep prompts outside the repo except MASTER-PROMPT.md.

## Sync points

1. P1 runs the probe. P2 and P3 can do Phase 1 in parallel.
2. P1 Phase 2 publishes a baseline PR with runnable scripts, contracts, samples and stubs. P1 shares the merged commit hash. Everyone updates from main before Phase 2 implementation by P2/P3.
3. P2 and P3 merge independently tested modules via separate PRs. P1 integrates real imports only after those modules land. Use additional small PRs for later changes. Preserve branch history with merge commits while reusing branches.
4. All three test the same integrated commit before the video. P1 reviews the public diff for secrets and submits manually.

Handoff template • Role / branch / commit / tests passed or skipped / sample path or module exports / blocker and owner / next ready phase.
