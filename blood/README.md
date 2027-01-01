# t3code Blood port

Blood-language port of t3code. The workspace mirrors the TypeScript monorepo package by package
and is validated against fixtures generated from the real TypeScript implementation.

**Compiler pin: Blood 0.0.28** (`workspace.blood` sets `toolchain: "0.0.28"`; install with
`blood toolchain install 0.0.28`, or put `~/.blood/toolchains/v0.0.28` on `PATH`).

This is a pre-alpha compiler: keep the pin and run `blood check && blood test` from this directory.

## Layout

```
blood/
  workspace.blood              Workspace { members: ["packages/*"], toolchain: "0.0.28" }
  packages/
    contracts/                 @t3tools/contracts port (pure: caps: [])
      package.blood            Package { name: "contracts", caps: [], test_caps: [.Fs] }
      src/                     .blood sources + *_tests.blood (see source map below)
      fixtures/                TS-generated golden fixtures + generate.mts
    ws/                        WebSocket server session layer + RPC dispatch skeleton (Phase 2 transport slice 1)
      package.blood            Package { name: "ws", deps: contracts, http, tls }
      src/                     session.blood, rpc.blood, live.blood, main.blood + session_tests.blood, live_tests.blood
      interop/                 node_ws_interop.mjs (Node 26 WebSocket interop + 10k benchmark)
    client-runtime/            Client runtime core (C0 slice 3): state, query cache, selectors, subscription multiplexer, outbox/command queue, RPC client bridge, connection supervisor
      package.blood            Package { name: "client_runtime", deps: contracts, http, tls; test_deps: ws }
      src/                     state, query_cache, selectors, subscriptions, errors, outbox, command_queue, rpc_codec, rpc_client, connection, live_connection, demo_client + tests
  parity/
    cli_args/                  agnogad blood-anything parity unit (not a workspace member)
    managed_policy/            agnogad blood-anything parity unit (not a workspace member)
    orchestration_v2/          agnogad blood-anything parity unit (not a workspace member)
    rpc_definitions/           agnogad blood-anything parity unit (not a workspace member)
```

`parity/` is intentionally outside `packages/*` so the agnogad units' standalone packages
(`parity/cli_args/blood/cli_args/`, `parity/managed_policy/blood/managed_policy/`,
`parity/orchestration_v2/blood/orchestration_v2/`, `parity/rpc_definitions/blood/rpc_definitions/`)
are not compiled as part of the contracts workspace. `parity/` inside `blood/` is distinct from the
repo-root `parity/` golden corpus.

## Conventions

- **One Blood package per t3code package.** `packages/contracts/package.blood` declares
  `name: "contracts"`, explicit least-authority `caps: []` (no host access), and
  `test_caps: [.Fs]` so fixture-reading tests can use `provide { std.sys.Host }`. Future packages
  follow the same pattern: pure packages keep `caps: []`; only `apps/server` and UI apps get
  broader caps.
- **One namespace per TS source file**, mirroring the file path:
  `packages/contracts/src/baseSchemas.ts` → `src/base_schemas.blood` with
  `namespace contracts.base_schemas`. Cross-file calls use full namespace paths
  (`contracts.json_value.get(...)`) — Blood has no imports. Internal helpers live in
  `contracts.json_value` and `contracts.utf8`; `src/rpc.blood`, `src/orchestration_v2.blood`, and
  `src/schema_registry.blood` are generated from the TS method tables and Effect Schema ASTs.
- **Naming**: snake_case files, functions and fields; UpperCamel types and enum variants;
  `T.method` for methods; `T.new`/`T.from_*`/`T.parse` constructors; `as_*` borrows, `to_*`
  copies, `into_*` consumes. TS camelCase method keys become UpperCamel variants
  (`projectsListEntries` → `ProjectsListEntries`) while `wire_name`/`parse` keep the exact
  wire strings.
- **Blood idioms used throughout**: `let` is mutable (no `mut` locals), `//` comments only, no
  `as` (use `.to_u64()`), `?` for recoverable failures with typed `fails { ... }` error enums,
  `match` with leading-dot variants, `std.json.Value` + `std.json.object()` for JSON work, and
  `Obj` (`contracts.json_value`) as an ordered, mutable JSON-object builder that preserves
  JavaScript object key order.
- **JSON codecs**: typed structs/enums use `@derive(std.Json)`; branded IDs are single-field
  structs with `@derive(std.Json, Eq, Show)` + `@std.Json(transparent)` so they encode as bare
  strings/numbers; literal enums use `@std.Json(rename: "...")` on variants. Wire transforms that
  must preserve arbitrary unknown fields and key order operate on `std.json.Value` with manual
  validators and `SchemaError` reason codes.
- **Tests** live in sibling `*_tests.blood` files (own test batch, skipped by builds). They read
  fixtures through `std.sys.Fs` inside `provide { std.sys.Host }` and compare encoded JSON text
  byte-for-byte. Test-local validators (e.g. `decode_shape`, `decode_ab`) are passed to the
  ForwardCompatible combinators as `fn(Value) -> Option<Value>` function pointers.

## Source map (`packages/contracts` slice)

