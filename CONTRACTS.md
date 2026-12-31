# Integration agreement • 1.2

P1 translates data_contracts_and_schemas in phantomsbom.spec.json into Zod and inferred TypeScript in src/lib/schemas/scan.ts. Export ScanRequest, SSEStreamEvent, DependencyRiskReport, ProduckTraceExport and PackageFinding. Validate samples before merging. Keep changes coordinated and versioned.

## Module boundary

P1 owns src/lib/schemas/ports.ts. Publish exact types, sample adapters and a fake in samples/ before merging baseline. P2 implements the following exports behind these interfaces. All async calls accept cancellation via ctx.signal. No cyclic imports.

| Export | Input | Returns |
|---|---|---|
| src/lib/parsers/index.ts parseInput | ScanRequest, ctx | Promise of dependencies and skipped counts |
| src/lib/agent/presets.ts loadPreset | presetId | typed manifest or offline replay cases |
| src/lib/advisories/index.ts checkAdvisories | dependencies, ctx | Promise of per-key advisory lists and coverage |
| src/lib/registry/index.ts inspectRelease | dependency, ctx | Promise of release, earlier baseline, repo facts and gaps |
| src/lib/agent/scoring.ts scoreRelease | release evidence | signals, capped score and missing checks, synchronous |
| src/lib/parsers/diff-generator.ts suggestFix | dependency, evidence, advisories | PackageFinding remediation, synchronous |

Dependency carries ecosystem, name, exact version or null, declaredRange, sourceFile, isDirect and versionSource. Key by ecosystem + name + version or declared range. Preserve multiple versions. P1 owns ctx with signal, emit, readMetadata and callDiscovered. P2 owns registry-specific parsing. P1 owns all transport, validated read-only requests, service selection, deadlines and trace recording. No arbitrary user URLs or model-authored executable code. Use bounded server-owned templates with validated inputs.

## Transport

POST /api/scan accepts the JSON request including a discriminated input and optional limits. Validate before opening a stream. Invalid input returns 400 JSON {message}. Stream text/event-stream via fetch POST, each frame data: followed by JSON {type,payload} and a blank line. Handle UTF-8 chunks and split frames. Begin with phase_update. Finish successful or partial runs with exactly one final_report then trace_ready then close. Fatal stream error has recoverable=false then close. Cancellation aborts upstream work. Do not stop reading at final_report.

POST /api/investigate accepts {scanId, packageKey} for a completed live run in the same session. Return {investigation} using the report shape plus sanitized events as a sibling events array. Enforce five distinct investigations per run and eight tool calls per release, including retries. Never modify the verdict. Expired state returns 410. Use session-bound TTL storage suitable for deployment or disable stateful features visibly.

POST /api/alert/discord preview accepts {action:"preview",scanId,packageKey}. Return {previewId,message,expiresAt}. Approval accepts {action:"approve",previewId}. Bind the immutable preview to session, scan and server-configured destination. Require explicit approval, limit mentions, expire quickly, prevent duplicate sends and return {status,via}. No automatic fallback on ambiguous delivery. Disabled by default. Tests use a fake sender only.

## UI and acceptance

Use summary counts for mutually exclusive package verdicts. Track omitted deep checks separately. Unknown exact version means incomplete, no version-specific claim. Score 1–39 with adequate coverage displays Below alert threshold, zero displays No signals found. Group those rows in a Below threshold count. List rows with changes apart from rows without. Take every whole-report claim from src/lib/report/outcome.ts, and show missing coverage beside findings. The optional target.notes field, added 1 January 2027, holds scope and input notes that are not gaps. Older reports without it stay valid. Incomplete checks remain visible even for known advisories. Use null when byte or token measurements are unavailable. Label estimates. Phase, direct and MCP events share ordering. Show recovery only after a real corrected retry succeeded.

Baseline must include samples/report.json, samples/events.json, a validated partial example, test adapters, and npm scripts dev, test, typecheck, lint and build. Samples are explicitly identified by the sample loader and filenames or accompanying README. No secrets in samples.
