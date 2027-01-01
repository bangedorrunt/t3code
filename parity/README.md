# Parity corpus — t3code (TS) → Blood port

Phase 0 golden corpus, generator scripts, verification, and ledger for porting t3code to Blood.
Everything in this directory is additive: no upstream TS source is modified.

## Provenance

- Fork: `https://github.com/bangedorrunt/t3code` — branch `parity/golden-corpus`, branched from `blood` at `bb2a0d176651450cb4569048c93c1e684ff8ac47` (2026-12-30T19:08:10-08:00).
- Upstream: `https://github.com/pingdotgg/t3code`.
- Inputs (copied into `parity/inputs/`):
  - `TCOD-3-features.json` — `sha256 3d8373d3483d103852bd05b8df83bce194f77b13948340fd0993f308f5d1299c` (generated 2026-12-31T03:39:01.875Z).
  - `TCOD-3-tests.json` — `sha256 059b0f0e63a2820151aa4f61a9c28e1fa92359f9390b2d1ef95d96bf55c9c7ff` (generated 2026-12-31T03:37:51.469Z).
- Goldens were generated from the TS source tree at the commit above. `sourceCommit`/`sourceTrees` are recorded in each golden's `provenance` and in `ledger.json`.

## Telemetry hard rule (stripped surface)

Per CREW.md / Thanh: **t3code's telemetry/analytics surface is stripped from the port**. Nothing telemetry/analytics/agent-feedback is a parity target. The single source of truth for the strip list is [`scripts/lib/telemetry-strip.mjs`](scripts/lib/telemetry-strip.mjs); it is embedded in `ledger.json#telemetryStripping` and in each golden's `telemetryStripping` block.

**Stripped** (marked `status: "stripped"`, excluded from parity counts):

- Feature `F-SETTINGS-05` "Telemetry, privacy & agent feedback" (event projection, fleet sync, OTLP export, relay tracing, crash reports, install-identity hashing, agent feedback).
- 21 dedicated test/story/e2e files:
  - `apps/desktop/src/telemetry/{DesktopLowPowerMode,DesktopTelemetryPublisher}.test.ts`
  - `apps/server/src/cloud/relayTracing.test.ts`
  - `apps/server/src/feedback/{FeedbackReport,FeedbackService}.test.ts`
  - `apps/server/src/observability/OtlpEndpointCheck.test.ts`
  - `apps/server/src/telemetry/{AnalyticsService,HealthTelemetry,Identify,ProviderDimensions,ProviderUsageAnalytics}.test.ts`
  - `apps/web/src/components/settings/TelemetryExportSettings.browser.test.tsx`
  - `apps/web/src/lib/telemetryFleet.logic.test.ts`
  - `infra/relay/src/mobileTelemetry/sourceMap.test.ts`
  - `infra/relay/stories/AccountDeletionAndTelemetry.story.ts`
  - `infra/task-cache/src/telemetry{,.Auth}.test.ts`
  - `packages/shared/src/{otelEnvironment,telemetryId,telemetryScrub}.test.ts`
  - `scripts/scenarios/corrected-telemetry-url-can-be-tested.e2e.ts`
- 20 pure contract schemas (kept in `schema-catalog.json` with `status: "stripped"` for provenance, excluded from parity):
  - `agentFeedback.ts` (all 6 exports: `AgentFeedbackAnswerInput`, `AgentFeedbackKind`, `AgentFeedbackPreview`, `AgentFeedbackRequestError`, `AgentFeedbackRequestStatus`, `AgentFeedbackTrace`)
  - `settings.ts`: `AgentFeedbackMode`, `TelemetryTier`, `ObservabilitySettings`
  - `relay.ts`: `RelayMobileTelemetrySignal`
  - `server.ts`: `ClientErrorSource`, `OtlpEndpointCheckInput`, `OtlpEndpointCheckResult`, `OtlpEndpointSource`, `OtlpSignal`, `ServerReportClientErrorInput`, `ServerSetTelemetryTierInput`, `ServerTelemetryStatus`, `TelemetryLockSource`, `TelemetryLockedError`