| TS source | Blood source | Ported symbols |
| --- | --- | --- |
| `src/baseSchemas.ts` (405 lines) | `src/base_schemas.blood` | `TrimmedString`, `isNonBlank`, `TrimmedNonEmptyString`, `NonBlankString`, `trimUnescapedCliArgEdges`, `CliArgsString`, `trimAsciiWhitespace`, `GitRefName`, `NonNegativeInt`, `PositiveInt`, `PortSchema`, `DpopFailureReason`, `IsoDateTime`, `ForwardCompatibleOptional`, `ForwardCompatibleNullable`, `OmittedWhenNull`, `ForwardCompatibleArray`, `UnknownUnionMember`, `ForwardCompatibleUnion`, `hasUnknownUnionTag`, `isUnknownUnionMember`, `ForwardCompatibleUnionArray`, all 31 branded IDs (`ThreadId` … `PlanId`, including `RpcClientId`), `ClientSurface`, `ClientOs`, `ClientDeviceType`, `ClientWebDeployment`, `ClientConnectionMethod`, plus `SchemaError` reason codes and JSON-level encode/decode entry points |
| `src/canonicalDigest.ts` | `src/canonical_digest.blood` | `js_number_text` (JS `JSON.stringify` number layout), `canonicalize_json` (UTF-16 key sort, JS scalar formatting, no whitespace), `canonical_json_digest` (FNV-1a over canonical UTF-16LE) |
| `src/orchestrationV2IdTable.ts` | `src/orchestration_v2_id_table.blood` | `RecordContainer`, `with_record_id_table_encode`, `with_record_id_table_decode` (ID slot interning/expansion, `id`, `*Id`, `*Ids`, nested `item`, numeric/string ids) |
| `src/orchestrationV2ShellWire.ts` | `src/orchestration_v2_shell_wire.blood` | `THREAD_SHELL_WIRE_POLICY` (77 entries), `PROJECT_SHELL_WIRE_POLICY` (16), `compact_thread_shell`, `expand_thread_shell`, `compact_project_shell`, `expand_project_shell`, `compact_snapshot_container`, `expand_snapshot_container`, `intern_snapshot_strings`, `expand_snapshot_strings`, `with_compact_shell_encode`, `with_compact_shell_decode`, `ShellWireTarget`, `EmptyArraySet`, schema target constructors |
| `src/rpc.ts` (3,101 lines; method table only) | `src/rpc.blood` (generated) | `WsMethod` enum, `wire_name`, `parse`, `WS_METHODS` array — **258** entries: all 262 TS entries at `bb2a0d1` minus the 4 telemetry/crash-reporting methods stripped by policy (TCOD-3's 260 was a slight undercount; the TS table has 262 unique keys/wires) |
| `src/rpc.ts` (`Rpc.make` payload/success/error definitions) | `src/rpc_definitions.blood` (generated) + registry `rpc.*` | 281 parity `RpcDefinition` rows (258 `WS_METHODS` + 23 orchestration-v2 methods; 35 streaming), 4 `StrippedRpcMethod` rows, `RPC_DEFINITIONS`, `STRIPPED_RPC_METHODS`, `definition(method)`, and 641 descriptor roots (400 named + 241 inline synthetic `rpc.<RpcVar>.<field>`) with full schema closure |
| `src/orchestrationV2.ts` (5,596 lines; method table only) | `src/orchestration_v2.blood` (generated) | `OrchestrationV2WsMethod` enum, `wire_name`, `parse`, `ORCHESTRATION_V2_WS_METHODS` array — all 23 entries |
| `src/orchestrationV2.ts` (schemas + pure helpers) | registry `orchestrationV2.*` + `src/orchestrationV2Pure.blood` | All 201 exported Effect Schemas (60 public command types + 27 internal command types recorded in parity fixture, 26 domain-event variants / 50 types, 18 projection fields, 9 JSON schema documents) as generated descriptors, including shell-wire and record-id-table codecs; 23 pure helpers + 10 constants (`link_origin_is_fenced`, `is_moved_thread_id`, `missing_workspace_message`/`path`, `side_chat_context_thread_id`, `is_listed_thread_lineage`, `is_delegated_app_thread`, `is_provider_native_subagent_thread`, `is_compaction_command_message`, `idle_compaction_of`, `parse_goal_command`, `orchestration_v2_subagent_display_status`, `can_stop_native_subagent`, `is_orchestration_v2_work_active`, `is_delivered_provider_turn`, `latest_provider_turn_for_attempt`, `is_queued_provider_thread_placeholder`, `is_intermediate_checkpoint_baseline`, `repository_rewind_checkpoint`, `latest_result_completed_at`, `is_live_subagent_shell`, `orchestration_v2_run_work_started_at`, `is_known_orchestration_v2_event_type`, `known_event_types`) |
| `src/auth.ts` | `src/auth.blood` + registry `auth.*` | Pure scope constants/getters, `auth_standard_client_scopes`, `auth_administrative_client_scopes`, `auth_scope_response`, `auth_scope_required_response`, `session_grants_scope`, `session_has_legacy_permissions`, `mcp_client_scopes`, `mcp_approval_code`, `parse_mcp_approval_code`, `connect_device_verification_code`, plus generated schema descriptors |
| `src/provider.ts` | registry `provider.*` (schema-only) | Generated schema descriptors only; the TS module exports only Effect Schemas (no pure functions/constants to port) |
| `src/providerInstance.ts` | `src/providerInstance.blood` + registry | `is_provider_driver_kind`, `with_provider_usage_access`, `default_instance_id_for_driver`, schema descriptors |
| `src/providerRuntime.ts` | `src/providerRuntime.blood` + registry | `tool_lifecycle_item_types`, `is_tool_lifecycle_item_type`, schema descriptors |
| `src/usage.ts` | `src/usage.blood` + registry | `contract_version` (6), `merge_compatible_since` (4), `constants_json`, schema descriptors |
| `src/providerUsageLimits.ts` | registry `providerUsageLimits.*` (schema-only) | Generated schema descriptors only; no pure functions/constants in TS |
| `src/environment.ts` | `src/environment.blood` + registry | Protocol/capability constants and getters, `environment_machine_kinds`, `is_environment_machine_kind`, `repository_grouping_key_of`, `repository_grouping_display_name_of`, `constants_json`, schema descriptors minus `telemetryTiers` |
| `src/settings.ts` | `src/settings.blood` + registry | Constants (`DEFAULT_SNOOZE_PRESETS`, `IDLE_COMPACTION_MODES`, `DEFAULT_BROWSER_VIEWPORT`, `CLIENT_LABS_SETTING_KEYS`, `PROJECT_SCOPED_SERVER_SETTING_KEYS`, `SERVER_SETTINGS_DEFAULTS_DIGEST`, font/opacity/animation/browser/sidebar/workflow limits, millis intervals, etc.), snapshot shortcut helpers, database storage helpers, `codex_mcp_tool_approval_key`, provider instance enablement helpers, text generator helpers, idle compaction helpers, `disallowed_provider_message`, `is_nullable_project_settings_override`, `required_scopes_for_server_settings_patch`, `required_scopes_for_project_mutation`, schema descriptors minus telemetry fields |
| `src/keybindings.ts` | `src/keybindings.blood` + registry | `max_when_expression_depth` (64), `max_script_id_length` (24), `max_keybindings_count` (256), `thread_jump_keybinding_commands`, `model_picker_jump_keybinding_commands`, `static_keybinding_commands` (99), `constants_json`, schema descriptors |
| `src/managedPolicy.ts` | `src/managedPolicy.blood` + registry | All 11 pure functions (`managed_updates_message`, `managed_nightly_denied_message`, `is_managed_setting_path`, `managed_policy_denied_message`, `managed_runtime_mode_ceiling_message`, `managed_runtime_mode_denial`, `clamp_managed_runtime_mode`, `managed_capability_denial`, `allows_preview_tunnel`, `is_managed_driver_allowed`, `managed_updates_denial`), schema descriptors minus `telemetry` fields |
| `src/clientRpcPermissions.ts` | `src/clientRpcPermissions.blood` + registry | 78-entry guarded wire-method → scope table (`guarded_scope`, `guarded_scopes_json`, `guarded_scope_methods`, `guarded_scope_count`), `stripped_methods` (3 telemetry methods omitted from the table), `client_rpc_required_scopes` (special cases for `git.preparePullRequestThread`, `git.runStackedAction`, `peerLinks.pairLink`, `guestShare.create`, `server.checkSecretSource`), schema descriptors |
| Effect Schema ASTs for the tier-2 modules + RPC roots | `src/schema_registry.blood` (generated) + `src/schema_runtime.blood` | **1564** descriptors: 457 kept target schemas (256 from slices 1–2 + 201 `orchestrationV2` exports) + 3 extra roots (`git.GitPreparePullRequestThreadInput`, `git.GitRunStackedActionInput`, `peerLink.PeerLinkLinkPairingInput`) + 641 RPC payload/success/error roots (400 named + 241 inline synthetic) + external closure schemas; the 20 stripped telemetry schemas are absent. `schema_runtime` is a generic JSON-level codec interpreter (`decode_named`, `encode_named`, `decode`, `encode`, `same_json_value`, `json_equal`, `js_trim`, `parse_date_time_utc`, `matches_pattern`, `utf16_len`, `descriptor_struct_fields`) with `CodecError` reasons, structs, records (incl. `max_props`), tuples, `Never`, Option JSON codec (`{_tag:"Some",value}` / `{_tag:"None"}`), arrays, unions, optional/default transforms, and the custom transforms used by the ported modules (model selection, provider env vars, chat attachments, read-aloud mapping, legacy writing style, binary-path fallback, hidden thread tags, duration-from-millis, sparse settings envelopes, defects, `DeviceHostSplit`, plus orchestration-v2 compact-shell wire, record id table, forward-compatible union arrays, projected turn-item arrays, unknown thread stream events, legacy background work icons, unknown kind union fallbacks). Slice 4 adds string checks `IsoWithOffset`/`WebhookDedupeTemplate`/`Uuid`, array check `ProviderAttachmentLimits`, object checks `TurnDiffRange`/`TerminalWriteAbortPair`/`CompactServerConfig`, and 19 string patterns (`ImageFileExtension`, `HexColor`, `ThemeId`, `HtmlPreviewColor`, `GitMergeBase`, `NpmSpec`, `TimeHmOptionalHourZero`, `WebhookPathExpression`, `WebhookPathPrefix`, `CssVarName`, `CsvItem`, `Sha256Hex`, `AcpAgentId`, `ErrorTag`, `AssetApiPath`, `AttachmentUploadPath`, `LocalOAuthCallback`, `HttpsNoSpace`, `OaiAppClientId`) |

Slices 1–4 cover 18 of the 115 TS files in `packages/contracts/src` (the remaining ~97 files are other
contract schema modules and `*.test.ts` specs); slice 4 completes `rpc.ts` beyond its method table by
generating payload/success/error descriptors for every parity `Rpc.make`. Type-level TS machinery
(`ShellWirePolicy`/`ShellFieldPolicy` exhaustiveness, `ForwardCompatible*` generic schema types,
`Schema.brand` type branding) is replaced by typed Blood enums/structs plus JSON-level
validators/descriptors.

### Slices 2–3 pure-function scope and model conventions

`fixtures/pure_functions.json` records **905** cases across 11 modules (auth 77, providerInstance 19,
providerRuntime 12, usage 0 constants-only, environment 20, keybindings 0 constants-only,
providerPolicy 20, managedPolicy 204, settings 227, clientRpcPermissions 21 + table/stripped
constants, orchestrationV2 305 + 10 constants). `provider.ts` and `providerUsageLimits.ts` have no
pure exports and are covered by schema descriptors/vectors only.

- **JSON model**: `Redacted` values use the underlying string; Effect `Duration` uses milliseconds
  as a JSON number; `DateTime` uses `DateTime.formatIso` strings; tagged errors/defects use their
  struct fields (tagged schemas) or `{name, message, cause?}` (defect causes).
- **Undefined in pure-function fixtures**: TS `undefined` results are recorded as JSON `null`;
  where TS functions distinguish `undefined` from `null` the generator invokes them with
  `nullAsUndefined` (top-level `null` arguments become `undefined`), and the Blood ports treat
  JSON `Null` as absent for those optional parameters. `clientRpcPermissions.clientRpcRequiredScopes`
  passes a separate `has_input` flag so an absent input is not confused with JSON `null`.
- **Settings pure-function scope**: the port covers the 21 pure helpers listed in the source map
  above plus all constants. Not ported as standalone Blood functions (schema codecs still cover
  their wire shapes): `resolveIdleCompaction`, sparse settings helpers
  (`encodeSparseServerSettings`, `decodeSparseServerSettings`, `diffServerSettingsWire`,
  `applyServerSettingsWirePatch`), and `settingsSecretValue.ts` helpers
  (`isSecretReference`/`containsSecretReference` are implemented privately where needed by
  `required_scopes_for_server_settings_patch`, while `settingsSecretLiteral`,
  `requireSettingsSecretLiteral`, `acceptsSecretReference`, `secretReferencesInSettings`,
  `withSettingsSecrets` are not standalone ports). `ServerSettingsUpdateResult` is handled by
  the schema runtime's sparse-settings transform, with the four telemetry fields stripped
  manually in addition to the catalog's mixed-field list.
- **orchestrationV2 pure-function scope**: `orchestrationV2Pure.blood` ports 23 exported pure
  helpers + 10 constants (`WORKSPACE_MISSING_ERROR_CODE`, `IDLE_COMPACTION_TEXT`,
  `RUN_STOPPED_BY_USER_REASON`, `RUN_STOPPED_BY_PROVIDER_REASON`, `CHECKPOINT_TOO_LARGE_NOTICE`,
  `ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES`,
  `ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE`, `SKILL_REQUIRES_NEW_TURN_CODE`,
  `ORCHESTRATION_V2_BACKGROUND_WORK_RUNNING_CODE`, `TOOL_STOPPED_AWAITING_APPROVAL`). Not ported:
  `withMessageSenderNote` (JS `\p{Sc}` currency-symbol prefix regex),
  `isOlderSettledThreadShell` (Effect `DateTime.toEpochMillis`), `sameThreadGroup`,
  `applyOrchestrationV2ThreadVisit`, `liveQuestionRequestIds`, and
  `findProviderHandoffAtRewindBoundary`; their schemas/wire shapes are still covered by generated
  descriptors. `parseGoalCommand` / `isCompactionCommandMessage` use the JS trim set
  (ECMAScript WhiteSpace + LineTerminator) and ASCII lowercase matching for the command keywords;
  non-ASCII objectives are preserved byte-for-byte (see gotchas).
- **Telemetry pure symbols**: telemetry-tier/agent-feedback/observability functions and constants
  are stripped rather than ported.

### Slice 4 RPC definitions

`rpc_definitions.blood` covers every parity `Rpc.make` in `rpc.ts`: payload, success, and error
schema refs for all **281** parity methods (258 `wsMethods` + 23 `orchestrationV2Methods`, 35
streaming), the **4** telemetry-stripped methods (`agentFeedback.answerRequest`,
`server.checkOtlpEndpoint`, `server.setTelemetryTier`, `server.reportClientError`), and **641**
descriptor roots (400 named + 241 inline synthetic `rpc.<RpcVar>.<field>`). Streaming RPCs unwrap
`RpcSchema.StreamSchema` (`successSchema.success` / `successSchema.error`; `errorSchema` is
`Never`). The golden cross-check matches all names, refs, stream flags, and stripped statuses; the
only schema fingerprint difference is `server.getWrappedHistory` success (golden 2668 bytes vs
actual 2914 bytes, source drift after golden commit `bb2a0d1`), recorded in `rpc_methods.json` and
asserted by the test. RPC payload/success/error roots are covered by `rpc_vectors.json` (653 valid,
666 invalid, 0 skipped; all 641 descriptor roots covered) plus `rpc_definitions_tests.blood` (2
tests: definitions/golden parity and vector decode/encode/roundtrip/invalid rejection).

## Fixtures

All fixtures are generated from the real TS implementation by
`packages/contracts/fixtures/generate.mts`, which imports
`packages/contracts/fixtures/generate_schemas.mts` for slices 2–4 (Node 26 runs `.mts` directly;
`npx tsx` also works). `generate_schemas.mts` can also be run on its own:

```sh
# `effect@4.2.2` must resolve from the repo root, e.g. from a workspace install:
corepack pnpm install --filter @t3tools/contracts...
node blood/packages/contracts/fixtures/generate.mts
```

The scripts import the actual TS contracts (`baseSchemas.ts`, `canonicalDigest.ts`,
`orchestrationV2IdTable.ts`, `orchestrationV2ShellWire.ts`, `rpc.ts` incl. its `Rpc.make`
definitions and `WsRpcGroup` schemas, `orchestrationV2.ts`, and the 12 target modules with their
real Effect Schema ASTs) and write:

| File | Contents |
| --- | --- |
| `base_schemas.json` | 221 vectors across 15 schema groups (decode/encode valid vectors + invalid-input reason codes), 402 vectors across 31 branded-ID groups, and 51 ForwardCompatible vectors (optional 6, nullable 4, omittedWhenNull 5, array 4 + 3 invalid, union 5 + 8 invalid, unionArray 4 + 5 invalid, hasUnknownUnionTag 7) |
| `canonical_digest.json` | 13 canonical JSON + FNV digest vectors (unicode key order, string escapes, JS number formatting incl. `1e400` → `null`) |
| `orchestration_v2_id_table.json` | 6 encode/decode/roundtrip cases (top-level, keyed, no-records, merged/repeated ids, empty) + 1 out-of-range invalid case |
| `orchestration_v2_shell_wire.json` | Policy tables + 20 shell wire cases (HTTP snapshot full/minimal/flags/PRs/empty/archived, archived snapshot, thread family, older-settled page, 6 stream item kinds) |
| `orchestration_v2_schema_id_table.json` | 3 TS-generated `withRecordIdTable` encode/decode/roundtrip cases (`OrchestrationV2ThreadBoundedSnapshot`, `OrchestrationV2ThreadHistoryPage` with unknown turn item dropped, `OrchestrationV2ThreadStreamItem` snapshot); each emits a non-empty `ids` table and decodes back to the plain canonical value. |
| `orchestration_v2_parity.json` | Orchestration-v2 catalog parity fixture: counts (60 public command variants/types, 27 internal command types, 26 domain-event variants / 50 types, 18 projection fields, 201 orchestrationV2 exports, 88 related exports, 9 key JSON schemas), 201 export names, 9 JSON schema field/variant summaries, command/event/projection listings, and stripped markers (4 stripped WS methods, 3 stripped schemas, `feedback_request` variant fields, ledger strip summary). |
| `method_tables.json` | Exact key/variant/wire rows for the 258 kept `WS_METHODS`, the 4 `strippedWsMethods` (with reason), all 23 `ORCHESTRATION_V2_WS_METHODS`, and counts (incl. `upstreamWsMethods: 262`) |
| `schema_vectors.json` | 518 valid vectors (456 synthesized one per kept target schema + 27 parity canonical cases + 35 curated orchestration/base cases; the one synth miss, `OrchestrationV2LimitRecoveryUpdate`, is covered by curated `auto-resume`/`snooze` valid vectors and a `no-auto-resume-or-snooze` invalid vector) with `schema`, `name`, `input`, `decoded`, `encoded`, `roundtrip` JSON strings; 35 invalid inputs with schema/name/input/note. Every valid vector decodes, encodes, and re-decodes byte-for-byte in Blood; every invalid input is rejected. |
| `schema_parity.json` | Parity cross-check: catalog counts (457 target schemas, 3 stripped schemas, 460 exported target schemas), 457 target entries, 3 stripped entries, mixed-field entries, 4 stripped WS method names; 28 canonical cases (27 roundtrip + 1 encode-mode compact-shell wire with upstream `expectedEncoded`), 13 invalid cases, 7 `sessionGrantsScope` function vectors, 53 skipped out-of-scope case ids. |
| `rpc_methods.json` | RPC definition fixture: counts (281 definitions, 258 `wsMethods`, 23 `orchestrationV2Methods`, 35 streaming, 4 stripped, 285 upstream methods, 641 descriptor roots = 400 named + 241 inline), golden cross-check (`namesMatch`/`refsMatch`/`streamMatch`/`strippedMatch` true; 1 known fingerprint mismatch, `server.getWrappedHistory` success), 281 `methods` (key/method/rpc/table/stream + payload/success/error ref, inline flag, descriptor), 281 `goldenMethods`, 4 `stripped` + 4 `goldenStripped` (reason/goldenReason/stream). |
| `rpc_vectors.json` | RPC payload/success/error vectors: 653 valid (641 synthesized one per descriptor root + 12 curated: `DeviceHostSplit` merge, Option `None`, `terminal.write` abort-empty-data, ISO offset `runAt`, webhook dedupe/filter, MCP app document UUID, 48-color theme, theme invalid-key drop, 16 credentials, 128 env vars, turn range, scratch target) + 666 invalid (641 wrong-type one per root + 25 curated: bad `DeviceHostSplit` easHost, Option `Some` missing value, abort pairing, ISO bad day/no offset, webhook bad dedupe/filter path/list value, MCP app bad variant/not UUID, 49-color theme/bad color, 17 credentials, 129 env vars, 101 attachments/image bytes, inverted turn range, cwd not-string/blank/missing, unknown error tag, bad target tag, empty config); 0 skipped. Every valid vector has literal `input`/`decoded`/`encoded`/`roundtrip` strings and every invalid input is rejected. |
| `pure_functions.json` | 11 modules, 905 cases + constants. Structure per module: `{constants: {...}, cases: [{fn, args, expected}]}`. `orchestrationV2` adds 305 cases covering its 23 pure helpers and 10 constants. |

`generate_schemas.mts` also regenerates `src/schema_registry.blood` (**1564** names / **1564**
descriptor functions), `src/rpc_definitions.blood`, and the RPC fixtures from the real Effect Schema
ASTs and `rpc.ts` `Rpc.make` calls, so schema changes are picked up by re-running the generator.
Both generators are deterministic: running `node
blood/packages/contracts/fixtures/generate.mts` twice leaves the working tree byte-identical
(verified on the full slice-4 tree).

`generate.mts` also regenerates `src/rpc.blood` and `src/orchestration_v2.blood` so upstream
method-table changes are picked up by re-running the generator. Fixtures are committed; re-run
the generator when the TS source changes and commit the diff. The Blood tests fail if fixtures
and port drift.

### Byte-for-byte rules

- **Encode vectors** compare literal JSON bytes against `JSON.stringify` of the TS encoded value
  (base schemas, id table, shell wire, method tables).
- **Decode vectors** for base schemas compare literal bytes. For JSON-object wire transforms,
  decode output is compared via `canonicalize_json` (sorted keys), because Effect Schema's
  struct field iteration order is an internal detail; the shell wire and id-table tests then
  re-encode the decoded value and assert the wire bytes match the TS wire **literally**
  (including `ids` order and key order).
- **Shell wire interning order** follows TS traversal order (projects → threads →
  archivedThreads → olderSettled.counts → counts; `PROJECT_INTERN_KEYS` / `THREAD_INTERN_KEYS`
  in declaration order), not row key order.
- **Schema vectors** compare literal `std.json.encode` bytes for `decoded`, `encoded`, and
  `roundtrip` (re-decoding the encoded wire). `roundtrip` is captured from the TS-decoded model
  after re-decoding the encoded wire, so sparse-wire-flag envelopes compare exactly.
- **RPC vectors** compare literal decoded/encoded/roundtrip bytes for all 653 valid vectors and
  require every one of the 666 invalid inputs to be rejected; the test also asserts that all 641
  descriptor roots referenced by the 281 definitions are covered. Fixture model stripping is
  AST-guided (`stripModelByAst`), mirroring descriptor strip fields/paths across nested named
  schemas (e.g. `server.ServerObservability`, `settings.ServerSettingsFullWire`) and inline
  `STRIPPED_PATHS`; nested error structs in inline union roots are ordered by their matching
  schema AST (e.g. `EnvironmentAuthorizationError` message before requiredScope).
- **Parity canonical cases** compare `canonicalize_json(encode(decode(input)))` against
  `canonicalize_json(parse(expectedEncoded))`; the literal decoded/encoded bytes are also checked
  against the fixture. Encode-mode cases (`OrchestrationV2ShellHttpSnapshot` compact wire) call
  `encode_named` directly and compare both literal bytes and canonical JSON against the golden
  wire. The parity catalog test asserts all 457 kept descriptors exist, all 3 stripped descriptors
  are absent, every catalog mixed field is absent from its descriptor, and the four manually
  stripped `ServerSettingsUpdateResult` fields are absent.
- **Orchestration-v2 parity** cross-checks descriptor variant counts against the golden catalog
  (60 command variants, 26 event variants, 18 projection fields, 9 JSON schemas) and compares
  `DomainEventJson` variant type sets (same 50 types; catalog literal order differs for two
  variants). The schema-runtime shell-wire and schema id-table tests replay all 20 shell-wire
  fixture cases and the 3 id-table fixture cases through `decode_named`/`encode_named`, including
  compact-shell decode/encode and `idTable` roundtrips.

## Running checks

```sh
export PATH="$HOME/.blood/toolchains/v0.0.28:$PATH"
cd blood
blood check
blood test
```

`blood test` runs **78** tests across the workspace at this slice (34 in `packages/contracts`,
19 in `packages/ws`, 8 in `packages/i18n`, 5 in `packages/ui-kit`, 3 in `packages/web-host`, 9 in
`apps/web/ui`). The contracts suite covers base schema vectors, branded IDs, typed branded ID
structs, ForwardCompatible codecs, canonical JSON/digest vectors, JS number formatting, id table
encode/decode/roundtrip, id table invalid vectors, method table parity (both tables, including
the telemetry strip list), shell wire policy parity, shell wire encode/decode/roundtrip vectors,
schema-runtime shell-wire decode/encode, schema vectors decode/encode/roundtrip and invalid
rejection, parity catalog/canonical/invalid/function cross-checks, orchestration-v2
catalog/descriptor/JSON-schema parity, schema-runtime record id-table fixtures, RPC
definitions/golden parity and RPC vectors (653 valid / 666 invalid across 641 roots), and
pure-function/constants tests for auth, providerInstance, providerRuntime, usage, environment,
keybindings, providerPolicy, managedPolicy, settings, clientRpcPermissions, and orchestrationV2.
The `packages/ws` suite adds 11 pure sans-I/O tests and 8 live loopback tests (see the WebSocket
section below).

## WebSocket server session layer (`packages/ws`, Phase 2 transport slice 1)

`packages/ws` builds the server-side WebSocket transport and Effect RPC JSON dispatch skeleton on
top of `pkg/http`'s `Duplex` + frame codec and upgrade hooks. It is transport slice 1: the wire
protocol, session state machine, live event loop, subscriptions/rooms and three real parity
handlers (`server.probe`, `server.listTextGeneratorModels`, `subscribeAuthAccess`) plus five demo
handlers are implemented; the remaining 278 parity methods and real auth/orchestration handlers
are later slices.

| Blood source | Contents |
| --- | --- |
| `src/session.blood` | Sans-I/O `WsServerSession`: handshake negotiation (`negotiate`, `upgrade_head`), incremental frame feeding, masking/fragmentation/UTF-8 validation, interleaved control frames (auto-pong, close echo), limits/backpressure, `WsServerEvent`/`WsPhase`/`WsSendError`. |
| `src/rpc.blood` | Effect RPC JSON-over-WebSocket codec: `RpcInbound` parsing (requests, acks, interrupts, ping, eof, batches, bad requests), frame builders (`Chunk`/`Exit`/`Defect`/`Pong`), `RpcDispatch`, `known_method_count() == 281` (258 `WS_METHODS` + 23 orchestration-v2 methods), payload/schema validation through `contracts.schema_runtime`, and the eight implemented handlers (`server.probe`, `server.listTextGeneratorModels`, `subscribeAuthAccess`, `demo.echo`, `demo.fail`, `demo.subscribeRoom`, `demo.say`, `demo.rooms`). |
| `src/live.blood` | `WsExchange` routes `GET /ws` (requires `?orchestrationProtocol=2`, otherwise 426 `orchestration_protocol_incompatible`; optional `ackWindow` clamped 1..4) and `GET /health`; `ws_event_loop` is a single poll loop over `http.BoundServer` upgrades with per-connection sessions, text `{"_tag":"Pong"}` heartbeats, subscription `ackWindow` flow control, room broadcast, bounded outbox with slow-consumer Close 1013, and `WsRuntime` metrics/state. |
| `src/main.blood` | Runnable demo server: `PORT` (default 7878) and optional `WS_*` limit overrides (`WS_HEARTBEAT_MS`, `WS_SUBSCRIPTION_INTERVAL_MS`, `WS_MAX_FRAME_BYTES`, `WS_MAX_MESSAGE_BYTES`, `WS_MAX_PENDING_TX_BYTES`, `WS_MAX_OUTBOX_BYTES`, `WS_MAX_OUTBOX_MESSAGES`, `WS_MAX_SUBSCRIPTIONS`, `WS_CLOSE_TIMEOUT_MS`, `WS_MAX_CONNECTIONS`). |
| `src/session_tests.blood` | 11 pure sans-I/O tests: handshake vectors, fragmentation + interleaved control frames, RFC protocol error codes, limits/backpressure, close handshake, RPC parsing/frame builders/dispatch/schema validation/method tables, and `ackWindow` parsing. |
| `src/live_tests.blood` | 8 live loopback tests with real `http.BoundServer` + `WsExchange` + `ws_event_loop`, raw socket frame crafting and `http.WsConn` clients: upgrade/protocol/handshake checks, unary RPC wire shapes/errors, auth stream/ack window/interrupt/max subscriptions, rooms broadcast/overflow shedding, raw protocol edge cases, heartbeat, `max_connections`, and a 4-client × 2,500-request echo soak. |
| `interop/node_ws_interop.mjs` | Node 26 built-in `WebSocket` + raw TCP interop harness. Spawns `blood run ws.main`, runs 9 suites (raw HTTP/handshake checks, protocol mismatch, Node WS RPC/errors, auth + `ackWindow=2`, rooms, binary frame Defect, raw close/unmasked/UTF-8/fragmentation+ping, heartbeat, 10,000-request echo benchmark) and exits non-zero on failure. |

Run the demo server and Node interop harness:

```sh
export PATH="$HOME/.blood/toolchains/v0.0.28:$PATH"
cd blood
blood check
blood test packages/ws
PORT=7878 blood run ws.main
# in another shell, with the toolchain on PATH:
node packages/ws/interop/node_ws_interop.mjs
```

The harness was verified against Node v26.15.1: 9/9 suites passed on 5 consecutive runs, and the
benchmark completed 10,000 `demo.echo` round trips (4 Node WebSocket clients × 2,500 sequential)
in 140.0 ms (≈71,400 req/s on the Mikasa device; repeated runs ranged ≈125–165 ms / ≈60–80k
req/s). The Blood `WsConn` soak test also passed 10,000 echo round trips (4 clients × 2,500).

### WS slice limitations and decisions

- **Single poll-loop task, not per-connection tasks.** Blood 0.0.28 forbids `fork` outside a
  scope and cannot capture linear values in a fork; `WsExchange.on_upgrade` hands each detached
  `http.Duplex` to `ws_event_loop` through shared `WsRuntime` state (`Mutex<WsState>` with a
  pending linear connection queue + waker). The layer consumes its linear state in a `defer`
  (`ws_state_dispose`). This is a deliberate 0.0.28 workaround; per-connection tasks can replace
  the handoff when the compiler supports scoped linear forks.
- **Plaintext `ws://` only.** `pkg/http` rejects `Outcome.Upgrade` on TLS sessions with `501`
  because `DetachedConn` carries no TLS session keys, so `wss://` needs a future `pkg/http` TLS
  upgrade path. `http.Exchange` replies also drop hop-by-hop `Upgrade`/`Connection` headers
  (`forbidden_response_header`), so the 426 version-mismatch reply carries only
  `Sec-WebSocket-Version: 13` (the RFC 6455 required header); the 101 response uses the
  `Outcome.Upgrade` path and carries the full upgrade headers.
- **Close echo and limits.** Peer Close frames are echoed with the same status code and an empty
  reason (RFC 6455 allows this). Slow subscribers overflow the bounded outbox or transmit buffer
  and are closed with 1013; excess connections above `max_connections` are upgraded then closed
  with 1013; oversized frames/messages close with 1009; invalid UTF-8 closes with 1007; unmasked
  or malformed frames close with 1002.
- **Dispatch scope.** The 281-method parity table (`known_method`) is complete for tag
  classification, but only the three real parity handlers plus five demo handlers are wired.
  Unknown tags exit `Die` with `Unknown request tag: <tag>`; known-but-unimplemented tags exit
  `Die` with `RPC method not implemented: <tag>`. Payload validation uses the contracts schema
  runtime for `server.listTextGeneratorModels` input/result and `auth.AuthAccessStreamEvent`
  events, with object/custom checks for the other wired handlers; arbitrary JSON payload schemas
  for the remaining 278 parity methods are not dispatched yet.

### WS gotchas found while porting

- `Vec.push_bytes` / `copy_from_slice` on an empty `Vec` trap `bounds_check`; fragmented message
  assembly appends bytes with a `Vec.push` loop.
- A `match` over a linear value must use `match move value`; linear fields in a tuple must be
  destructured rather than copied; layer linear state needs `defer` cleanup.
- `std.sys.Stdio.eprintln` returns `()` (no `?? ()`), and `write_err` does not exist (use
  `eprintln` or `write_err_bytes`).
- `http.Response` handler headers are sanitized on extraction: `Upgrade` and `Connection` are
  stripped, and `Content-Type` is emitted once.
- `ws_decode_frame` returns `Malformed` after unmasking, but `Malformed` carries no reason; when
  classifying a malformed frame for the Close code (`1007` invalid UTF-8 vs `1002` protocol
  error), the raw receive buffer still holds masked payload bytes. Unmask the payload before
  UTF-8 validation and mirror the decoder's header checks first (reserved bits, minimal length
  encoding, extended-length header offset, control-frame constraints, Close code validity).
  Random client masks in the Node interop harness caught this: masked bytes can themselves be
  valid UTF-8, which made an invalid payload intermittently report `1002` instead of `1007`.

