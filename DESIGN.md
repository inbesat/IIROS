# What the judge should see

A developer checks an authorized lockfile. The left pane shows what changed across releases, the right pane shows which services the agent actually discovered and used. Selecting a finding opens evidence, gaps and a suggested review step. The tool reads metadata and never changes the target.

## Three distinct modes

- Sample uses invented data for UI development. Keep a permanent SAMPLE banner. Disable alerts and real trace exports.
- Replay uses offline, source-attributed reconstructed metadata for the two March 2026 Axios releases. Keep REPLAY visible from selection through final report. Separate later reconstruction sources from contemporaneous evidence. Record an explicit UTC cutoff per case. Exclude later advisories, commentary and later release metadata. No live calls or alerts. If a fact cannot be dated or verified, leave it unknown.
- Live uses authorized GitHub inputs or pasted manifests. Resolve exact versions from locks first. Query discovered services through Produck MCP. Direct registry or raw GitHub reads have separate labels. Keep unsupported checks visible. When no release triggers an investigation, permit a user-selected evidence review within budget.

## Decisions in this edition

The JSON is a revised team spec derived from v1.1. CONTRACTS.md governs integration details. Public reports add context only, with no points, so the LLM cannot influence the deterministic score. The computed score is a triage aid, never a probability. Do not infer an unused dependency from metadata alone. Do not claim a manual publish from missing data. Missing fields and failed calls do not establish absence.

Use the signal weights in the JSON. A known matching advisory takes priority. Otherwise mark essential missing checks incomplete, then use the threshold. In replay, advisory checks intentionally excluded by design are labelled disabled. Never recommend a rollback when checks are incomplete. Present suggested versions for review only.

## Scope and evidence

Read package-lock.json, yarn.lock, pnpm-lock.yaml, package.json, uv.lock, poetry.lock, Pipfile.lock and pinned requirements.txt. Use at most 500 distinct entries, report truncation, and limit deep review to 15 by default. Ignore remote file references and untrusted scripts. Never forward raw uploads, private repository contents or credentials to the LLM. Use only approved public metadata. Sanitize trace fields before streaming or storage.

Evaluate two reconstructions and 20 preselected comparison releases. Pin the list before measuring. Report initial results, incomplete cases, median duration and changes after tuning separately. A flag is a potential false alarm until reviewed. Two related replays do not establish general accuracy. A compromised trusted publishing pipeline may leave provenance intact.