- 12 mixed contract schemas keep their non-telemetry fields but list `strippedFields` (see `schema-catalog.json`): `ServerSettings`, `ServerSettingsPatch`, `ServerSettingsFullWire`, `ClientSettingsSchema`, `ClientServerSettingsPatch`, `ServerObservability`, `DesktopBackendBootstrap`, `ExecutionEnvironmentCapabilities`, `ManagedPolicyLimits`, `ManagedPolicySummaryLimits`, `ServerConfigSettingsUpdatedPayload`, `ShellEnvironmentPatch`.
- 4 RPC methods (kept in `ws-methods.json` with `status: "stripped"`): `server.setTelemetryTier`, `server.checkOtlpEndpoint`, `server.reportClientError`, `agentFeedback.answerRequest`.
- 2 persistence migrations: `108_AgentFeedback`, `121_AgentFeedbackErrorCode`; and table `agent_feedback` (1 of 81 head tables). Kept in `migrations.json`/`schema-head.json` with `status: "stripped"` and stripped-table metadata; `parityMigrations` = 190, `parityTables` = 80.
- 6 mixed-schema fixture cases (`ServerSettings` ×4, `ClientSettingsSchema` ×2): telemetry paths (`agentFeedback`, `telemetryTier`, `observability`) are **removed** from `decodeInput`/`encodeInput`, `expectedEncoded` and `canonicalJson`; `strippedPaths` lists what was removed and `tsExpectedEncodedSha256` records the full TS output hash for audit.

**Kept** (not telemetry):

- `F-SETTINGS-06` local diagnostics (including the self-improvement workflow): logs, local trace spans, resource telemetry (CPU/power/process/history), triage, local mobile startup crash log (`apps/mobile-nitro/.../crashLog.logic.test.ts`), `resourceTelemetry` contracts/RPCs (`server.getResourceTelemetryHistory`, `server.retryResourceTelemetry`, `subscribeResourceTelemetry`), `server.getTraceDiagnostics`, `server.getProcessDiagnostics`.
- Provider usage/limits views (usage quotas, pricing, usage charts, etc.).
- Provider feedback upload: `provider.uploadFeedback`, `ProviderUploadFeedback*` contracts, `threadFeedback` client state (user-initiated provider `/feedback`, not T3 telemetry).
- Capture feedback UI (`captureFeedback`, `NativeCaptureFeedback`).
- `packages/contracts/src/applicationEvent.ts` stays in the orchestration-v2 catalog: it is the core project event store (`project.created` / `project.meta-updated` / `project.deleted`), not telemetry. The telemetry event projection is `apps/server/src/telemetry/eventProjection.ts` (in stripped `apps/server/src/telemetry`).

Mixed test files that contain telemetry-related cases inside otherwise non-telemetry suites (26 files, listed in `ledger.json#telemetryStripping.mixedTestFiles`) stay unported; strip telemetry cases when porting them. `F-SETTINGS-06` carries a note that its OTLP export/endpoint-check slice is part of stripped `F-SETTINGS-05`.

## Android out of parity (waived surface)

Per CREW.md / Thanh (2027-01-02): **Android is removed from the feature/build parity requirement** — "remove android port from our feature/build parity requirement. note that this should be supported by native/pure blood in future." Android-specific entries in `ledger.json` are marked `status: "waived"` with the note `Android out of feature/build parity requirement (Thanh 2027-01-02); future: native/pure Blood` and a waiver record in `ledger.json#waivers` (`waiver-android-2027-01-02`, owner Thanh, approved, review date 2028-01-02). The list lives in [`scripts/lib/android-waiver.mjs`](scripts/lib/android-waiver.mjs) and is embedded in `ledger.json#waivers[0].appliesTo`. Waived entries keep their layers/kind for provenance but are excluded from parity counts (`summary.tests.parityEntries`, `byKind`, `byLayer`, `byStatus`).