## Client runtime core (`packages/client-runtime`, C0 slice 3)

Blood-native state primitives, typed Effect RPC client bridge over the parity
`contracts.rpc_definitions` method table (281 methods, 4 telemetry-stripped methods rejected),
and a WebSocket connection supervisor tested live against the `ws` demo server. Pure modules
have no host capabilities; only the live transport and demo client touch `http.WsConn` / sockets.

| Blood source | Contents |
| --- | --- |
| `src/state.blood` | `Store<T>` (`Shared<Mutex<StoreState<T>>>` with value + monotonic revision), JSON helpers `json_get`/`json_snapshot`, structural equality `same_data`/`same_data_ignoring`, and VCS status revision digests `working_tree_status_revision`/`branch_changes_status_revision` (`state/revisionedQuery.ts`, `state/sameData.ts`). |
| `src/query_cache.blood` | Revisioned query cache (`QueryCache`, `ReadOptions`, `ReadDecision`, `ReadAction`, `Overtaken`): refetch when the workspace revision or detail revision changes, one overtaken restart/owed follow-up, subscription reads never wait, failures are not cached, explicit invalidation (`state/revisionedQuery.ts`). |
| `src/selectors.blood` | Memoized `SelectorCache`/`select` keyed by structural input equality and thread ordering: RFC3339 timestamps, activity/settled resolution, `sort_threads`/`sort_settled_threads`, `get_latest_thread_for_project` (`state/threadSort.ts`). |
| `src/subscriptions.blood` | `Multiplexer`: one live run per canonical `method:payload` key (key-order independent `subscription_key`), refcounted readers, latest-value replay, idle TTL expiry, failed-run invalidation with generation bump (`state/sharedSubscriptions.ts`). |
| `src/errors.blood` | Transport/connection message classification and network blocking hints (`errors/transport.ts`, `errors/network.ts`). |
| `src/outbox.blood` | Thread outbox delivery policy: exponential retry delay (1s→16s cap), `resolve_thread_outbox_delivery_action`, retryability classification, optimistic `pending_thread_creation_shell`, and the `Outbox` queue (enqueue/due/ack/retry/remove/plan) (`state/threadOutbox.ts`). |
| `src/command_queue.blood` | Per-(environment, thread) serial command lanes, optimistic `PendingUpdate` patches, accept/confirm/rewind cursor semantics, `apply_pending_thread_updates`, `pending_thread_ids`, `snapshot_sequence_of` (`state/threadCommandQueue.ts`). |
| `src/rpc_codec.blood` | Effect RPC JSON wire codec + typed method bridge: `RpcRequestId`, method lookup over `contracts.rpc_definitions` (281 known, 4 stripped rejected as `StrippedMethod`), payload/success/chunk/error validation through `contracts.schema_runtime`, client frame builders (`Request`/`Ack`/`Acks`/`Interrupt`/`Ping`/`Eof`), server message parser (`Chunk`/`Exit`/`Defect`/`Pong` + batch arrays), and `RpcError` mapping/retry classification (`rpc/client.ts`, `ws/rpc.blood` wire shapes). |
| `src/rpc_client.blood` | Sans-I/O `RpcClientCore`: request id allocation (`r<n>`), typed/raw begin, response correlation, typed decode of chunks/success/errors, windowed stream ack batching (JSON array frame), timeouts with `Interrupt` frames, cancel/cancel-all, defect and batch handling. |
| `src/connection.blood` | `ConnectionSupervisor` state machine: exponential backoff ladder with jitter, fast first session-loss retry (125–250ms), 30s stable-connection ladder reset, approval-pending 4s cadence (150 fast retries), idle-only Ping/Pong heartbeat with 15s timeout, generation bumps, `retry_now`/`disconnect`, ack-window parsing and `build_ws_url` (`orchestrationProtocol=2&ackWindow=1..4`). |
| `src/live_connection.blood` | `LiveConnection`: dials `http.WsConn`, drives the core + multiplexer, reconnects with backoff and resubscribes active typed/raw streams with new request ids, idle TTL expiry with `Interrupt`, transport-loss handling (`transport_lost`), queued `LiveEvent`s, typed/raw unary `call`/`call_raw`, typed/raw `subscribe`/`subscribe_raw`, `unsubscribe`, `tick`/`pump`/`poll_once`, clean `close`. |
| `src/demo_client.blood` | Runnable demo client (`blood run client_runtime.main`): connects to the ws demo server, runs `server.probe`, `demo.echo`, `demo.fail`, `subscribeAuthAccess` (ack window 4), and a `demo.subscribeRoom`/`demo.say` broadcast round trip. |
| `src/story_specs.blood` | Registry of the 14 `packages/client-runtime/stories/*.story.ts` suites: 216 static scenarios (matching `catalog.json` `clientStories`), 30 `Ported`, 1 `Live`, 185 `Deferred` with reasons. |
| `src/story_tests.blood` | 30 ported story scenarios named with the exact TS scenario titles plus a registry integrity test, exercising the state/query/mux/outbox/queue/rpc/connection primitives. |

