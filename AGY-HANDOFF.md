# AGY Handoff · Production stabilization

- **Branch:** `fix/final-stabilization-iiros` (started from `origin/main` at `5fa34a94e7239be977d911daf17b6310884cb7bf`)
- **Remote note:** GitHub reports repo moved from `Phantom-.git` to `https://github.com/inbesat/IIROS.git` (local `origin` left unchanged).
- **Status:** All independent code, test, build, browser teardown, MCP, and doc tasks completed locally. **Nothing pushed, merged, or deployed.**

## Completed changes

1. **P0 — Scan-scoped GitHub authorization suppression** (`src/lib/mcp/routes.ts`, `src/lib/mcp/context.ts`, `src/lib/schemas/scan.ts`, `src/lib/agent/pipeline.ts`, `src/components/scan/activity.tsx`):
   - Extracted `authPolicy` during Produck route discovery (`searchTemplate()` + `discovery` schema).
   - Added scan-scoped suppression (`authSuppressed`, `authVerified`, `auth403Count`, single-flight `probing` map):
     - HTTP 401 suppresses that route immediately (and sibling routes sharing `provider:managed`/`oauth`/`connected` policy) with **no retry**.
     - HTTP 403 suppresses only after 2 consecutive 403s on the same route (single resource-specific 403 followed by 200 resets counter).
     - HTTP 404 and 429 never trigger auth suppression; 502/503/504 keep 1 bounded transient retry.
     - Single-flight probing prevents concurrent workers from firing a wave of unauthorized requests before the first probe settles.
     - Suppressed calls do not consume execution budget or emit `mcp_execute`, and are tracked in optional `activity.skippedAuth` / `activity.skippedBudget` / `activity.cached` fields.
     - One consolidated recoverable notice is emitted per suppressed scope.
2. **P0 — Deterministic regression tests** (`tests/integration/auth-suppression.test.ts`):
   - 16 tests covering persistent 401 across 33 packages (executes only once), success→401, concurrent 401 storm, single 403 vs consecutive 403s, 404, 429, 502 retry/recovery vs persistent 502, `connect_required`, cached shared repo metadata, new-scan reset, managed vs public GitHub/OSV/Exa independence, budget accounting, cancellation while waiting on probe, and honest missing-evidence/no-recovery reporting.
3. **P1 — Default live repository preset** (`src/lib/agent/presets.ts`, `src/lib/agent/presets.test.ts`, `tests/integration/phase4.test.ts`):
   - Switched `LIVE_REPO_URL` from `https://github.com/jsdom/jsdom` to `https://github.com/surikov/webaudiofont` (verified public, active, supported). Full URL input for `jsdom/jsdom` remains supported.
4. **P1 — Documentation & audit sync** (`README.md`, `DEPLOYMENT.md`, `SUBMISSION-CHECKLIST.md`, `FINAL-AUDIT.md`, `produck-check.md`, `demo/write-up.md`):
   - Updated production URL (`https://iiros-cn8x.onrender.com/`), MCP endpoint (`https://iiros-cn8x.onrender.com/api/mcp`), clone URL (`IIROS.git`), merged PR status, test counts, and live probe/suppression findings.

## Verification results

- `npm run typecheck` — PASS
- `npm run lint` — PASS (0 errors, 9 pre-existing warnings in `private/`)
- Main tests (`{tests,src}/**/*.test.ts`) — **590/590 PASS** (0 skipped)
- Evaluation tests (`eval/*.test.ts`) — **17/17 PASS** (0 skipped)
- Combined (`{tests,src,eval}/**/*.test.ts`) — **607/607 PASS** (0 skipped)
- `eval/run.ts --check` — **100/100** saved observations reproduced identically
- `npm run build` — PASS
- `npm run test:ui` (`PLAYWRIGHT_CHANNEL=msedge`, 4 workers) — **94/95 PASS** (1 timeout flake in `tests/ui/intro.spec.ts:5` under 4-worker load); `intro.spec.ts` passed **3/3** standalone. Runner exited cleanly with zero listeners left on ports 3100/3101.
- Fresh `npm ci` — not re-run (no `package.json` or `package-lock.json` changes).
- Live production MCP (`https://iiros-cn8x.onrender.com/api/mcp`) — initialized cleanly, advertised `check_package` and `check_manifest`, and completed `check_package` for npm `lodash@4.17.20` (`stop_and_review`, score `25`, 4 advisories, `osv` HTTP 200, 11 s).
- Bounded local live scan (`surikov/webaudiofont` on new code) — 17.5 s, 20/20 entries, 20/20 advisories, 4 known / 1 suspicious / 5 incomplete / 10 no-signal, **6 searches, 4 executions** (`osv` 200 ×1, `exa` 200 ×1, `github` 401 ×2), **`skippedAuth: 19`**, **`cached: 3`**, `quirksHealed: 0`.

## Remaining external items / blockers

- **GitHub managed authorization inside Produck** returns HTTP 401 (`composio_tool_failed`) on `tags`, `releases`, `issues`, and `repository`. Code now suppresses redundant calls cleanly per scan, but restoring GitHub evidence requires connecting/fixing GitHub inside Produck.
- **Changes are local only** on `fix/final-stabilization-iiros`. Push, merge PR to `main`, and let Render redeploy to activate the fixes on `https://iiros-cn8x.onrender.com/`.
- **Optional:** decide whether to re-enable `DEMO_PASSWORD` in Render after judging to protect Produck credits.
- **Unchanged deferred items:** two real email addresses in old commits of `fixtures/axios-replay.ts`; two older Discord preview screenshots show the old name.

## Exact next action

Review the diff on `fix/final-stabilization-iiros`, commit, push, open/merge a PR into `main`, verify Render redeploys `https://iiros-cn8x.onrender.com/`, and re-check one live scan on the deployed site.