- **Waived (25 test entries):** 20 Kotlin/JUnit test files (120 `@Test` annotations) under `apps/mobile/modules/*/android`; 3 `*.android.test.*` files (`AppBar.android.test.tsx`, `Dialog.android.test.tsx`, `voiceTranscription.android.test.ts`); 2 Android-only TS tests (`apps/mobile/src/lib/android-workspace-navigation.test.ts`, `packages/client-runtime/src/device/androidFoldScene.test.ts`).
- **Waived build targets/steps:** `apps/mobile/android` (generated by `expo prebuild --platform android`), `apps/mobile/modules/*/android` (Kotlin native modules + Gradle), `apps/mobile-nitro/android`, `apps/mobile-nitro/Modules/*/android` (8 Nitro modules, Gradle/CMake), `expo run:android`, `eas build -p android`, `nitro-ui android`, `T3_MOBILE_TEST_PLATFORM=android`, `build-libghostty-android.sh`, `icons:export:android`, `.github/workflows/mobile-android-apk.yml`, `.github/actions/build-nitro-android/action.yml`, and the `ktlint`/`detekt` Kotlin lanes of `mobile_native_static_analysis`.
- **Waived Android-only source areas:** Android platform sources (`apps/mobile/src/**/*.android.{ts,tsx}`, `android-workspace-navigation.ts`, `android-workspace-tabs.ts`, `androidFoldScene.ts`, etc.) are listed under `ledger.json#waivers[0].appliesTo.sourceAreas`; `F-MOBILE-01` and `F-MOBILE-02` carry `androidWaiver` + `waivedSourceAreas` (the features stay `unported` for iOS).
- **Waived Android mobile e2e poses/lanes:** the 6 Pixel poses in `scripts/mobile-e2e/poses.ts` (`pixel-10-pro-large-text`, `pixel-fold-folded-dark`, `pixel-fold-unfolded`, `pixel-fold-unfolded-landscape`, `pixel-tablet-portrait`, `pixel-tablet-landscape`) plus the Android lanes of `mobile-e2e` / `mobile-behavior` / `mobile-audit` / `mobile-metrics` / `mobile-showcase` / `mobile-native-client` / `e2e.config.ts`.
- **Not waived:** iOS remains in scope for the mobile phase (mobile/mobile-nitro last). The 3 `scripts/scenarios/mobile-*.e2e.ts` scenarios are iOS-only (`IOS` platform) and stay `unported`; `*.ios.test.*` and cross-platform mobile/mobile-nitro tests stay `unported`. Telemetry stripping is unchanged.
- **Future:** Android support is to be delivered by **native/pure Blood**, not by porting the TS/Expo/Kotlin Android implementation.

## Layout

```
parity/
├── README.md
├── ledger.json                         # 103 features, 2868 test entries (25 Android waived), 55 workspaces, strip + Android waiver inventory
├── inputs/                             # TCOD-3 features.json + tests.json
├── goldens/
│   ├── L1-contracts/
│   │   ├── ws-methods.json             # 262 WS_METHODS + 23 ORCHESTRATION_V2_WS_METHODS = 285 RPCs
│   │   ├── schema-catalog.json         # 2067 exported schemas from 90 contract files
│   │   ├── orchestration-v2-catalog.json
│   │   ├── orchestration-v2-json-schemas.json
│   │   ├── canonical-json-fixtures.json
│   │   └── invalid-input-fixtures.json
│   ├── L2-fixtures/
│   │   ├── catalog.json                # replay registry, fixture dirs, stories, transcripts
│   │   ├── replay-fingerprints.json    # 155 variants + 21 golden file hashes
│   │   ├── ts-run-report.json          # executed TS evidence: 38 files / 728 tests
│   │   └── replay-goldens/             # 21 normalized domain-event/projection goldens
│   └── L5-persistence/
│       ├── migrations.json             # 192-migration manifest + strip metadata
│       ├── schema-head.sql / .json     # statev2 schema at head 192
│       ├── schema-v1-at-54.sql         # state.sqlite V1 schema at migration 54
│       ├── schema-v1-at-52.sql         # V1 seed point
│       ├── schema-fixture-statev2-desktop-launch.sql
│       ├── fixtures.json               # persistence tests, in-repo DB fixture, relay SQL list
│       └── ts-run-report.json          # executed TS evidence: 28 files / 68 tests
└── scripts/
    ├── lib/common.mjs                  # provenance, canonical JSON, golden writer, TS module loader
    ├── lib/telemetry-strip.mjs         # telemetry hard-rule strip list
    ├── extract-l1-ws-methods.mjs
    ├── extract-l1-schemas.mjs
    ├── extract-l1-fixtures.mjs
    ├── extract-l2-catalog.mjs
    ├── capture-l2-replay-goldens.mjs
    ├── capture-l2-execution.mjs
    ├── extract-l5-persistence.mjs
    ├── capture-l5-execution.mjs
    ├── extract-ledger.mjs
    ├── verify-goldens.mjs
    └── templates/parity-replay-capture.test.ts
```

## Counts

### L1 — Protocol & schema conformance

- **RPC tables:** `262 WS_METHODS + 23 ORCHESTRATION_V2_WS_METHODS = 285` RPCs registered in `WsRpcGroup`; 35 streaming; 4 stripped, 281 parity. `OrchestrationV2RpcSchemas` has 21 entries (`searchThreads` and `searchThreadStream` have no named schema entry).
  - Disagreement with the TCOD-3 brief: it said 260 `WS_METHODS`; the repo at `blood` has 262 (plus 23 orchestration-v2 methods = 285 RPCs).