Tests (94 in `packages/client-runtime`, all green in `blood test`):

| Test file | Tests | Coverage |
| --- | --- | --- |
| `state_tests.blood` | 5 | Store revision/value, JSON snapshots, structural equality, sameDataIgnoring, status revision digests. |
| `query_cache_tests.blood` | 7 | Revisioned read decisions, overtaken/restart/owed follow-ups, subscription reads, failures, invalidation, detail revisions. |
| `selectors_tests.blood` | 7 | Selector memoization, RFC3339 parsing, activity/settled timestamps, sort orders, latest thread per project. |
| `subscriptions_tests.blood` | 5 | Shared runs, late reader latest value, failed-run invalidation, TTL expiry, canonical keys, completion. |
| `outbox_tests.blood` | 7 | Retry delay ladder, delivery-action matrix, retryable errors, transport messages, queue retry/ack/remove, plan_thread, creation shell. |
| `command_queue_tests.blood` | 4 | Lane serialization, optimistic patch overlay/confirm, failure cleanup, rewind. |
| `rpc_codec_tests.blood` | 7 | 281/4 method table, payload/success/error schema validation, frames, batch parse, failure causes, error tags/messages/retry. |
| `rpc_client_tests.blood` | 8 | Typed unary, validation errors, raw calls, typed failure decoding, windowed ack batching, timeouts/cancel, defects/batches. |
| `connection_tests.blood` | 7 | Backoff ladder/jitter, connect/success/disconnect/retry_now, failed attempts, first-loss fast retry + 30s reset, approval-pending cadence, heartbeat, URL/ack-window helpers. |
| `live_tests.blood` | 5 | Real loopback `BoundServer` + `WsExchange` + `ws_event_loop`: typed probe/raw echo/fail/validation/timeout; typed stream ack window + multiplexed readers + interrupt; raw room broadcast between two connections; heartbeat Pong + transport loss reconnect/resubscribe; dial failure backoff. |
| `story_tests.blood` | 31 | 30 ported story scenarios + story registry integrity (14 stories / 216 scenarios). |

