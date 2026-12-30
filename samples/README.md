# PhantomSBOM 1.2 baseline handoff

All six JSON files are synthetic SAMPLE data. No credentials, network or services are required. The two tool names represent the contract surface. No calls were made to produce these samples. Keep SAMPLE visible, disable alerts and disable real trace export. The replay pair demonstrates the offline shape and a UTC cutoff only. It is unrelated to the historical Axios reconstructions.

| loadSample argument | Report | Complete transcript |
| --- | --- | --- |
| complete | report.json | events.json |
| incomplete | incomplete-report.json | incomplete-events.json |
| replay | replay-report.json | replay-events.json |

Use `loadSample` from `samples/index.ts` for validated copies with display flags. Read all frames through trace_ready. The incomplete pair has a recoverable error. An unrecoverable error terminates a stream without a report or trace. Sample traces remain internal to the sample viewer. Do not import test adapters into live code.

## P2 and P3 exports

| Path | Available exports |
| --- | --- |
| src/lib/schemas/scan.ts | ScanRequest, SSEStreamEvent, TraceEvent, DependencyRiskReport, ProduckTraceExport, PackageFinding, ScanTranscript |
| Same file, components | PresetId, ManifestFilename, Ecosystem, VersionSource, Verdict, Coverage, Advisory, Signal, RepoMetadata, Remediation, Investigation |
| Same file, review and errors | InvestigationRequest, InvestigationResponse, AlertRequest, AlertPreview, AlertApproval, ApiError |
| src/lib/schemas/ports.ts | packageKey, Dependency, Failure, Result, ApiFailure, ParsedInput, MetadataRequest, DiscoveryRequest, ScanContext, AdvisoryCheck, AdvisoryResults, Release, ReleaseEvidence, ScoreResult, ReplayCase, Preset, DetectionPorts, ReviewPorts |
| samples/fakes.ts | fakeContext, fakeDetection, fakeReview |

P2 implements the six DetectionPorts methods at the paths in CONTRACTS.md. Use packageKey for dependency maps and investigation selection. It serializes the tuple of ecosystem, name and version or declared range. Pass ctx.signal through async work. Validate unknown transport data before using it. A failed lookup preserves missing coverage. The fake parser always returns the incomplete example. The fake replay preset has no historical cases. Review fakes deny all actions.

P3 takes ownership of the placeholder layout, page and stylesheet after baseline merge. Use the report summary for counts and target.notChecked for omitted deep checks. Render unavailable measurements as unknown. Approval and investigation exports are data contracts only. No routes or live integrations ship here.

## Lead PR checklist

- [ ] Confirm feat/backend is based on the planning commit. Review the Phase 1 files separately if still uncommitted.
- [ ] Review package.json and package-lock.json together. Run npm ci in the app root only. Node 24 was used locally. Node 22.13+ is required for this toolchain.
- [ ] Run npm test, npm run typecheck, npm run lint and npm run build. Check the SAMPLE placeholder with npm run dev.
- [ ] Review git status and stage only owned files. Inspect the staged diff for secrets and verify .env.local, generated output and prompt files are excluded.
- [ ] Confirm no frozen planning file changed. Track the ESLint 9 deprecation until the Next lint plugins support ESLint 10.
- [ ] Human lead opens the baseline PR, reviews and merges it, then shares the merged commit hash. All three roles sync main before consuming the baseline. P1 waits for the Phase 3 prompt.