- **Schema catalog:** 2067 exported Effect Schemas from 90 files; 20 stripped, **2047 parity**; 12 mixed schemas with `strippedFields`.
- **Orchestration v2:** 60 public commands (60 types, 27 internal command types), 26 domain-event variants (50 types, 50 JSON types), 18 projection fields; 201 `orchestrationV2.ts` schema exports + 88 related-file exports; 9 full JSON Schema documents.
- **Fixtures:** 81 valid cases (76 roundtrip, 3 encode, 2 decode) + 12 function vectors; 6 cases carry `strippedPaths`; 0 stripped-schema fixtures emitted. 53 invalid-input cases.
- Sizes: ws-methods 184,705 B; schema-catalog 578,714 B; orchestration-v2-catalog 129,558 B; orchestration-v2-json-schemas 203,263 B; canonical-json-fixtures 255,574 B; invalid-input-fixtures 29,025 B.

### L2 — Replay & story parity

- 11 replay suites; 100 registered fixtures / 155 provider variants; 100 fixture directories / 369 fixture files / 160 transcripts; 13 server stories; 14 client-runtime stories.
- 21 full replay goldens (902 KB) + 3 event goldens; `replay-fingerprints.json` has 155 variant fingerprints and hashes for all 21 goldens.
- Executed evidence (`ts-run-report.json`): **38 files / 728 tests / 728 passed** — 11 replay suites (179), 13 server stories (326), 14 client stories (223).
- Fixture registry coverage gaps (recorded in `catalog.json#fixtureCoverage`):
  - registered without directory: `kiro_tool_call_read_only_on_request`, `kiro_supervised_write`, `kiro_full_access_write`, `kiro_turn_interrupt_mid_tool`, `stop_background_work_after_release`.
  - directory without registration: `claude_subagent_resume_after_restart`, `delegated_task_status`, `kiro_permission_modes`, `kiro_unknown_model`, `opencode2_fork`.
- Determinism: replay goldens normalize temp workspace paths to `<workspace>` and event ids to `event:<ordinal>` in order of appearance; event types/payloads/projections are otherwise deterministic under the replay TestClock/Random seed. Hashes are over canonical JSON of normalized values.

### L3 — Behavior parity per package

- **2868 test entries** across 55 workspaces (54 declared in TCOD-3 `tests.json` + `.github/scripts` discovered): 2434 tracked test files + 405 e2e + 20 Kotlin + 9 Rust + 0 Swift.
- **21 stripped, 25 waived (Android), 2822 parity** (unported). Parity by kind: unit 1987, logic 68, browser 241, benchmark 4, integration 5, replay 11, persistence 28, story 31, eval 9, contracts 25, e2e 404, native-rust 9. Parity by layer: L1 25, L2 42, L3 2418, L4 649, L5 28. Waived by kind: native-kotlin 20, unit 5; waived by layer: L3 25 (20 Kotlin test files / 120 `@Test` annotations, 3 `*.android.test.*`, 2 Android-only TS tests).
- Features: **103 total, 102 parity + 1 stripped** (`F-SETTINGS-05`); parity priorities P0 11 / P1 26 / P2 38 / P3 27. No feature is fully waived: `F-MOBILE-01` and `F-MOBILE-02` stay `unported` for iOS and carry `androidWaiver` + `waivedSourceAreas` for the Android portion.

### L4 — Client & end-to-end compatibility

- 242 browser test files (241 parity, 1 stripped), 405 e2e scenarios (404 parity, 1 stripped), 4 benchmarks. Android e2e/build lanes are waived (Android out of feature/build parity requirement, Thanh 2027-01-02; future: native/pure Blood); the 3 `scripts/scenarios/mobile-*.e2e.ts` scenarios are iOS-only and stay in scope. **No L4 baseline goldens captured in Phase 0** (browser/e2e/benchmark suites were not executed; web/desktop/mobile deps were not installed).

### L5 — Persistence & migration parity