Run checks:

```sh
export PATH="$HOME/.blood/toolchains/v0.0.28:$PATH"
cd blood
blood check
blood test packages/client-runtime
blood test -k client_runtime
# demo client against the ws demo server:
PORT=17878 blood run ws.main
# in another shell:
CLIENT_RUNTIME_URL=ws://127.0.0.1:17878/ws blood run client_runtime.main
```

The demo client was verified live against `ws.main`: `connected: generation=1`, `server.probe`,
`demo.echo`, `demo.fail` (mapped to `Failure` with `DemoFailure`), `subscribeAuthAccess` snapshot +
clientRemoved chunks with revision progress (ack window 4), `demo.say delivered=1`, and the
`demo.subscribeRoom` broadcast message.

### Client runtime decisions and limitations

- **`ws` is a `test_deps` dependency, not a library `deps` dependency.** The wire codec defines
  its own `client_runtime.rpc_codec.RpcRequestId` (`Str | Num` with `dup`/`to_json`/`same`)
  matching the ws package's id shape. Adding `ws` to `deps` made the compiler treat `ws` as a
  member in another package's deps and refuse `blood run ws.main` ("a non-root package's `main`
  cannot carry `needs` as a binary entry"); keeping `ws` in `test_deps` leaves `blood run ws.main`
  and `blood run client_runtime.main` both working and gives live tests access to the demo server.
- **Ack batching sends a JSON array of `Ack` messages.** The ws demo server releases one unacked
  slot per `Ack` message (and allows up to `ackWindow` unacked chunks), while the TS client batches
  acks by `wsAckWindow`. `encode_acks(id, count)` emits one Ack object for 1 and a JSON array frame
  of `count` Ack objects otherwise; the server's inbound parser accepts array batches, so the
  window stays full without per-chunk frames.
- **`WsConn.next_event` timeout is idle, not loss.** `http.WsConn.next_event` fails with
  `WsConnError.Transport(FetchError.Timeout)` when the poll deadline elapses; `poll_once` treats
  only that error as "no event" and marks transport loss on real read errors/Closed frames.
- **Subscription idle TTL.** `Multiplexer.unsubscribe` keeps an idle run until `subscription_idle_ttl_ms`
  expires; `LiveConnection.unsubscribe` stops the wire subscription immediately when the TTL is 0
  (default `LiveConfig` uses 60s), and `tick` expires idle runs and sends their `Interrupt` frames.
- **Plaintext `ws://` only** for the same reason as the ws package (`pkg/http` rejects upgrades on
  TLS sessions); the supervisor's URL builder still accepts `wss://` base URLs.
- **Story coverage.** The 14 client-runtime story suites are 216 static scenarios in total; 30
  core scenarios are ported as named tests in `story_tests.blood`, 1 clean-close scenario is
  verified live in `live_tests.blood`, and 185 scenarios from domains outside this slice
  (DPoP/relay authorization, onboarding, pull requests, command permissions, environment HTTP auth,
  boot-service updates, VCS commands, shell handshake/cache origins, deferred-turn runs, platform
  activity cadence, usage persistence) are recorded as `Deferred` with reasons in
  `story_specs.blood`. Telemetry/tracing scenarios are deferred as stripped by policy.

### Client runtime gotchas found while porting

- Blood 0.0.28 cannot store capturing closures in locals or forward them through wrapper
  parameters; `select` takes the compute closure inline at each call site, and `Shared.with_mutex`
  closures are written at the call site.
- Struct literals take commas between fields (`Name { a: 1, b: 2 }`) while function parameter
  lists do not; `Vec` literals are written `[]` then `push` (or `[a, b]` without trailing commas).
- Linear `Option<http.WsConn>` fields are moved out with `std.mem.replace` and put back after use;
  `LiveConnection` is linear and consumed by `LiveConnection.close(move lc)`.
- Integer literals used in arithmetic should stay within `i64` range: multiplying by a u64
  constant above `2^63` trapped `integer_overflow` in native tests, so backoff jitter seeds use
  small multipliers.
- `std.sys.Stdio.eprintln`/`write_out` require `std.sys.Stdio`; non-entry helper functions cannot
  provide `std.sys.Net.Live`-style layers, so the live loopback harness provides them in the test
  body and forks the server loop and client suite inside a `scope { ... }` block.

## Telemetry stripped

Per project policy (CREW.md, 2026-12-31), telemetry/analytics is not ported into Blood
(`stripped` in the TCOD-6 report). This slice strips:

- **WS methods (4)**, omitted from `WsMethod`/`WS_METHODS` and listed in
  `method_tables.json.strippedWsMethods`: `agentFeedback.answerRequest` (agent-feedback
  telemetry), `server.checkOtlpEndpoint` (OTLP tracing/export), `server.setTelemetryTier`
  (telemetry tier / fleet sync), `server.reportClientError` (crash reporting).
- **Contract modules (not ported)**: `packages/contracts/src/agentFeedback.ts` (agent-feedback
  report/trace/preview), the `RelayMobileTelemetry*` group in `relay.ts`, telemetry-tier and
  fleet-sync fields in `settings.ts`/`server.ts` (`ServerTelemetryStatus`,
  `ServerSetTelemetryTierInput`, `TelemetryLockedError`, `ServerObservability` OTLP fields),
  `ServerReportClientErrorInput` (crash reports), and the agent-feedback preview/trace fields in
  `orchestrationV2.ts`.
- **Slice 2 schema strip**: the generator skips three whole settings schemas —
  `settings.AgentFeedbackMode`, `settings.ObservabilitySettings`, `settings.TelemetryTier` — and
  strips mixed fields recorded in `schema_parity.json.catalog.mixedFields` (8 schemas):
  `environment.ExecutionEnvironmentCapabilities` (`otlpEndpointCheck`, `agentFeedback`,
  `telemetryTiers`), `managedPolicy.ManagedPolicyLimits` / `ManagedPolicySummaryLimits`
  (`telemetry`), `settings.ClientServerSettingsPatch` (`agentFeedback`, `observability`),
  `settings.ClientSettingsSchema` (`telemetryTier`, `telemetryTierUpdatedAt`),
  `settings.ServerSettings` / `ServerSettingsFullWire` / `ServerSettingsPatch` (`agentFeedback`,
  `telemetryTier`, `telemetryTierUpdatedAt`, `observability`). `settings.ServerSettingsUpdateResult`
  is additionally stripped by hand for the same four fields (it is a custom sparse-envelope
  transform and is not listed in the upstream catalog's mixed-field map).
- **Slice 2 pure/table strip**: no telemetry-tier/agent-feedback/observability pure functions or
  constants are ported; `clientRpcPermissions.CLIENT_GUARDED_RPC_SCOPES` omits the 3 stripped
  wire methods (`server.checkOtlpEndpoint`, `server.setTelemetryTier`,
  `agentFeedback.answerRequest`), records them in `strippedTable`, and the Blood test asserts
  they are absent from the guarded table and listed in `stripped_methods()`.
- **Slice 4 RPC/schema strip**: `rpc_definitions.blood` omits the 4 telemetry RPC methods from
  `RPC_DEFINITIONS` and lists them in `STRIPPED_RPC_METHODS` with reasons; the generator fails if
  a kept RPC root references a stripped schema or the strip list names an unknown method. The
  generator also excludes 17 additional whole schemas from registry closure (20 stripped schemas
  total): `agentFeedback.AgentFeedbackAnswerInput`, `AgentFeedbackKind`, `AgentFeedbackPreview`,
  `AgentFeedbackRequestError`, `AgentFeedbackRequestStatus`, `AgentFeedbackTrace`,
  `relay.RelayMobileTelemetrySignal`, and `server.ClientErrorSource`, `OtlpEndpointCheckInput`,
  `OtlpEndpointCheckResult`, `OtlpEndpointSource`, `OtlpSignal`, `ServerReportClientErrorInput`,
  `ServerSetTelemetryTierInput`, `ServerTelemetryStatus`, `TelemetryLockSource`,
  `TelemetryLockedError`. Mixed-field additions: `desktopBootstrap.DesktopBackendBootstrap`
  (`otlpTracesUrl`, `otlpMetricsUrl`, `otlpLogsUrl`, `desktopTelemetryFd`,
  `desktopTelemetryControlFd`), `resourceTelemetry.ShellEnvironmentPatch` (`DO_NOT_TRACK`,
  `T3CODE_TELEMETRY_ENABLED`, `T3CODE_TELEMETRY_TIER`),
  `server.ServerConfigSettingsUpdatedPayload` (`telemetry`, `relayTracingAllowed`), and
  `server.ServerObservability` (14 OTLP/relay/telemetry fields). Nested `STRIPPED_PATHS`:
  `server.ServerConfigStreamSettingsPatchedEvent.payload.{telemetry,relayTracingAllowed}` and
  `server.CompactServerConfig.settings.{agentFeedback,telemetryTier,telemetryTierUpdatedAt,observability}`.
  The generator's fixture model strip is AST-guided across nested named schemas and these paths,
  and the RPC tests assert stripped methods/fields are absent from definitions, descriptors, and
  vectors.

**Kept** (not stripped): local-only diagnostics — `server.getTraceDiagnostics`,
`server.getProcessDiagnostics`, `server.getHostResources`, `server.getProcessResourceHistory`,
and the resource-telemetry diagnostics methods (`server.getResourceTelemetryHistory`,
`server.retryResourceTelemetry`, `subscribeResourceTelemetry`, backed by
`resourceTelemetry.ts` for the CPU/memory/process diagnostics view) — plus the triage
self-improvement workflow (`server.prepareTriage`) and provider usage/limits views
(`server.getUsageSummary`, `server.refreshUsageRates`, `server.getProviderRuntimeModeLimits`).
The generator fails if the strip list names a method that disappears upstream, and the Blood
test asserts each stripped wire is absent from `WS_METHODS` and does not parse.

## agnogad parity harness (`parity/cli_args`, `parity/managed_policy`, `parity/orchestration_v2`, `parity/rpc_definitions`)

Four pure units are verified with agnogad/blood-anything's `json-function` gate against the
original TS oracle. Each unit is a scoped directory (agnogad's recording provenance hashes the
cwd, so keep each isolated):

```sh
export PATH="$HOME/.blood/toolchains/v0.0.28:$PATH"
AG=~/.capy/work/tcod2/agnogad-blood-anything/target/release/blood-anything

cd blood/parity/cli_args
$AG gate cli_args --json     # PASS: 29/29 replay, 16/16 held-out differential
$AG drift cli_args           # OK: recording matches source snapshot
$AG canary cli_args          # 29/29 accepted; altered outputs/exits rejected
$AG fuzz cli_args --iterations 30 --seed 42   # 30/30 matched

cd blood/parity/managed_policy
$AG gate managed_policy --json  # PASS: 68/68 replay, 16/16 held-out differential
$AG drift managed_policy        # OK: 68/68 recorded cases unchanged
$AG canary managed_policy       # 68/68 accepted; altered outputs/exits rejected
$AG fuzz managed_policy --iterations 30 --seed 42   # 30/30 matched

cd blood/parity/orchestration_v2
$AG gate orchestration_v2 --json # PASS: 172/172 replay, 16/16 held-out differential
$AG drift orchestration_v2       # OK: 172/172 recorded cases unchanged
$AG canary orchestration_v2      # 172/172 accepted; altered outputs/exits rejected
$AG fuzz orchestration_v2 --iterations 30 --seed 42   # 30/30 matched

cd blood/parity/rpc_definitions
$AG gate rpc_definitions --json  # PASS: 335/335 replay, 16/16 held-out differential
$AG drift rpc_definitions        # OK: 335/335 recorded cases unchanged
$AG canary rpc_definitions       # 335/335 accepted; altered outputs/exits rejected
$AG fuzz rpc_definitions --iterations 30 --seed 42   # 30/30 matched
```

- **`cli_args`**: `trimUnescapedCliArgEdges` from `baseSchemas.ts`; 29 cases (12 manual + 17
  generated edge cases). `manual_cases.jsonl` adds whitespace and trailing-backslash edge cases
  on both sides of each branch.
- **`managed_policy`**: the default function is `managedUpdatesMessage` from `managedPolicy.ts`;
  the port also dispatches the other 10 pure managed-policy functions for manual cases. 68
  cases = 17 generated edge cases for `managedUpdatesMessage` + 51 manual cases covering all 11
  functions (`manual_cases.jsonl`). The default function implements JS `String(value)` coercion
  for protocol values, including protocol markers (`$undefined`, `$num` NaN/Infinity/-0, `$set`,
  `$bytes`, arrays/nested arrays, plain objects, numbers via JS number formatting, and
  missing/extra arguments). Because agnogad's `record` enforces that every case targets the
  manifest's default function, the other-function manual cases were captured from the same
  `managed_policy.mts` oracle driver and merged into `cases/cases.jsonl`; `recorded-from.json`
  records the resulting case digest and source-tree fingerprint (verified by `gate`).
- **`orchestration_v2`**: the default function is `parseGoalCommand` from
  `orchestrationV2.ts`; the port also dispatches the other 22 pure helpers for manual cases
  (all 23 helpers covered). 172 cases = 17 generated edge cases + 155 manual cases
  (`manual_cases.jsonl`), including the `/goal` command variants, Unicode trim/objective cases,
  protocol-marker args, V8 `TypeError` messages for non-message args (`attachments`/`trim`),
  and the JS `undefined` marker (`{"$undefined":true}`) for undefined-returning helpers. As with
  `managed_policy`, the other-function manual cases were captured through the same
  `orchestration_v2.mts` oracle driver and merged into `cases/cases.jsonl`, with
  `recorded-from.json` updated to the resulting case digest and source-tree fingerprint (source
  tree = `orchestration_v2.mts` + `manual_cases.jsonl`; verified by `gate` and `drift`).
- **`rpc_definitions`**: default function `lookupRpcDefinition` from `rpc_definitions.mts`
  (snapshot of the parity golden's 281 parity + 4 stripped RPC rows). Returns parity metadata
  (`status`, `key`, `method`, `rpc`, `table`, `stream`, `payloadRef`, `successRef`, `errorRef`),
  stripped metadata (`status`, `key`, `method`, `rpc`, `table`, `stream`, `reason`), or `null` for
  unknown/non-string/missing arguments. 335 cases = 8 generated edge cases + 327 manual cases
  (`manual_cases.jsonl`: all 281 parity + 4 stripped lookups, 20 unknown/whitespace/case variants,
  17 non-string/protocol-marker args, missing/extra args). `recorded-from.json` records the
  335-case digest and 2-file source fingerprint (`rpc_definitions.mts` + `manual_cases.jsonl`).
  Result fields are named `*Ref` because the json-function comparator rejects any success value
  containing an `"error"` key.
- Each unit pins `toolchain: "0.0.28"`. See
  `parity/cli_args/blood/cli_args/REPORT.md`,
  `parity/managed_policy/blood/managed_policy/REPORT.md`,
  `parity/orchestration_v2/blood/orchestration_v2/REPORT.md`, and
  `parity/rpc_definitions/blood/rpc_definitions/REPORT.md` for the latest scorecards.

## Compiler 0.0.27 → 0.0.28

The workspace was switched to 0.0.28 after the project adopted it for the web client. No Blood
source changes were needed: `blood check` and the workspace tests pass unchanged, and all four
agnogad gates pass on 0.0.28 (`blood 0.0.28 (#43475fb3)`, cli_args 29/29, managed_policy 68/68,
orchestration_v2 172/172, rpc_definitions 335/335, each + 16/16 held-out differential). APIs used
are stable
across 0.0.27/0.0.28: `std.json.Value`/`ObjectBuilder`, `std.text.push_f64_shortest_compact`,
`std.num.parse_f64`, `@std.Json(transparent)`/`rename`, `std.buf`, `std.Map`, `test_caps: [.Fs]`
with `provide { std.sys.Host }`.

## Gotchas found while porting

- Blood's `std.text.trim` trims ASCII whitespace only; JS `String.prototype.trim` trims Unicode
  whitespace (U+00A0, U+1680, U+2000–200A, U+2028/2029, U+202F, U+205F, U+3000, U+FEFF). The JS
  trim set is implemented manually in `contracts.base_schemas` and `contracts.utf8`.
- `std.text.push_f64_shortest_compact` gives shortest round-trip digits but serde_json layout
  (no `e+`, different fixed/exponential thresholds). `canonical_digest.js_number_text` re-lays
  those digits out with JS rules (fixed for decimal point −5..21, `e+` exponents, `-0` → `0`,
  non-finite → `null`).
- Effect Schema `Int` accepts only safe integers (`|n| ≤ 2^53−1`), accepts `1.0`/`1e2`/`-0`, and
  rejects `9007199254740992` as “Expected an integer”; encode re-validates checks (e.g. blank
  branded IDs fail encode too).
- Object key sorting in canonical JSON is UTF-16 code-unit order (JS `.sort()`), not UTF-8 byte
  order — e.g. `中` < `😀` < `U+FFFD`; `contracts.utf8.cmp_utf16` matches JS.
- `let` is mutable; read params cannot be moved out of; `Obj.to_value` consumes the builder, so
  clone first when the builder is reused; `dbg` moves its argument.
- Tests need `provide { std.sys.Host }` to use `std.sys.Fs` (a pure package cannot provide
  `std.sys.FsSys` without an `ffi` manifest).
- The schema runtime resolves `Ref` nodes through `schema_registry.descriptor` when computing
  missing-field defaults and encode omission, so fields whose defaults live in referenced
  schemas (e.g. `readAloud`, `backgroundActivity`) decode/encode without flattening descriptors.
- Struct descriptors drop unknown keys on decode (mirroring Effect's default struct decode);
  records keep index-signature keys. Encoding re-validates checks, so invalid decoded values
  cannot be encoded either.
- Blood string literals interpolate `$name`; use `r#"..."#` raw strings (or `$$`) for literal
  protocol marker keys such as `$undefined` and `$num` (used in the `managed_policy` and
  `orchestration_v2` ports).
- `std.text.push_byte` accepts ASCII bytes only (a non-ASCII byte traps with
  `requires_violation`). Lowercase/uppercase helpers that preserve non-ASCII text must iterate
  UTF-8 scalars and append non-ASCII chunks with `std.text.push(mut out, slice.clone())`; the
  emoji `/goal` objective case caught this in both `contracts.orchestration_v2_pure` and the
  `orchestration_v2` parity unit.
- The Effect Schema synthesizer cannot synthesize `OrchestrationV2LimitRecoveryUpdate` because
  its custom check requires `autoResume` or `snooze`; curated `auto-resume`/`snooze` valid vectors
  and a `no-auto-resume-or-snooze` invalid vector cover it instead (456/457 synthesized).
- Streaming RPCs in `rpc.ts` wrap success/error in `RpcSchema.StreamSchema` and leave
  `errorSchema` as `Never`; the generator unwraps `successSchema.success` / `successSchema.error`
  for the actual descriptors and vectors. Golden fingerprints were captured at `bb2a0d1`; all 281
  methods match names/refs/stream/stripped, with exactly one known fingerprint drift
  (`server.getWrappedHistory` success: 2668 golden vs 2914 actual bytes, from `wrapped.ts` changes
  after the golden commit). The mismatch is recorded in `rpc_methods.json` and asserted, not
  hidden by editing `parity/`.
- Telemetry stripping must be nested for slice-4 RPC schemas: `server.ServerConfig` references
  stripped `server.ServerObservability` and `settings.ServerSettingsFullWire`,
  `ServerConfigStreamSettingsPatchedEvent.payload` carries telemetry/relay flags, and
  `CompactServerConfig.settings` has telemetry fields. Root-only model stripping left telemetry
  fields in fixtures while Blood descriptors omitted them; `stripModelByAst` now walks the real AST
  (named schema boundaries + `STRIPPED_PATHS`) so fixture models match descriptors byte-for-byte.
- Nested tagged errors inside inline union roots need AST-guided model field ordering: generic
  model conversion enumerated `Error` own keys and appended `message` last (yielding
  `requiredScope` before `message` for `EnvironmentAuthorizationError`), while Blood descriptors
  and TS encode use schema property order (`_tag`, `message`, `requiredScope`). `toModelJsonForAst`
  now searches the root AST for the error struct matching `_tag` and emits fields in
  `propertySignatures` order.
- Record key validation mirrors Effect: unknown/invalid keys are dropped on decode/encode (not
  rejected), and `max_props` checks are enforced (e.g. 48-color themes, 16 credentials, 128 env
  vars, 100 provider attachments). Option values use the tagged JSON codec
  `{_tag:"Some", value}` / `{_tag:"None"}`; `DeviceHostSplit` decodes `easHosts`/`simlockHosts`
  into `hosts` and re-splits on encode; `terminal.write` enforces
  `(plainWrite === "abort") === (data.length === 0)`.
- The agnogad json-function comparator rejects any success value containing an `"error"` key
  anywhere (`canonical_response` treats it as an error envelope), so the `rpc_definitions` unit
  returns `payloadRef`/`successRef`/`errorRef` instead of `payload`/`success`/`error`. Its
  `original_cmd` is stored with relative paths (`'node' './blood/rpc_definitions/.../driver.mjs'
  './rpc_definitions.mts' ...`) so `gate`/`drift` remain portable across worktrees.