- Head **192**; manifest 192 = files on disk 192 = applied at head 192; 2 stripped (108, 121) → **190 parity migrations**; V1 head 54; V1 seed point 52; 138 V2 migrations (55..192).
- Head schema: 81 tables / 649 columns / 191 explicit indexes / 26 triggers / 0 views; `agent_feedback` stripped → **80 parity tables**. Dumps: `schema-head.sql` 298 statements (95,526 B), `schema-v1-at-54.sql` 51 statements, `schema-v1-at-52.sql` 50 statements.
- In-repo DB fixture: `scripts/fixtures/desktop-launch/statev2.sqlite` (856,064 B, migration 69, 49 tables, sha256 `e65f15f8…`) referenced in place; its schema dump is `schema-fixture-statev2-desktop-launch.sql` (33,168 B, 152 statements). No binary DB is committed.
- SQL files: 38 tracked `.sql` files — 27 relay Postgres migrations (`infra/relay/`) listed separately + 11 other SQL files.
- Persistence tests: 28 files (0 stripped) → executed **68/68 passed** (`ts-run-report.json`).

## Executed vs static evidence

**Executed** against the TS implementation at `bb2a0d1766`:

| Suite | Command | Result |
| --- | --- | --- |
| Contracts | `cd packages/contracts && ../../node_modules/.bin/vp test run` | 25 files / 164 tests passed |
| Server replays + stories | `cd apps/server && ../../node_modules/.bin/vp test run replays stories` | 24 files / 505 tests passed (11 replays 179, 13 server stories 326) |
| Client stories | `cd packages/client-runtime && ../../node_modules/.bin/vp test run stories` | 14 files / 223 tests passed |
| L2 combined (`ts-run-report.json`) | server replays/stories + client stories | 38 files / 728 tests passed |
| Persistence | `cd apps/server && ../../node_modules/.bin/vp test run src/persistence` | 28 files / 68 tests passed |

Total executed across the suites above: **91 files / 960 tests passed** (25 contracts + 38 L2 + 28 persistence).

- L1 goldens were generated by loading the TS contract modules and executing Effect Schema codecs/JSON-schema generation.
- L2 replay goldens were captured by running the 11 replay suites in parallel (9 driver workers) via the capture template; 155/155 variants captured. `ts-run-report.json` is the parsed executed evidence.
- L5 schema dumps were generated by running the real TS migrations (001..192, 001..054, 001..052) against temp SQLite files using Node's `node:sqlite`.

**Static only / not executed:**

- Filtered dependency install only (`@t3tools/contracts...`, `@t3tools/shared...`, `@t3tools/client-runtime...`, `t3...`); apps/web, desktop, mobile, mobile-nitro, relay/task-cache, CLI/e2e and provider packages were not installed or built.
- Running `vp test` from the repo root fails because root config loads `apps/web/vite.config.ts`, whose `@tailwindcss/vite` / `@t3tools/shared/devProxy` deps are not installed; run tests from the package directory.
- Test discovery for non-installed workspaces (web/desktop/mobile/native/etc.) is static: `git ls-files` + `rg` classification (kind/layers) and TCOD-3 `tests.json` workspace metadata.
- No L4 baseline captures (browser/e2e/benchmark). No full monorepo typecheck/build.

## Regenerating

Install the minimal dependencies (from repo root; Node 22.5+ is required for `node:sqlite` in the L5 script — this corpus used Node 26.15.1 and corepack pnpm 12.26.0):

```sh
corepack pnpm install \
  --filter @t3tools/contracts... --filter @t3tools/shared... \
  --filter @t3tools/client-runtime... --filter t3... \
  --ignore-scripts --frozen-lockfile
```

Regenerate goldens and ledger from the repo root:

```sh
node parity/scripts/extract-l1-ws-methods.mjs
node parity/scripts/extract-l1-schemas.mjs
node parity/scripts/extract-l1-fixtures.mjs
node parity/scripts/extract-l2-catalog.mjs
node parity/scripts/capture-l2-replay-goldens.mjs   # long: runs 11 replay suites across 9 driver workers
node parity/scripts/capture-l2-execution.mjs        # writes L2 ts-run-report.json from vitest JSON reports
node parity/scripts/extract-l5-persistence.mjs      # runs TS migrations against temp SQLite
node parity/scripts/capture-l5-execution.mjs        # writes L5 ts-run-report.json
node parity/scripts/extract-ledger.mjs
```

Run the tests backing the executed evidence from the package directories:

```sh
(cd packages/contracts && ../../node_modules/.bin/vp test run)
(cd apps/server && ../../node_modules/.bin/vp test run replays stories)
(cd packages/client-runtime && ../../node_modules/.bin/vp test run stories)
(cd apps/server && ../../node_modules/.bin/vp test run src/persistence)
```

## Verification

```sh
node parity/scripts/verify-goldens.mjs
```

Checks golden existence and JSON well-formedness, count/array consistency, file hashes (replay goldens, in-repo DB, schema dumps), fixture canonical JSON/hash/digest, ledger counts/workspace sums, the telemetry strip invariants (stripped features/tests/schemas/RPCs/migrations/tables marked, no stripped telemetry keys in fixtures or replay goldens), and the Android waiver invariants (waiver record present/approved, every Android-only test entry waived, no non-Android/iOS entry waived, waived counts excluded from parity totals, workspace waivedFiles + androidWaiver metadata consistent). Current result: **OK (8152 checks)**.

## How Blood parity consumes the goldens

- `ledger.json`: statuses are `unported` (default), `ported`, `waived`, `stripped`. `stripped` is terminal — do **not** flip stripped entries to `ported`; they are excluded from parity counts (`summary.*.parityTotal`, `parityEntries`, per-layer/per-kind summaries, `parityMigrations`, `parityTables`). `waived` entries (Android-only tests per `waivers[0]`, Android out of feature/build parity requirement, Thanh 2027-01-02; future: native/pure Blood) are likewise excluded from parity counts; do not gate port work on them. Entries keep layers/kind for provenance.
- `schema-catalog.json`: entries with `status: "stripped"` are excluded. Mixed entries with `strippedFields` keep parity for the other fields; Blood should ignore/remove those paths (and nested stripped schemas such as `ObservabilitySettings`) when comparing wire values.
- `ws-methods.json`: entries with `status: "stripped"` are excluded; parity count is 281 RPCs. Methods referencing mixed schemas (e.g. `server.getConfig` → `ServerConfig`) stay; use `schema-catalog.json` `strippedFields` for the telemetry fields inside.
- `canonical-json-fixtures.json`: `expectedEncoded`/`expectedDecoded` and `canonicalJson` already exclude telemetry paths; `strippedPaths` documents what was removed and `tsExpectedEncodedSha256` records the full TS output hash. `canonicalJson` is the byte-for-byte string Blood must reproduce; `canonicalJsonDigest` is the 16-hex-char 64-bit FNV-1a digest from `canonicalDigest.ts`. `invalid-input-fixtures.json` cases must be rejected with the same schema error identity.
- `orchestration-v2-catalog.json` / `orchestration-v2-json-schemas.json`: 60 public commands (27 internal rejected), 26 event variants, 18 projection fields, 9 full JSON Schemas.
- `replay-goldens/*.json` + `replay-fingerprints.json`: compare normalized domain events/projections/shell snapshot; normalization rules are in `replay-fingerprints.json#normalization`.
- `migrations.json` / `schema-head.json` / `fixtures.json`: compare the migration chain excluding stripped migrations 108/121 and table `agent_feedback`; V1 schemas at 54 and 52; in-repo statev2.sqlite fixture at migration 69.
- `telemetryStripping` blocks in each golden mirror `ledger.json#telemetryStripping`; the canonical strip list lives in `parity/scripts/lib/telemetry-strip.mjs`.

## Known gaps and notes

- **Fixture registry gaps:** 5 registered fixtures lack a fixture directory and 5 directories are unregistered (listed above); replay capture covers the 155 registered variants.
- **Telemetry enumeration scope:** the strip list was built by auditing telemetry/analytics/agent-feedback source areas, contract exports, RPC tables, migrations, and tests. Mixed test files (26) contain telemetry cases inside non-telemetry suites and stay unported; strip those cases during porting. Provider feedback (`provider.uploadFeedback`) and local diagnostics are intentionally kept.
- **Mixed-schema fixtures:** 6 `ServerSettings`/`ClientSettingsSchema` cases had telemetry fields stripped from their parity values; full TS output hashes are retained in `tsExpectedEncodedSha256`.
- **L4 baseline:** no browser/e2e/benchmark baseline captured; needs installed web/desktop/mobile workspaces or a cloud runner later.
- **Replay capture cost:** running the single capture file sequentially exceeded 30 minutes; the capture script parallelizes across 9 driver workers (~minutes). `eventIds` are ordinal-normalized because real event ids are random per run.
- **Disagreement with TCOD-3:** brief said 260 `WS_METHODS`; repo has 262 (+23 orchestration-v2 = 285 RPCs). `searchThreads` / `searchThreadStream` have no `OrchestrationV2RpcSchemas` entry (21 entries for 23 methods).
- **No upstream changes:** this PR touches only `parity/`; `.github/workflows/`, `porting/`, `PORTING.md`, `scripts/sync-upstream.sh`, `scripts/porting-status.mjs` are untouched (TCOD-4 infra).
