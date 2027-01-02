# t3code Blood port

Blood-language port of t3code. The workspace mirrors the TypeScript monorepo package by package
and is validated against fixtures generated from the real TypeScript implementation.

**Compiler pin: Blood 0.0.30** (`workspace.blood` sets `toolchain: "0.0.30"`; install with
`blood toolchain install 0.0.30`, or put `~/.blood/toolchains/v0.0.30` on `PATH`).

This is a pre-alpha compiler: keep the pin and run `blood check && blood test` from this directory.

## Layout

```
blood/
  workspace.blood              Workspace { members: ["packages/*", "apps/web/client", "apps/web/contract", "apps/web/ui", "apps/web/wasm", "apps/web/server", "apps/server/persistence", "apps/server/orchestration-v2"], toolchain: "0.0.30" }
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
    p2p/                       Remote R1 transport adapter: T3 Connect identity, relay signaling, p2p_conn endpoint runtime, stream bridge, pairing, client supervisor
      package.blood            Package { name: "p2p", deps: crypto, http, tls + pinned blood-p2p @86eaf735 pure packages }
      src/                     identity, close, session, streams, relay, endpoint, pairing, bridge, supervisor + *_tests.blood
      interop/                 ts_sdk_peer.ts + README (Bun FFI SDK <-> Blood endpoint live relay ping/pong)
    p2p-interop/               Runnable TS SDK interop peer entry (`blood run p2p_interop.peer.main`)
      package.blood            Package { name: "p2p_interop", entry: "p2p_interop.peer.main", deps: p2p, crypto, http, tls }
      src/                     peer.blood (moved from p2p/src/interop_peer.blood so p2p stays a pure library)
    connect/                   Remote R2 slice 1: self-hosted T3 Connect replacement core (directory, host runtime, devices, pairing, CLI)
      package.blood            Package { name: "connect", entry: "connect.cli.main", deps: p2p, crypto, http, tls, p2p_core, p2p_conn, t3.server.persistence, bsqlite }
      src/                     config, state, directory, registry, devices, pairing_protocol, client, host, sql_auth, cli + unit_tests, sql_cli_tests, loopback_tests
    provider-core/             @t3tools/provider-core (Phase 3 provider-core slices 1–2)
      package.blood            Package { name: "provider_core", caps: [], test_caps: [.Fs], deps: contracts, shared, regex }
      src/                     slice 1 provider framework/pure surface + slice 2 Effect-service state machines, handoff/subagent/text-generation/usage logic, MCP sessions, snapshot/auth/maintenance + *_tests.blood
    provider-testing/          @t3tools/provider-testing helpers (Phase 3 provider-core slices 1–2)
      package.blood            Package { name: "provider_testing", caps: [], test_caps: [.Env, .Fs, .Process], deps: contracts, shared, provider_core, regex }
      src/                     replay gate/transcript/workspace + git checkpoint fixtures, fake CLI plan, TestProviderHost config helpers, adapter harness/contract helpers + *_tests.blood
    effect-acp/                @t3tools/effect-acp generated schema/runtime + live peer helpers (Phase 3 ACP slices 3/2)
      package.blood            Package { name: "effect_acp", caps: [], test_caps: [.Fs], deps: contracts, regex }
      src/                     schema runtime + generated v1/v2 descriptors, meta, errors, protocol, client normalization + *_tests.blood
      fixtures/                acp_schema_vectors.json + generate_schemas.mts (Effect 4.2 AST -> Blood descriptors)
    provider-acp/              @t3tools/provider-acp ACP runtime pure layer + live runtime/terminals/harness (Phase 3 ACP slices 3/2)
      package.blood            Package { name: "provider_acp", caps: [.Fs, .Env], test_caps: [.Env, .Fs], deps: contracts, shared, provider_core, effect_acp, regex }
      src/                     runtime model, session config, elicitation forms, client policy, tool activity, terminals/bridge/process pure helpers + *_tests.blood
    provider-acp-registry/     @t3tools/provider-acp-registry support/flavor helpers (Phase 3 ACP slice 3)
      package.blood            Package { name: "provider_acp_registry", caps: [.Fs, .Env], test_caps: [.Env, .Fs], deps: contracts, shared, provider_core, effect_acp, provider_acp, regex }
      src/                     registry settings/search/distribution, session pages, auth state, flavor forms/subagents, MCP transport + *_tests.blood
    shared/                    @t3tools/shared pure subset (Phase 1 shared slice 1)
      package.blood            Package { name: "shared", deps: contracts, md, html, regex }
      src/                     path/string/git/terminal/markdown/HTML helpers + *_tests.blood (see shared source map)
      fixtures/                TS-generated golden fixtures + generate.mts
  apps/
    web/                       t3code web client (C1 slice 4; see apps/web/README.md)
      contract/                t3web.contract: 49-file route table (47 URLs + 2 layouts), RPC + LiveEvent + Props, orchestration command builders (incl. runtime-request.respond, forceStopThread)
      client/                  t3web.client: vendored pure client-runtime subset + web.Wire codecs
      ui/                      t3web.ui: shell, thread list/view + rich interactive/live timeline (markdown/code/math/mermaid, SSE turn-item deltas, approvals, stop/force stop, plan/todo actions, subagent links), real composer (markdown toolbar/preview, mentions, slash commands/skills, attachments, model/permission pickers, queue/steer, drafts), Settings Appearance, diagnostics, /ui-kit demo
      wasm/                    t3web.wasm: zero-import island cdylib
      server/                  t3web.server: SSR host, RPC, SSE + 50 ms ticker, local orchestration mock backend + composer catalog
      public/                  app.css, composer.js (composer DOM bridge) + fonts
    server/persistence/        t3.server.persistence (statev2 SQLite schema + migration chain)
      package.blood            Package { name: "t3.server.persistence", caps: [.Clock,.Fs,.Random,.Stdio] }
      src/                     .blood sources + *_tests.blood (see persistence slice below)
      fixtures/                generate_migrations.mts (TS oracle -> migrations_data.blood)
    server/orchestration-v2/   t3.server.orchestration-v2 (Phase 2 orchestration-v2 core slices 1–3 + persistence integration + command dispatch slice 1)
      package.blood            Package { name: "t3.server.orchestration-v2", caps: [], test_caps: [.Fs], deps: contracts }
      src/                     .blood sources + *_tests.blood (see orchestration-v2 core slice below)
  parity/
    acp_unnamed/               agnogad blood-anything parity unit (not a workspace member)
    agent_tools/               agnogad blood-anything parity unit (not a workspace member)
    cli_args/                  agnogad blood-anything parity unit (not a workspace member)
    managed_policy/            agnogad blood-anything parity unit (not a workspace member)
    markdown_frontmatter/      agnogad blood-anything parity unit (not a workspace member)
    orchestration_v2/          agnogad blood-anything parity unit (not a workspace member)
    orchestration_v2_cjk_search/  agnogad blood-anything parity unit (not a workspace member)
    orchestration_v2_core/     agnogad blood-anything parity unit (not a workspace member)
    orchestration_v2_notification_mailbox/  agnogad blood-anything parity unit (not a workspace member)
    orchestration_v2_was_cut_owing_output/  agnogad blood-anything parity unit (not a workspace member)
    persistence_migrations/    agnogad blood-anything parity unit (not a workspace member)
    rpc_definitions/           agnogad blood-anything parity unit (not a workspace member)
    scheduled_task/            agnogad blood-anything parity unit (not a workspace member)
```

`parity/` is intentionally outside the workspace members so the agnogad units' standalone
packages (`parity/acp_unnamed/blood/acp_unnamed/`, `parity/agent_tools/blood/agent_tools/`,
`parity/cli_args/blood/cli_args/`,
`parity/managed_policy/blood/managed_policy/`,
`parity/markdown_frontmatter/blood/markdown_frontmatter/`,
`parity/orchestration_v2/blood/orchestration_v2/`,
`parity/orchestration_v2_cjk_search/blood/orchestration_v2_cjk_search/`,
`parity/orchestration_v2_core/blood/orchestration_v2_core/`,
`parity/orchestration_v2_notification_mailbox/blood/orchestration_v2_notification_mailbox/`,
`parity/orchestration_v2_was_cut_owing_output/blood/orchestration_v2_was_cut_owing_output/`,
`parity/persistence_migrations/blood/persistence_migrations/`,
`parity/rpc_definitions/blood/rpc_definitions/`,
`parity/scheduled_task/blood/scheduled_task/`) are not compiled as part of the main workspace.
`parity/` inside `blood/` is distinct from the repo-root `parity/` golden corpus.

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
| Effect Schema ASTs for the tier-2 modules + slice-5 domain modules + RPC roots | `src/schema_registry.blood` (generated) + `src/schema_runtime.blood` | **2216** descriptors (5.1 MB / 11,345 lines): **1934** kept target schemas (457 from slices 1–4 + 1477 from the 68 slice-5 modules) + 3 extra roots (`git.GitPreparePullRequestThreadInput`, `git.GitRunStackedActionInput`, `peerLink.PeerLinkLinkPairingInput`) + 641 RPC payload/success/error roots (400 named + 241 inline synthetic) + external closure schemas; the 20 stripped telemetry schemas are absent. `schema_runtime` is a generic JSON-level codec interpreter (`decode_named`, `encode_named`, `decode`, `encode`, `same_json_value`, `json_equal`, `js_trim`, `parse_date_time_utc`, `matches_pattern`, `utf16_len`, `descriptor_struct_fields`) with `CodecError` reasons, structs, records (incl. `max_props`), tuples, `Never`, Option JSON codec (`{_tag:"Some",value}` / `{_tag:"None"}`), arrays, unions, optional/default transforms, and the custom transforms used by the ported modules (model selection, provider env vars, chat attachments, read-aloud mapping, legacy writing style, binary-path fallback, hidden thread tags, duration-from-millis, sparse settings envelopes, defects, `DeviceHostSplit`, plus orchestration-v2 compact-shell wire, record id table, forward-compatible union arrays, projected turn-item arrays, unknown thread stream events, legacy background work icons, unknown kind union fallbacks). Slice 4 adds string checks `IsoWithOffset`/`WebhookDedupeTemplate`/`Uuid`, array check `ProviderAttachmentLimits`, object checks `TurnDiffRange`/`TerminalWriteAbortPair`/`CompactServerConfig`, and 19 string patterns (`ImageFileExtension`, `HexColor`, `ThemeId`, `HtmlPreviewColor`, `GitMergeBase`, `NpmSpec`, `TimeHmOptionalHourZero`, `WebhookPathExpression`, `WebhookPathPrefix`, `CssVarName`, `CsvItem`, `Sha256Hex`, `AcpAgentId`, `ErrorTag`, `AssetApiPath`, `AttachmentUploadPath`, `LocalOAuthCallback`, `HttpsNoSpace`, `OaiAppClientId`). Slice 5 adds string checks `Trimmed`/`NonEmpty`/`SingleLineName`/`PairedSurrogates`/`HttpUrlValid`/`UuidV4` (and UTC year bounds in `IsoWithOffset`), patterns `HexDash`/`Hex16`/`SecretFieldName`/`HostRequestId`/`CloudSpeechApiKey`, array checks `UniqueContextIds`/`UniqueFieldNames`, object checks `PreviewOpenTabReuse`/`PreviewExactlyOneUrlTarget`/`PreviewResizeMode`/`PreviewSinglePointerTarget`/`PreviewExactlyOneSelectorLocator`/`PreviewAtMostOneSelectorLocator`/`PreviewScrollTarget`/`PreviewWaitForCondition`/`RelayDeviceRegistration`/`ThreadMetadataRenameTitle`, and transforms `ClampMax`/`FromJsonString`/`RecordToSelections`/`SpeechBenchmark`/`SpeechBenchmarkTier`/`DropOptional`/`BoundedJson`/`Uint8Array` plus `FcArray` source-array `max_len`/`serialized_limit` params |

Slices 1–5 cover **80 of the 115** TS files in `packages/contracts/src` (90 non-test files; the 10
remaining non-test modules are `agentFeedback.ts` (telemetry-stripped), `assistantCitations.ts`,
`remoteAccess.ts`, `resourceTelemetry.ts`, `providerPolicy.ts`, and the hand-ported
`baseSchemas.ts`/`canonicalDigest.ts`/`orchestrationV2IdTable.ts`/`orchestrationV2ShellWire.ts`/`rpc.ts`);
slice 4 completes `rpc.ts` beyond its method table by generating payload/success/error descriptors
for every parity `Rpc.make`. Type-level TS machinery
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

### Slice 5 domain schema modules

Slice 5 adds **68** contract modules and **1477** kept schema descriptors (80 target modules total,
1934 kept target schemas, 14 target-module stripped schemas, 1948 exported target schemas in the
parity catalog). Slice 5 itself covers **schema descriptors and wire vectors only**; slice 6 adds
the exported pure functions and constants for these modules (below).

| Domain | Modules (kept schemas) |
| --- | --- |
| Projects, git, filesystem, terminal, review | `applicationEvent`:9, `project`:47, `projectClone`:9, `git`:41, `filesystem`:8, `vcs`:22, `terminal`:27, `sourceControl`:33, `issue`:61, `pullRequest`:107, `pullRequestReviewGuide`:7, `review`:11, `workspaceFolders`:19, `worktreeMcp`:6, `worktreeSetup`:9, `t3ProjectFile`:2 |
| Models, agents, threads, schedules | `model`:12, `modelSelection`:1, `agentSessions`:11, `agentTools`:21, `assets`:25, `chatAttachment`:15, `checkpointDiff`:9, `composerContext`:22, `composerContextClipboard`:1, `device`:54, `editor`:15, `scheduledTask`:29, `workflow`:33, `threadMetadataMcp`:3, `threadPullRequest`:9, `threadSearch`:5, `threadTags`:2, `threadTitle`:4, `secretReference`:4, `secretRequest`:5, `usageLimitSourceId`:1, `milestones`:6, `background`:10, `wrapped`:4, `homeWidget`:19, `settingsSecretValue`:3, `readAloud`:18, `providerSetup`:20, `orchestratorMcp`:69, `orchestrationDispatch`:1, `orchestrationProject`:1, `mcpApps`:9, `acpRegistry`:33 |
| Preview, browser, desktop | `preview`:35, `previewAutomation`:68, `previewCapture`:1, `browserImport`:8, `browserProfile`:4, `desktopAppActivation`:6, `desktopBootstrap`:1, `desktopBrowser`:2, `ipc`:97 |
| Sharing, relay, speech, server | `guestShare`:9, `guestStream`:3, `peerLink`:22, `relay`:121, `relayClient`:5, `relayHostRequests`:17, `environmentHttp`:28, `environmentConnectHttp`:6, `speech`:41, `server`:111 |

The 14 target-module stripped schemas are 3 `settings` schemas (slice 2), 1 `relay` schema
(`RelayMobileTelemetrySignal`), and 10 `server` schemas (crash reporting / OTLP / telemetry tier).
The 6 `agentFeedback` schemas stay excluded as additional stripped roots.


### Slice 6 pure functions and constants

Slice 6 ports the exported pure functions and constants of the 68 slice-5 modules to standalone
Blood modules, with TS-generated vectors and byte-exact tests:

- `src/slice6_helpers.blood` holds the shared JS-semantics helpers (`JSON.stringify`, JS number
  text, `encodeURIComponent`, form encoding, `toLowerCase`, `trim`, ISO-8601 date parsing).
- 19 constants-only modules are emitted from the fixture by the slice-6 generator
  (`project`, `filesystem`, `review`, `model`, `assets`, `checkpointDiff`, `composerContext`,
  `composerContextClipboard`, `workspaceFolders`, `threadSearch`, `secretRequest`, `relay`,
  `speech`, `desktopAppActivation`, `desktopBootstrap`, `ipc`, `t3ProjectFile`,
  `previewAutomation`, `browserImport`); the remaining 22 hand-written modules implement the
  pure functions and constants (`projectClone`, `issue`, `pullRequest`, `guestShare`,
  `peerLink`, `readAloud`, `workflow`, `agentTools`, `editor`, `settingsSecretValue`,
  `terminal`, `server`, `environmentHttp`, `device`, `scheduledTask`, `chatAttachment`,
  `milestones`, `preview`, `orchestratorMcp`, `acpRegistry`, `browserProfile`,
  `worktreeSetup`).
- `fixtures/pure_functions_slice6.json` records **41 modules**, **71 functions**, **168
  constants**, and **987 vectors** (`server` 206, `scheduledTask` 130, `milestones` 120,
  `editor` 69, `settingsSecretValue` 63, `orchestratorMcp` 57, `agentTools` 56, `acpRegistry`
  34, `environmentHttp` 30, `chatAttachment` 28, `preview` 25, `terminal` 23, `pullRequest`
  23, `browserProfile` 22, `workflow` 16, `worktreeSetup` 16, `issue` 13, `device` 13,
  `projectClone` 12, `guestShare` 12, `readAloud` 10, `peerLink` 9, plus constants-only
  modules). `src/pure_functions_slice6_tests.blood` asserts module/vector/constant counts and
  compares every response byte-exact with `canonicalize_json` + `same_json_value`.
- Coverage against the slice-5 exports: **71 of 85** pure exported functions (84%) and **168 of
  168** pure constants (100%). Not ported: the 5 `terminal` escape-sequence state-machine
  helpers (`terminalSequenceStateAfter`, `terminalSequenceEnd`,
  `skipTerminalSnapshotContinuation`, `retainedTerminalHistory`,
  `retainTerminalSnapshotHistory`), `server.sendingTelemetryTier` (telemetry-stripped),
  `server.expandCompactServerConfig` and `server.serverConfigSnapshotDigest` (schema-level
  helpers), `settingsSecretValue.acceptsSecretReference`,
  `settingsSecretValue.secretReferencesInSettings`, and
  `settingsSecretValue.requireSettingsSecretLiteral` (schema-level helpers),
  `threadMetadataMcp.hasOnlyPairedSurrogates` (covered by the `PairedSurrogates` schema
  check), `secretRequest.secretRequestPageUrl` (returns `URL | null`), and
  `orchestratorMcp.clampedPositiveInt` (returns an Effect Schema). Excluded from the pure
  scope: the 21 Effect `HttpApi`/`Context` classes and endpoint objects exported by `relay`,
  `environmentHttp`, and `environmentConnectHttp`, plus the 2 schema tables
  `previewAutomation.PreviewAutomationActInputs` and
  `environmentConnectHttp.EnvironmentHttpCloudErrors`; `environmentConnectHttp` has no pure
  exports. The remaining 25 slice-5 modules export only schemas.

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
`packages/contracts/fixtures/generate_schemas.mts` for slices 2–6 (Node 26 runs `.mts` directly;
`npx tsx` also works). `generate_schemas.mts` can also be run on its own:

```sh
# `effect@4.2.2` must resolve from the repo root, e.g. from a workspace install:
corepack pnpm install --filter @t3tools/contracts...
node blood/packages/contracts/fixtures/generate.mts
```

The scripts import the actual TS contracts (`baseSchemas.ts`, `canonicalDigest.ts`,
`orchestrationV2IdTable.ts`, `orchestrationV2ShellWire.ts`, `rpc.ts` incl. its `Rpc.make`
definitions and `WsRpcGroup` schemas, `orchestrationV2.ts`, all 80 target modules with their
real Effect Schema ASTs, and the slice-6 pure-function modules) and write:

| File | Contents |
| --- | --- |
| `base_schemas.json` | 221 vectors across 15 schema groups (decode/encode valid vectors + invalid-input reason codes), 402 vectors across 31 branded-ID groups, and 51 ForwardCompatible vectors (optional 6, nullable 4, omittedWhenNull 5, array 4 + 3 invalid, union 5 + 8 invalid, unionArray 4 + 5 invalid, hasUnknownUnionTag 7) |
| `canonical_digest.json` | 13 canonical JSON + FNV digest vectors (unicode key order, string escapes, JS number formatting incl. `1e400` → `null`) |
| `orchestration_v2_id_table.json` | 6 encode/decode/roundtrip cases (top-level, keyed, no-records, merged/repeated ids, empty) + 1 out-of-range invalid case |
| `orchestration_v2_shell_wire.json` | Policy tables + 20 shell wire cases (HTTP snapshot full/minimal/flags/PRs/empty/archived, archived snapshot, thread family, older-settled page, 6 stream item kinds) |
| `orchestration_v2_schema_id_table.json` | 3 TS-generated `withRecordIdTable` encode/decode/roundtrip cases (`OrchestrationV2ThreadBoundedSnapshot`, `OrchestrationV2ThreadHistoryPage` with unknown turn item dropped, `OrchestrationV2ThreadStreamItem` snapshot); each emits a non-empty `ids` table and decodes back to the plain canonical value. |
| `orchestration_v2_parity.json` | Orchestration-v2 catalog parity fixture: counts (60 public command variants/types, 27 internal command types, 26 domain-event variants / 50 types, 18 projection fields, 201 orchestrationV2 exports, 88 related exports, 9 key JSON schemas), 201 export names, 9 JSON schema field/variant summaries, command/event/projection listings, and stripped markers (4 stripped WS methods, 14 stripped schemas, `feedback_request` variant fields, ledger strip summary). |
| `method_tables.json` | Exact key/variant/wire rows for the 258 kept `WS_METHODS`, the 4 `strippedWsMethods` (with reason), all 23 `ORCHESTRATION_V2_WS_METHODS`, and counts (incl. `upstreamWsMethods: 262`) |
| `schema_vectors.json` | **2043** valid vectors (1916 synthesized + 60 parity canonical + 67 curated; the 18 synth misses are covered by curated vectors, and every one of the 1934 kept target schemas has at least one valid vector) with `schema`, `name`, `input`, `decoded`, `encoded`, `roundtrip` JSON strings; **115** invalid inputs (49 parity + 66 curated) with schema/name/input/note. Every valid vector decodes, encodes, and re-decodes byte-for-byte in Blood; every invalid input is rejected. |
| `schema_parity.json` | Parity cross-check: catalog counts (1934 target schemas, 14 stripped schemas, 1948 exported target schemas), 1934 target entries, 14 stripped entries, 11 mixed-field entries, 4 stripped WS method names; 62 canonical cases (60 roundtrip + 2 encode-mode compact-shell wire cases with upstream `expectedEncoded`), 49 invalid cases, 1 `skippedInvalidCases` golden-drift entry (`rpc.vcsCreateWorktree.rejects-git-hooks-path`), 7 `sessionGrantsScope` function vectors, 19 skipped out-of-scope case ids. |
| `rpc_methods.json` | RPC definition fixture: counts (281 definitions, 258 `wsMethods`, 23 `orchestrationV2Methods`, 35 streaming, 4 stripped, 285 upstream methods, 641 descriptor roots = 400 named + 241 inline), golden cross-check (`namesMatch`/`refsMatch`/`streamMatch`/`strippedMatch` true; 1 known fingerprint mismatch, `server.getWrappedHistory` success), 281 `methods` (key/method/rpc/table/stream + payload/success/error ref, inline flag, descriptor), 281 `goldenMethods`, 4 `stripped` + 4 `goldenStripped` (reason/goldenReason/stream). |
| `rpc_vectors.json` | RPC payload/success/error vectors: 653 valid (641 synthesized one per descriptor root + 12 curated: `DeviceHostSplit` merge, Option `None`, `terminal.write` abort-empty-data, ISO offset `runAt`, webhook dedupe/filter, MCP app document UUID, 48-color theme, theme invalid-key drop, 16 credentials, 128 env vars, turn range, scratch target) + 666 invalid (641 wrong-type one per root + 25 curated: bad `DeviceHostSplit` easHost, Option `Some` missing value, abort pairing, ISO bad day/no offset, webhook bad dedupe/filter path/list value, MCP app bad variant/not UUID, 49-color theme/bad color, 17 credentials, 129 env vars, 101 attachments/image bytes, inverted turn range, cwd not-string/blank/missing, unknown error tag, bad target tag, empty config); 0 skipped. Every valid vector has literal `input`/`decoded`/`encoded`/`roundtrip` strings and every invalid input is rejected. |
| `pure_functions.json` | 11 modules, 905 cases + constants. Structure per module: `{constants: {...}, cases: [{fn, args, expected}]}`. `orchestrationV2` adds 305 cases covering its 23 pure helpers and 10 constants. |
| `pure_functions_slice6.json` | 41 modules, 987 cases + 168 constants. Structure per module: `{constants: {...}, cases: [{fn, args, expected}]}`. Covers 71 pure functions and all 168 pure constants of the slice-5 modules (`server` 206 cases, `scheduledTask` 130, `milestones` 120, `editor` 69, `settingsSecretValue` 63, `orchestratorMcp` 57, `agentTools` 56, `acpRegistry` 34, `environmentHttp` 30, ...); constants-only modules have `cases: []`. |

`generate_schemas.mts` also regenerates `src/schema_registry.blood` (**2216** names / **2216**
descriptor functions), `src/rpc_definitions.blood`, and the RPC fixtures from the real Effect Schema
ASTs and `rpc.ts` `Rpc.make` calls, so schema changes are picked up by re-running the generator.
Both generators are deterministic: running `node
blood/packages/contracts/fixtures/generate.mts` twice leaves the working tree byte-identical
(verified on the full slice-4 tree).

`generate.mts` also regenerates `src/rpc.blood` and `src/orchestration_v2.blood` so upstream
method-table changes are picked up by re-running the generator. Fixtures are committed; re-run
the generator when the TS source changes and commit the diff. The Blood tests fail if fixtures
and port drift.

The `packages/shared` fixtures are generated separately by
`blood/packages/shared/fixtures/generate.mts` (Node 26 imports the TS modules directly; `effect`
must resolve from the repo root or via the workspace install). See the shared package section
below for the fixture list, counts and regeneration command.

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
  wire. The parity catalog test asserts all 1934 kept descriptors exist, all 14 stripped descriptors
  are absent, every one of the 11 catalog mixed fields is absent from its descriptor, and the four
  manually stripped `ServerSettingsUpdateResult` fields are absent. The invalid cross-check also
  asserts the one recorded golden-drift entry (`rpc.vcsCreateWorktree.rejects-git-hooks-path` in
  `skippedInvalidCases`) so it cannot grow silently.
- **Orchestration-v2 parity** cross-checks descriptor variant counts against the golden catalog
  (60 command variants, 26 event variants, 18 projection fields, 9 JSON schemas) and compares
  `DomainEventJson` variant type sets (same 50 types; catalog literal order differs for two
  variants). The schema-runtime shell-wire and schema id-table tests replay all 20 shell-wire
  fixture cases and the 3 id-table fixture cases through `decode_named`/`encode_named`, including
  compact-shell decode/encode and `idTable` roundtrips.

## Persistence slice 1 (`apps/server/persistence`, `t3.server.persistence`)

Ports the Phase 2 persistence foundation from `apps/server/src/persistence/` to Blood 0.0.28
through `pkg/bsqlite` (pure-Blood SQLite; no C sqlite3, no FFI): the full statev2 SQLite schema at
migration head, the 192-entry migration manifest (190 parity migrations after stripping the two
telemetry migrations), V1 upgrade paths, migration history reconciliation, and seeded data
migrations/triggers.

### Source map

| TS source | Blood source | Ported symbols / behavior |
| --- | --- | --- |
| `Migrations.ts` + `Migrations/*.ts` (192 entries) | `src/migrations_data.blood` (generated) + `fixtures/generate_migrations.mts` | Manifest + step lists for the whole chain: 192 manifest entries, 192 step lists, 711 ops (620 SQL), including the 2 stripped telemetry entries with no steps. The generator runs the real TS migrations with `node:sqlite` instrumented at execution time and captures each statement/parameter. |
| `Migrations.ts` (history reconciliation) | `src/migration_history.blood` | `HistoryRow`, `PreviewId`, `HistoryCheck`, `v2_preview_id`, `reconciled_v2_preview_history`, `check_migration_history`, `manifest_head` — exact accepted/rejected history rules for V1, V2, preview 53/54 and unknown V2 histories. |
| `Migrations.ts` (runner / `runMigrations`) | `src/migration_runner.blood` | `check_migrations`, `run_migrations` (one `BEGIN IMMEDIATE` + history insert + `COMMIT` per migration, rollback on failure, resume from partial history), preview 53/54 upgrade reconciliation, `RunOutcome` executed/skipped reporting, `MigrationError`. |
| `reconcileV2PreviewMigration.ts` | `src/migration_history.blood` + agnogad `parity/persistence_migrations` | Pure `v2PreviewId` / `reconciledV2PreviewHistory` semantics and exact JS error behavior in the parity unit. |
| `Sqlite.ts` / `schema` | `src/schema_introspect.blood` + `src/sql_util.blood` | Schema introspection (`sqlite_master` tables/indexes/triggers/views, `PRAGMA table_info`, columns/autoindexes/explicit indexes/triggers), history table existence/read, JSON/SQL helpers. |
| `Migrations.test.ts` / L5 goldens | `src/schema_parity_tests.blood`, `src/migration_history_tests.blood`, `src/migration_data_tests.blood`, `src/fixture_tests.blood` | Golden schema parity at head/V1, history/check/upgrade/rollback/read-only tests, seeded data migrations (026/044/046/85/102/161 + anchor and CJK search triggers), desktop-launch fixture reconstruction at 69 and upgrade to 192. |

### bsqlite 0.0.28 gaps and compatibility rewrites

The generator preserves TS SQL wherever bsqlite supports it and rewrites only what bsqlite 0.0.28
cannot parse/execute; each rewrite is exercised by the persistence tests:

- **Expression indexes**: `CREATE INDEX ... (expr)` returns `Error.Unsupported`; the runner records
  those 26 unique (29 across migrations) as skipped `expression_index` gaps. The golden head
  schema has 81 tables / 191 explicit indexes / 26 triggers; after filtering the 6 stripped tables
  (`agent_feedback` + 5 `message_search` shadow tables), the 26 expression indexes, and the 5
  `message_search` triggers, Blood matches 75 tables / 624 columns / 163 explicit indexes / 72
  auto indexes / 21 triggers / 0 views.
- **FTS5 trigram**: unsupported; `FtsCreate` mirrors the TS fallback (cjk `unicode61`
  contentless-delete table is created, trigram creation is skipped as `fts_tokenizer`), and
  `FtsDeleteAll` uses `DELETE FROM`.
- **`json_group_array`**: migration 026 rewrites it to an equivalent `group_concat` form, verified
  byte-for-byte against `node:sqlite` in the generator.
- **`pragma_table_info` TVF / `INDEXED BY` / CTE DML**: TVF probes become `ColumnAbsent` blocks,
  `INDEXED BY` hints are stripped, migration 044's `WITH` DML is inlined as derived tables, and
  correlated `NOT EXISTS` inside an UPDATE becomes uncorrelated `NOT IN`.
- **UPSERT and correlated subqueries in triggers**: bsqlite rejects `ON CONFLICT ... DO UPDATE`
  inside `CREATE TRIGGER` and correlated subqueries in trigger bodies (only `NEW`/`OLD` refs are
  allowed). The generator rewrites 85/102/161 count triggers to `INSERT OR IGNORE` + additive
  `UPDATE`, 102 run insert/delete to recompute affected threads, 168 anchor triggers to use
  `NEW`/`OLD` and `EXISTS`, and 163/180 CJK search triggers to `LEFT JOIN threads`.
- **Read-only connections**: `PRAGMA foreign_key_list` and `PRAGMA query_only` are unsupported on
  read-only connections in bsqlite; the fixture test compares `sqlite_master` (filtered) instead
  of `PRAGMA foreign_key_list`, and read-only head checks use `Database.open` without writes.
- **Normalization in test comparisons**: `sqlite_master` SQL is stored trimmed by bsqlite vs
  trailing whitespace in `node:sqlite`; `PRAGMA table_info` type names are case-normalized by
  SQLite (`INTEGER`/`TEXT`/`BLOB`/`REAL`); the test helper filters the 6 tables, 5 triggers and 26
  expression indexes above, checks the rewritten trigger bodies by their compatibility markers,
  and compares all remaining tables, columns, foreign keys, indexes, triggers and views strictly.
- **Data gates**: JS row-transform migrations (050/064/066/081/133/134/163/181/188) are not ported
  yet; their SQL selection gates are emitted as `DataGate` steps that fail loudly with
  `UnportedDataTransform` if any row matches. The desktop-launch fixture returns 0 rows for every
  gate, so the 69→192 upgrade succeeds; a future slice ports the JS transforms and removes the
  gates.

### Persistence telemetry strip

Migrations 108 (`AgentFeedback`) and 121 (`AgentFeedbackErrorCode`) stay in the manifest and
record history rows for compatibility, but emit no steps; the `agent_feedback` table is stripped
and excluded from the L5 parity comparison. No telemetry code is ported.

## Persistence slice 2 (`apps/server/persistence`, `t3.server.persistence`)

Ports the Phase 2 persistence stores and maintenance surface from `apps/server/src/persistence/`
to Blood 0.0.28 on top of slice 1. The persistence suite now has **75** tests (56 added in this
slice) covering the event store, command receipts, auth/session/pairing stores, provider session
runtime, issue-tracker/PR stores, SQLite open/upgrade/ownership paths, V1→V2 initialization,
offline maintenance, storage pacing, and errors/correlation.

### Source map

| TS source | Blood source | Ported symbols / behavior |
| --- | --- | --- |
| `OrchestrationEventStore.ts`, `orchestration-v2/{EventStore,LiveStreamBudget}.ts` | `src/orchestration_event_store.blood` | `EventLogState` / `open_state`, V2 event encode/decode through `orchestrationV2.OrchestrationV2DomainEventJson`, prompt dedup hints and anchors (`promptSequence` restore), `append_agent_events`, paged `read_agent_events`/`read_application_events` with `skip_unknown_event_types`, bounded replay stats, application/agent high-water marks separate from legacy rows, committed live buffering (`publish_committed`, 1000 items / 8 MiB budget). |
| `OrchestrationCommandReceipts.ts` | `src/orchestration_command_receipts.blood` | Receipt acceptance/list/prune with typed command payload validation and store error correlation. |
| `AuthSessions.ts` | `src/auth_sessions.blood` | Scope/method/device validation, UTC date normalization, create/create-if-absent/get/list-active/extend/revoke/revoke-all-except/revoke-by-proof-key/set-last-connected-at/create-replacing-active, connected-session expiry override and ordering. |
| `AuthPairingLinks.ts` | `src/auth_pairing_links.blood` | MCP-approval and peer-link subject prefixes, create/list-active/get-by-credential/find-pending-connect/record-connect-request-client/revoke/revoke-unspent-by-proof-key/consume-available with connect-device approval and trust checks. |
| `AuthConnectDevices.ts` | `src/auth_connect_devices.blood` | Device registration, trust updates, list/get, revocation and approval gating used by pairing links. |
| `ProviderSessionRuntime.ts` | `src/provider_session_runtime.blood` | Runtime mode/status validation, upsert (strips `importedTranscripts` from payload), imported transcript dedup/append/cap and ordered listing. |
| `IssueTrackerBindings.ts`, `PullRequestFilesViewed.ts`, `PullRequestReviewGuides.ts` | `src/issue_tracker_bindings.blood`, `src/pull_request_files_viewed.blood`, `src/pull_request_review_guides.blood` | Project bindings/accounts, 500-row viewed-file cap with truncation, transaction replace/delete, and generic JSON review-guide put/get. |
| `Errors.ts`, `RepositoryErrorCorrelation.test.ts` | `src/errors.blood`, `src/db_util.blood` | `StoreError` SQL/decode mapping with `Correlation` (Session/CurrentSession/PairingLink/Thread), exact TS SQL error messages, constraint mapping, JSON/row helpers. |
| `Sqlite.ts` | `src/sqlite.blood` | Memory DB at head with foreign keys, server open/migrate, CLI open with ownership lock, damaged/missing/future-schema checks, WAL-only future rejection without checkpointing, `state/server-owner.sqlite` lock lifecycle. |
| `initializeV2Database.ts` | `src/initialize_v2_database.blood` | Fresh V2 initialization, V1 logical snapshot (`sqlite_master` + row copy + indexes/triggers/views + `VACUUM`), WAL committed-only copy, abandoned `.v2-import-*` cleanup, never replaces existing V2, exact import error message. |
| `reconcileV2PreviewMigration.ts` | `src/migration_runner.blood` (`apply_migration`), `src/reconcile_v2_preview_tests.blood` | Preview 53/54 upgrade integration on raw memory databases without replaying V2 or losing import progress; pure reconciliation remains in `migration_history.blood` and the `persistence_migrations` parity unit. |
| `DatabaseMaintenance.ts` | `src/database_maintenance.blood` | Missing/InUse/Inspect/Compact/RepairChanged/RepairExpired/LegacyRemove/LegacyUnmigrated/DiskSpace/InsufficientSpace/Migration errors, `format_database_bytes`, `same_database`, header-based `auto_vacuum` read, legacy-only record inspection via two read-only connections, offline `VACUUM` + `wal_checkpoint(TRUNCATE)` compaction, legacy database + `-wal`/`-shm` deletion, pure reclaim-space decision. |
| `DatabaseStorage.ts` | `src/database_storage.blood` | Reclaim pacing constants, backlog/limit/batch/rest decisions, WAL cap check, status JSON compatible with `contracts.settings` helpers, request refusal rules, maintenance-error mapping, and `reclaim_online` VACUUM fallback. |
| `DatabaseMaintenance.ts` (`formatDatabaseBytes`) | agnogad `parity/database_maintenance` | Pure function unit with 21 recorded cases, 16/16 differential held-out inputs, and 100/100 fuzz inputs; gate PASS. |
| `Sqlite.test.ts`, `initializeV2Database.test.ts`, `DatabaseMaintenance.test.ts`, `DatabaseStorage.test.ts`, store tests | `src/*_tests.blood` | 56 new tests across the persistence suite; total 75 tests in `apps/server/persistence`. |

### bsqlite 0.0.28 gaps in slice 2

- **`auto_vacuum` / `incremental_vacuum`**: bsqlite rejects `PRAGMA auto_vacuum` queries and writes
  (the query surfaces as `Error.InvalidHeader`) and cannot execute `PRAGMA incremental_vacuum`.
  `read_storage_at` reads byte 64 of the SQLite header instead; V1 snapshots and offline compaction
  stay at `auto_vacuum = 0`; `reclaim_online` uses a single `VACUUM` fallback when incremental mode
  is requested. TS assertions that require `auto_vacuum = 2` or 8-page incremental batches are
  replaced by header/pacing/fallback tests.
- **`ATTACH` / `VACUUM INTO`**: unsupported. Legacy-only record counts open the legacy and current
  databases on separate read-only connections; V1 snapshots build a logical copy from
  `sqlite_master`, rows, indexes, triggers and views, then `VACUUM`.
- **Process locks**: bsqlite uses per-process `fcntl` locks, so a second in-process connection is
  not refused the way Node SQLite refuses it. Ownership tests assert lock-file creation and
  release/reacquire; `BEGIN EXCLUSIVE` busy errors map to `DatabaseInUse` across processes.
- **Filesystem metadata**: Blood 0.0.28 `Stat` exposes kind/dev/inode/inode_hi but no uid or
  process-liveness probe; `same_database` compares kind + file id, and PID-tagged `.v2-import-*`
  copies are left alone. `std` has no `statfs`, so `check_reclaim_space` takes caller-supplied free
  bytes and device identity; `DatabaseStorage` uses it for pure refusal/space decisions.
- **Unwired orchestration-v2 dependencies**: the SQLite projection-maintenance hooks
  (`ProjectionMaintenance.pruneEventStore` over the persistence event store,
  `rebuildMessageSearch`), `ServerSettings`, `ServerRestart` and `forkParked` are not wired; the
  merged orchestration-v2 slice 1 package provides in-memory fakes. `compact` runs offline
  `VACUUM` + checkpoint and returns zero deleted event/receipt counts; `DatabaseStorage` ports
  constants, pacing, status, refusal and fallback logic rather than the background service loop.
- **Contracts slice 5**: project-event, review-guide and issue-tracker descriptors are not ported
  yet; project event payload validation is minimal/local and review guides are stored as generic
  JSON, to be tightened when those descriptors land.

### Remaining persistence work (not in slice 2)

Still unported after slices 1–2: the persistence-backed projection stores and SQLite
`ProjectionMaintenance` prune/rebuild (the orchestration-v2 slice 1 package provides in-memory
fakes), `ServerSettings`-driven background maintenance loops, the JS row-transform migrations
listed above, and the contracts slice 5 descriptors noted above.

## Orchestration-v2 core slice 1 (`apps/server/orchestration-v2`, `t3.server.orchestration-v2`)

Additive port of the Phase 2 orchestration-v2 event-sourcing core: `EventSink`, `EffectOutbox`,
`EffectWorker`, and `ProjectionStore`/maintenance/recovery/settlement. Pure in-memory
implementations stand behind traits so persistence-backed stores (TCOD-19) can plug in later; the
package has `caps: []`, depends only on `contracts`, and strips all telemetry. 48 tests port the
TS unit-test surface (`effect_outbox_tests` 13, `event_sink_tests` 10, `projection_store_tests`
10, `effect_worker_tests` 8, `projection_recovery_tests` 4, `projection_maintenance_tests` 3).

### Source map

| TS source | Blood source | Ported symbols / behavior |
| --- | --- | --- |
| `EventStore.ts` | `src/event_store.blood` | `StoredEvent`, `ProjectStoredEvent`, `EventStore` trait, `MemoryEventStore` (`append`, `append_project_event`, `read`, `read_by_command_id`, `latest_sequence`, `latest_application_sequence`, `publish_committed`) |
| `CommandReceiptStore.ts` | `src/command_receipt_store.blood` | `CommandReceipt` (`accepted_at` epoch ms), `ProjectCommandReceipt`, `CommandReceiptStore` trait, `MemoryCommandReceiptStore` |
| `EffectOutbox.ts` | `src/effect_outbox.blood` | All 18 effect types + lanes, `retry_delay_ms`, `EffectRecord`/`PendingEffect`/`OutboxError`, `EffectOutbox` trait, `MemoryEffectOutbox` (claim predicate, serialization, retries, cancellations, `reconcile_after_process_loss` returning requeued/cancelled counts, `prune_settled`, `insert_raw`, `live_recovery_runs`), `lanes_for_requests` |
| `EventSink.ts` | `src/event_sink.blood` | `EventSink` trait and `MemoryEventSink` (`write`/`write_with_effects` with atomic rollback and effect validation, `write_if_run_current` run-status/active-attempt guards and effect cancellation, `write_if_provider_thread_owner`/`unchanged`, turn-item/subagent guards, `commit_command` idempotent receipt replay and fork/merge-back rejection, rejected command/project commits, `stream` replay filtering, normalization helpers `keep_recorded_answer`, `keep_newer_context_usage`, `keep_stored_goal`, `keep_stored_background_tasks`, `guard_request_cancellations`, `update_delegated_completion_only`) |
| `EffectWorker.ts` | `src/effect_worker.blood` | `EffectWorkerError`, `EffectExecutionError`, `EffectExecutor` trait, `retry_delay_for_attempt` (100 ms doubling cap 30 s), non-retryable provider-turn control classification, `run_claimed_once` (cancellation checks, success settlement with replay-safe requeue, failure classification/terminalization), `run_once`, `run_recovery_once`, `drain` |
| `ProjectionStore.ts` | `src/projection.blood` + `src/projection_store.blood` | `empty_projection`, `apply_to_projection` for every event type, `ProjectionStore` trait and `MemoryProjectionStore`: thread/run/turn-item/runtime-request lookups, reduced `RecordFilter` query, `is_node_stored`, `live_fork_last_shown_ordinal`/`is_run_shown_by_live_fork`, running-turn/provider-control/provider-context/runtime-response contexts, held queued runs, inherited background turn items, settlement candidates (`settlement_prefilter`, `settlement_candidate_from_shell`, `thread_activity_at_ms`, `resolve_auto_settlement_at`, `is_auto_settlement_candidate`, `is_snoozed`, `thread_has_queued_turn_start`, `has_unseen_permission_denial`, `pending_guest_message_count`), shells/snapshots, recovery thread ids for all 6 kinds, `end_deleted_thread_provider_work` |
| `ProjectionMaintenance.ts` | `src/projection_maintenance.blood` | `DELETED_THREAD_TITLE`, content fields, `PruneReport`, `content_row_count`, `purge_deleted_thread` (live-fork retention + cascade), `prune_event_store` (skips deleted threads with pending/running outbox rows, purges content, prunes non-lifecycle events, deletes settled effects of deleted threads) |
| `ProjectionRecovery.ts` | `src/projection_recovery.blood` | `RECOVERY_KINDS`, `RecoverySummary`, `recovery_threads`, `run_startup_recovery` (ends deleted-thread provider work, reconciles outbox after process loss, collects per-kind recovery lists), `pending_recovery_work` |
| `ThreadSettlementService.ts` / `resumingMessage.ts` / `shared/orchestrationV2PendingBackgroundWork.ts` / `contracts/guestShare.ts` helpers | `src/projection.blood`, `src/timeline.blood`, `src/support.blood` | Settlement/visibility helpers and JSON/ISO-time utilities (`json_equal` canonical digest, `contains_str`, `parse_iso`/`format_iso`/`parse_time_ms`/`parse_time_field`/`max_time`, `is_object`) |

### Deferred (not in slice 1)

- Persistence-backed `EventStore`/`CommandReceiptStore`/`EffectOutbox`/`ProjectionStore` (SQL query
  plans/history paging/search/checkpoint context, `TurnItemPositionStore`, `ProviderCommitBatch`
  batching) — seams are the traits; TCOD-19 persistence plugs in later.
- `RecordFilter` fields outside the reduced subset (`forkSource`, `recentCommandRuns`,
  `archiveWorkOnly`, `omitSettled*`, etc.), `StepRetention`/`pruneSteps`, live PubSub streaming
  (`stream` returns the replay snapshot), delegate launch filters, provider runtime recovery
  handlers (`ProviderRuntimeRecoveryService`), and live PR lookup/ownership/chains in
  `resolve_auto_settlement_at` (saved-link terminal + inactivity only).
- Telemetry/analytics paths are stripped per crew policy; no telemetry code is ported.

## Orchestration-v2 core slice 2 (`apps/server/orchestration-v2`, `t3.server.orchestration-v2`)

Additive port of the next tier of non-provider command/domain services from
`apps/server/src/orchestration-v2/`: queued-run ordering, dispatch-mode limits, command policy,
project commands, guest-share decisions, thread fork/deletion planning, shell change logs and
stream filtering, notification mailbox prompts, live-stream budget sizing, live-event
coalescing, pending settle scripts, and run outcome accounting. Pure deciders and state machines
are ported with their TS unit tests adapted; persistence SQL, Effect fibers/PubSub streams, and
provider adapters stay deferred. Telemetry is stripped: `RunMetrics` is ported as pure outcome
accounting only (no OTLP `Metric.update` export). 73 new tests (20 test files in the package,
121 tests total in `apps/server/orchestration-v2`).

### Source map

| TS source | Blood source | Ported symbols / behavior |
| --- | --- | --- |
| `QueuedRunOrder.ts` | `src/queued_run_order.blood` | `is_automatic_completion_run`, `last_queue_position`, `steer_queue_position`, `move_queued_run`, `queued_runs_in_delivery_order` |
| `DispatchModeLimit.ts` | `src/dispatch_mode_limit.blood` | `DispatchModes`, `RuntimeModeCeiling`, `exceeded_dispatch_mode_limit`, `narrow_to_ceiling`, `runtime_mode_ceiling_refusal`, `threads_starting_work` |
| `AgentPullRequestEnds.ts` | `src/agent_pull_request_ends.blood` | `AgentPullRequestEnd`, `agent_pull_request_end`, `any_pull_request_end`, `ends_pull_request`, `MemoryAgentPullRequestEnds` (record/get/thread ends/remove) |
| `GuestShareDecider` (`GuestShare.ts` tests) | `src/guest_share_decider.blood` | Limits and failure messages, `is_guest_share_expired`, `released_guest_attachment_ids`, `trim_resolved`, `decide_guest_share_command`, `decide_guest_message_send`, `guest_share_after_cancelled_send`, `without_guest_attribution` |
| `ProjectCommands.ts` | `src/project_commands.blood` | `ProjectCommandRejection`, `is_script_run_command`, `count_project_monogram_graphemes`, `plan_project_command` |
| `CommandPolicy.ts` | `src/command_policy.blood` | `CommandPolicyError`, provider sign-out/maintenance/goal helpers, `provider_turn_capabilities`, `provider_switch_waits_for_turn`, `can_fork_busy_source_natively`, `follow_up_owner_run`, `resolve_message_dispatch_intent`, `resolve_message_dispatch`, `unattended_steer_allowed`, `ensure_queued_messages`, `decide_steering_execution` |
| `ThreadForkService.ts` | `src/thread_fork_service.blood` | `ThreadForkPlan`/`ThreadForkPlanError`/`ThreadForkInput`, `is_forkable_source_run_status`, `forkable_source_run_status_error`, `plan` |
| `ThreadDeletion.ts` | `src/thread_deletion.blood` | `ThreadDeletionIdAllocator`, `ThreadDeletionPlan`, `plan_thread_deletion` |
| `ShellChangeLog.ts` | `src/shell_change_log.blood` | `MAX_RETAINED_AGGREGATES`, `ShellChangeEntry`, `ShellChangeLog` (record/changes_after), `make_shell_change_log`, `shell_replay_from_changes` |
| `ShellStream.ts` | `src/shell_stream.blood` | Constants (`SHELL_EVENT_BATCH_SIZE`, `SHELL_RESUME_MAX_GAP`, `SHELL_REPLAY_PAYLOAD_BUDGET_BYTES`, `SHELL_RESUME_MAX_CHANGED_ROWS`), `ShellThreadFilter`, `is_non_shell_thread_event`, `is_subagent_transcript_event`, `should_publish_shell_application_event`, `to_shell_application_event`, `coalesce_shell_application_events`, replay stats |
| `NotificationMailbox.ts` | `src/notification_mailbox.blood` | `delegated_completion_text`, `with_message_references`, `open_questions_opening`, `is_launch_completion`, `is_launch_notice_item`, `is_unread_steer`, `is_delegated_result_item`, `is_buffered_provider_notification`, `is_undelivered_mailbox_steer` |
| `LiveStreamBudget.ts` | `src/live_stream_budget.blood` | `json_string_bytes`, `estimate_json_bytes`, `estimate_serialized_bytes`, `RetainedItem`, `LiveStreamBudget` state machine (`retain`, `replace`, `release`, `deliver_batch`, `release_undelivered`, `close`, `usage`, overflow failure) |
| `ThreadLiveEventCoalescer.ts` | `src/thread_live_event_coalescer.blood` | `coalescible_update_key`, `coalesce_live_updated_events` |
| `PendingSettleScripts.ts` | `src/pending_settle_scripts.blood` | Pure mirror of the SQLite-backed queue: `from_rows`, `has`, `is_queued`, `track_begin`/`track_end`, `persist_settlement`, `unstarted`, `enqueue`, `settle`, `is_persisted` |
| `RunMetrics.ts` | `src/run_metrics.blood` | Pure outcome accounting: `RunOutcome`, `is_outcome_status`, `elapsed`, `model_family`, `prepare_run_outcomes`, `RunOutcomeRecorder` (dedup + oldest-first eviction); OTLP metric export stripped |
| shared helpers (`graphemes.ts`, `remoteQuestion.ts`, `ThreadError`, `orchestrationV2PendingBackgroundWork.ts`, `contracts/guestShare.ts`) | `src/support.blood` (extended) | `utf16_len`, `grapheme_prefix`, `compact_label`, `label_with_id`, `run_ran_after`, `latest_executed_run`, `latest_root_provider_failure`, `subagent_holds_completion` |

### Deferred (not in slice 2)

- Persistence-backed behavior: `ProjectStore`, `CommandOutputHub` SQL retention, `PendingSettleScripts` SQLite table/triggers, `RunMetrics` EventSink/SQLite lineage-in-transaction test, `CommandReceiptStore` extensions, `TurnItemPositionStore`.
- Effect fiber/stream machinery: `LiveStreamBudget`'s PubSub replay loop (`replayAndBufferProjectedLiveEvents`), `ThreadLiveEventCoalescer`'s fiber/queue coalescer, `ShellStream`'s snapshot/resume Effect pipelines, `ThreadForkService`/`ThreadDeletion` persistence orchestration.
- Provider adapter/domain modules: `NativeChildWorkQuery`, `SecretRequestRecord`, `RunCompletionReads`, `ThreadFind`/`ThreadSearch`, `ThreadLaunchService`, `ThreadMessageIntake`, `StepRetention`/`pruneSteps`, `WireProjection`, and the remaining Orchestrator/provider-session test suites. (`RuntimePolicy`, `RestartBackgroundNote`, `SubagentProjection`, `ThreadTags`, `ThreadImportService`, `ThreadManagementService` pure helpers, and `runOutput` pure helpers are ported in slice 3.)
- Telemetry/analytics export paths are stripped per crew policy; no OTLP metrics, fleet sync, or event projection telemetry is ported.

## Orchestration-v2 core slice 3 (`apps/server/orchestration-v2`, `t3.server.orchestration-v2`)

Additive port of the next tier of pure provider-agnostic services from
`apps/server/src/orchestration-v2/` (plus `packages/contracts/src/threadTags.ts`): subagent
projection, runtime-policy decisions, run-output schema/command helpers, restart background
notes, imported-history planning/SHA-256 ids and thread-import commands, thread-management run
classification/provenance helpers, and thread tags. Effect services, provider adapters, and
SQLite persistence stay deferred. Telemetry is stripped. **37 new tests** (7 new test files,
27 test files in the package, **158 tests total** in `apps/server/orchestration-v2`).

### Source map

| TS source | Blood source | Ported symbols / behavior |
| --- | --- | --- |
| `SubagentProjection.test.ts` (from `packages/provider-core/src/server/subagentProjection.ts`) | `src/subagent_projection.blood` | `subagent_result_turn_item_types`, `subagent_title_detail`, `subagent_thread_title`, `make_subagent_child_thread`, `make_subagent_conversation_artifacts`, `with_executed_model_note`, `run_signal_turn_item_id`, `subagent_stop_notice`, `monitor_update_run_ids`, `delegated_task_report_runs`, `subagent_result_for_run`, `subagent_holds_completion`, `delegated_task_progress`; `endOrphanedNativeSubagent`/`endRunlessRootTurns` deferred |
| `RuntimePolicy.ts` (pure decision surface) | `src/runtime_policy.blood` | `provider_runtime_mode`, `managed_runtime_mode`, `refuse_above_ceiling`, `is_runtime_policy_above_ceiling_error`, `runtime_policy_resolve_error`, `resolve_runtime_policy`, `apply_runtime_policy_override`, `runtime_policy_environment`; Effect layers/settings schema decoding deferred |
| `runOutput.ts` | `src/run_output.blood` | `is_provider_command`, `output_schema_problem`, `output_request_problem`, `was_cut_owing_output`, `output_instructions`, `rejection_text`, `splits_surrogate_pair`, `check_output` as a pure JSON Schema subset validator with unguarded `$ref` cycle rejection; Effect `Schema` compilation/decoding deferred |
| `RestartBackgroundNote.ts` | `src/restart_background_note.blood` | Cancelled/roster work helpers, restart/stopped-task/PR-watch notes, `previous_turn_interrupted_on_failure`, `is_restart_note_source`, `is_awaited_work`, `carries_awaited_work_of`, `other_lost_work_owners`, `restart_continued_run_ids`, `run_outcome`, `latest_started_run`, `never_started`, `cancelled_before_start`, `is_quiet_followup`, `parent_joined_followup`, `delegated_task_runs`/`awaits_work`/`result_run`, continuation failure/retry backoff and delegated delivery retry plans, `latest_restart_continuation`, `answering_restart_continuation`, block reason, continuation note/source checks, `restore_dropped_restart_notes`, `pending_restart_cancelled_background_work`, `merge_restart_cancelled_background_work` |
| `importedHistory.ts`, `ThreadImportService.ts` (pure planner) | `src/imported_history.blood`, `src/thread_import_service.blood` | SHA-256 (`sha256_hex`), `importable_context`, `imported_message_events`, `imported_thread_id`; `IMPORT_EVENT_PREFIX`, `MAX_KEPT_FAILURES`, error builders, `build_imported_thread`, `import_events`, `validate_import_retry`, `import_continuation_command`, `import_result`; Effect `ThreadImportService` write orchestration deferred |
| `ThreadManagementService.ts` (pure helpers) | `src/thread_management_service.blood` | `WAIT_RUN_WINDOW` (25), `AFTER_RUN_WAIT_MS` (24 h), `FORCE_STOP_REASON`, `FORCE_STOP_RELEASE_WAIT`, `with_creation_provenance`, `is_active_run`, `is_terminal_run_status`, `latest_active_run`, `latest_steerable_run`, `wait_window_decides`, `reports_background_work`, `with_own_lost_work`; Effect service dispatch/wait/transcript/worktree behavior deferred |
| `packages/contracts/src/threadTags.ts`, `Orchestrator.ts` `thread.tag.set` | `src/thread_tags.blood` | `MAX_THREAD_TAG_CHARS` (64), `SINGLE_LINE_ERROR`, `thread_tag_error`, `parse_thread_tag` (JS trim, non-empty, max 64 UTF-16 units, reject C0/C1 controls), lenient `decode_stored_thread_tags`, `toggle_thread_tag` (exact spelling/case) |
| `graphemes.ts` helper | `src/support.blood` (extended) | `grapheme_prefix` rewritten to pre-scan clusters with regional-indicator flag pairs, CRLF, ZWJ/emoji modifiers, and code-point fallback for an oversized first cluster |

### Deferred (not in slice 3)

- `WireProjection` (needs unported shared helpers: `orchestrationV2DedupedBodies`, `mcpApp`, `toolOutput`, `assistantCitations.splitsSurrogatePair`), `ThreadFind`/`ThreadSearch` (SQLite integration tests), `ThreadLaunchService` (git/worktree/project), `ThreadMessageIntake` (Orchestrator/ThreadManagement service), `NativeChildWorkQuery` (provider module loading).
- Persistence-backed modules: `SecretRequestRecord`, `RunCompletionReads`, `CommandReceiptStore` extensions, `TurnItemPositionStore`, `StepRetention`/`pruneSteps`, SQLite `ThreadFind`/`ThreadSearch` queries.
- Effect/provider orchestration: `SubagentProjection.endOrphanedNativeSubagent`/`endRunlessRootTurns`, `RuntimePolicy` layers/settings decoding, full Effect `Schema` compilation in `runOutput.checkOutput`, `ThreadImportService` write service, remaining Orchestrator/provider-session suites.
- Telemetry/analytics export paths are stripped per crew policy.

## P2P transport adapter (`packages/p2p`, Remote R1)

Additive adapter for t3code's remote/network layer on the pure pinned `anomalyco/blood-p2p`
packages (`p2p_core`, `p2p_stun`, `p2p_ice`, `p2p_relay`, `p2p_conn`, `p2p_pair` at
`86eaf73502f3d351ded9b5ffea060f25c247b1b5`). `p2p_endpoint` is intentionally not used (it does
not compile on the pinned toolchain). Telemetry/analytics is not ported: no event projection,
fleet sync, OTLP export, relay tracing, crash reporting, install-identity hashing, or
agent-feedback telemetry.

| Source | Symbols / behavior |
| --- | --- |
| `src/identity.blood` | 32-byte Ed25519 seed identity behind an `IdentitySecretStore` seam (`MemoryIdentityStore`, `FileIdentityStore`), `load_or_create`, peer hex parse/encode, random seed |
| `src/close.blood` | `p2p_conn.CloseReason` → `CloseInfo` mapping (repair class, retryable, identity-untrusted, label) |
| `src/session.blood` | Scoped session registry (`orchestration:read`, `orchestration:operate`, `access:write`), pairing scopes, stream auth envelope `T3StreamAuth` v1, per-peer revocation |
| `src/streams.blood` | Stream protocols `t3code/ws/1`, `t3code/http/1`, reserved `t3code/peer/1`, `t3code/guest/1`, `opencode-pair-token/1`; 60 KB chunk framing/reassembly, bounded outbound queue, accept config |
| `src/relay.blood` | Sans-I/O relay signaling core (challenge/auth, authed limits, offer/answer/ice_restart/candidate/reject, relay_data, relay_bp, pair_publish/lookup/found, keepalive ping, jittered backoff, relay failover/update) |
| `src/endpoint.blood` | Host endpoint runtime: UDP socket + STUN srflx, live `http.WsConn` relay transport, `P2pConn` table, `AcceptPool`/authorize admission, dial/accept, streams, pairing rendezvous, event queue |
| `src/pairing.blood` | `p2p_pair` 128-bit token pairing host/joiner state machines, token issue/claim/respond/accept, `PairStream` message framing |
| `src/bridge.blood` | Authenticated stream codec (auth as first stream message), typed text/binary/close frames, HTTP/1.1 over stream (`HttpStream`, request/response builders, frame splitter) |
| `src/supervisor.blood` | Client peer supervisor: connect/connected/path change/close/dial-failure transitions, backoff ladder, direct-upgrade state, relay failover, retry/stop |

The runnable interop peer moved to `packages/p2p-interop` (`blood run p2p_interop.peer.main`)
because a package consumed as a dependency cannot carry a `provide`-based `main`; `p2p` stays a
pure library.

### Tests and live relay

`blood test packages/p2p` runs 23 tests: 20 pure/in-memory tests (identity, close mapping,
session registry, stream auth, framing/reassembly, relay core against the in-memory `SigServer`,
pairing, bridge codec/HTTP, supervisor, relay-core pair rendezvous, in-memory relay-only and
direct-upgrade loopback paths, WS and HTTP stream bridges over a real p2p stream, pair-token
redemption over a p2p stream) and 3 live WebSocket relay tests. Live tests run only when
`/tmp/t3code-p2p-live-relay-url` contains a reachable relay URL (for example
`ws://127.0.0.1:28080/ws`); otherwise they return early. They exercise the real `p2p-relay`
binary: endpoint-to-endpoint stream transfer, raw WS client signaling relay, and endpoint dial
to a raw WS client.

Loopback throughput recorded on 0.0.30 (Mikasa, loopback, DTLS/SCTP inside):

| Path | Bytes | Time | Throughput |
| --- | --- | --- | --- |
| direct UDP upgrade | 262,144 | 12.2 ms | ~21.5 MB/s |
| in-memory relay-only | 64,000 | 7.7 ms | ~8.3 MB/s |
| live WS relay (`p2p-relay`) | 64,000 | 13.0 ms | ~4.9 MB/s |

### Interop and R1 scope

- `interop/ts_sdk_peer.ts` spawns the Blood endpoint peer (`blood run p2p_interop.peer.main` from
  `packages/p2p-interop`) and dials it with the pinned `@anomaly/p2p` Bun FFI SDK over the live
  relay (`t3code/ws/1`, stream `ping` → `pong`).
  Verified on 0.0.30 (`mode=relay reply=pong`). Upstream SDK suite: 42 pass / 4 skip / 1 fail
  (`test/sdk.test.ts:554`, a TS SDK close-reason reporting mismatch for malformed `authed`);
  see `interop/README.md`.
- R1 ships identity, relay signaling, `p2p_conn` transport, stream bridge, pairing to scoped
  sessions, and the client supervisor. Deferred to R2+: self-hosted relay deployment, cloud/tunnel
  replacement, peer/guest services, routes/identity UI integration, and TS server wiring.


## Self-hosted T3 Connect replacement (`packages/connect`, Remote R2 slices 1–2)

Additive replacement core for t3code's hosted T3 Connect control plane: a self-hosted `p2p-relay`
(pinned blood-p2p rev `86eaf73502f3d351ded9b5ffea060f25c247b1b5`) plus a durable SQL directory HTTP
service, host runtime, keys-only device authority, pairing protocol, scoped WS stream auth, and the
`t3 connect` / `t3 pair` / `t3 directory` CLI. Slice 2 adds the durable SQL directory store, shared
SQL auth state across CLI/client processes, direct-vs-relay upgrade probes + loopback numbers, a
pluggable host stream-handler seam with graceful shutdown/unlink cleanup, and relay/directory
deploy manifests + ops docs under `packages/connect/deploy/`. Cloudflare Worker, Clerk, T3 Chat
billing, Axiom telemetry and install identity are not ported — no telemetry is emitted.

| Source | Symbols / behavior |
| --- | --- |
| `src/config.blood` | `RelayConfig` from CLI flags / `T3_CONNECT_*` env (`from_env`, `from_env_lenient`), URL validation/normalization, endpoint config, `default_home_dir` |
| `src/state.blood` | JSON file persistence under `T3_CONNECT_HOME` (`identity.seed`, `authority.json`, `state.json`, `session.json`) used as the file backend / fallback when SQL is unavailable |
| `src/schema.blood` | Connect-owned SQLite schema migrations (`connect_schema_migrations`, `connect_environments`, `connect_kv`, `connect_revoked_peers`, `connect_session_tokens`, `connect_directory_stats`), schema version checks, kv and revoked-peer helpers |
| `src/store.blood` | Shared store layer: DB path resolution (`T3_CONNECT_DB`, `T3CODE_HOME`, default `~/.t3code/userdata/statev2.sqlite`, `--home` isolation), `T3_CONNECT_STORE=file|sql|auto`, `open_shared_db`/`open_memory_db`, CLI state/device-session kvs, and SQL-or-file authority operations (load/save, status, list, issue, approve, revoke, logout) |
| `src/auth_sql.blood` | Shared SQL authority over persistence auth stores + connect tables: load/sync authority, approve-by-code/link-id, identity status, session list, forget-all, `authenticate_stream` (token hash, revoked peers, expiry/inactivity, touch), touch session |
| `src/directory.blood` | In-memory directory service + HTTP client and shared router: `GET /health`, `POST /v1/environments/register`, `POST /v1/environments/heartbeat`, `POST /v1/environments/unlink`, `GET /v1/environments`, `GET /v1/environments/{id}`; TTL expiry, seq bump; `DirectoryExchange.Live` (memory) and `DirectoryExchange.Sql(db_path)` (durable, per-request connection) |
| `src/directory_sql.blood` | Durable SQLite directory store: register/heartbeat/unlink/list/lookup/lookup_by_peer/sweep_expired/count_online/prune_stale/stats and `serve_request` HTTP handler (sweeps expired rows on register/list/lookup; prunes expired links/sessions/token rows beyond retention) |
| `src/registry.blood` | Host registration state machine (`waiting_relay` → `registering` → `registered` → `outage` / `unlinking` → `unlinked`), heartbeat cadence, TTL expiry, backoff, register/heartbeat payloads (incl. local UDP endpoints), `HostStatus` snapshot |
| `src/devices.blood` | Keys-only `ConnectAuthority`: pairing links (one-time token, approval-aware connect credential, trusted-device link), claim/pending/approve-by-code, device trust, scoped sessions, stream authentication, revoke/revoke-other/logout, unlink semantics, outage renewal decision (23 h cap), verification codes, `session_valid_for_peer` |
| `src/pairing_protocol.blood` | `t3code://pair` QR payload encode/parse, pair claim/result framing, enrolled/pending/error results, verification code formatting |
| `src/client.blood` | Device-side `PairProbe` (`join_pair`) and `DeviceProbe` (WS stream auth + text roundtrip) over the pinned endpoint runtime; UDP direct-upgrade probes (`pair_probe_new_udp`, `device_probe_new_udp`, `JoinOptions.udp`/`stun_addr`) and path tracking (`path_mode`, `path_rtt_ms`, `path_changes`, `path_mode_label`, `*_is_direct`) |
| `src/host.blood` | `HostRuntime` reactor: relay auth → directory register/heartbeat, outage/reconnect, pair-link claim handling (single-use conn, aborted after result), stream open/auth/text/binary, device revoke closing active conns with `CloseReason.Revoked`, unlink cleanup, graceful `host_shutdown` (`CloseReason.Shutdown`), SQL auth branches + 250 ms `host_sql_sync` (external revokes close conns), `HostEvent.Connected/PathChanged/ExternalRevoke/Shutdown`, pluggable `HostStreamHandler` trait + `host_step_with` seam (default `EventStreamHandler` preserves `Stream*` events; custom handlers return `HostReply` text/binary/close) |
| `src/sql_auth.blood` | Persistence-backed auth wiring over `t3.server.persistence` (`AuthPairingLinks`, `AuthConnectDevices`, `AuthSessions`): approve-by-code/link-id, link/device/session sync, issue connect credential, credential claim into token-hash-bound sessions (`sql_claim_pairing_session`), revoke/revoke-others/logout with revoked-peer bookkeeping, credential verification |
| `src/cli.blood` | `connect.cli.main` / `run_cli`: `t3 connect status|serve|unlink|disconnect|logout`, `t3 pair create|list|status|approve|revoke|join|disconnect`, `t3 directory serve|prune|stats`, `--json`, `--version`, `--help`, flag/env resolution; shared-store state/auth; SIGTERM graceful shutdown on `connect serve`; UDP join by default with `--no-udp`/`--stun` |
| `src/loopback_tests.blood` | 5 real-relay loopback tests (see below) |
| `src/r2_tests.blood` | 2 SQL/CLI tests: durable SQL directory (direct store + HTTP restart + pruning) and cross-process shared SQL auth state + directory CLI stats/prune |
| `deploy/` | Relay/directory deploy manifests and ops guide: systemd units + env examples, prune timer, Dockerfiles + compose, TLS edge, health checks, backup/restore, restart/upgrade, troubleshooting |

### Relay and directory recipe

The directory is served either in-process by `connect.directory.DirectoryExchange.Live` (memory,
used by the loopback tests) or durably by `t3 directory serve --listen HOST:PORT --db PATH`
(`DirectoryExchange.Sql(db_path)`; see `packages/connect/deploy/README.md` for systemd/Docker/TLS
ops). The relay is the pinned `p2p-relay` binary from `anomalyco/blood-p2p` (build from the pinned
rev; the loopback tests look for `P2P_RELAY_BIN`, then `/tmp/t3code-p2p-relay-bin`, then
`$HOME/.capy/work/blood-p2p-study/blood-p2p/.build/p2p-relay`).

`p2p-relay` environment contract used by the loopback tests:

```sh
INFERNO_PUBLIC_IP=127.0.0.1 \
TURN_AUTH_SECRET=<64 hex> TURN_NONCE_SECRET=<64 hex> \
HTTP_LISTEN_ADDR=127.0.0.1:28080 \
TURN_BIND_IP=127.0.0.1 TURN_PORT=28081 TURN_PORT_MIN=28082 TURN_PORT_MAX=28089 \
MAX_CONNS=256 RELAY_MAX_DATA_TX_BYTES=1048576 \
RELAY_RATE_PER_SEC=100000 RELAY_RATE_BURST=100000 RELAY_STATS_INTERVAL_SECS=0 \
p2p-relay
```

`GET http://127.0.0.1:28080/health` returns `ok`; the relay WebSocket path is `/ws`
(`ws://127.0.0.1:28080/ws`).

Host/CLI configuration (CLI flags override env):

| Env / flag | Default | Meaning |
| --- | --- | --- |
| `T3_CONNECT_RELAY_URLS` / `T3_CONNECT_RELAY_URL` / `P2P_RELAY_URL` / `--relay` | none | Comma-separated relay WS URLs (wss/https in production; ws/http allowed for loopback) |
| `T3_CONNECT_DIRECTORY_URL` / `--directory` | `https://connect.t3code.dev` (normalized; loopback http allowed by tests) | Directory base URL |
| `T3_CONNECT_ENVIRONMENT_ID` / `--env-id` | derived from peer key (`env_<hash>`) | Environment registration id |
| `T3_CONNECT_LABEL` / `--label` | `t3code` | Environment label |
| `T3_CONNECT_HOME` / `--home` | `$HOME/.t3code/connect` | CLI state dir (`identity.seed`; SQL DB resolves to `~/.t3code/userdata/statev2.sqlite` for the default home, or `<home>/statev2.sqlite` for an explicit non-default home) |
| `T3_CONNECT_DB` / `--db` | resolved from home | Shared `statev2.sqlite` path (directory CLI `--db` overrides) |
| `T3_CONNECT_STORE` | `auto` | `auto` = SQL with file fallback, `sql` = require SQL (surface errors), `file` = JSON files |
| `T3_CONNECT_STUN_ADDR` / `--stun` | none | Optional STUN server for srflx candidates (UDP direct upgrade) |
| `T3_CONNECT_DIRECTORY_LISTEN` / `--listen` | `127.0.0.1:8787` | Directory HTTP bind address (`127.0.0.1` or `0.0.0.0`; `:0` picks an ephemeral port) |
| `T3_CONNECT_HEARTBEAT_MS` | 15000 | Heartbeat interval |
| `T3_CONNECT_REGISTRATION_TTL_MS` | 45000 | Directory registration TTL |
| `T3_CONNECT_RELAY_KEEPALIVE_MS` | 15000 | Relay keepalive |
| `T3_CONNECT_BACKOFF_MIN_MS` / `_MAX_MS` | 250 / 16000 | Relay reconnect backoff |
| `T3_CONNECT_PAIR_TTL_SECS` | 300 | Pairing link TTL |
| `T3_CONNECT_CONNECT_TTL_SECS` | 600 | Approval-aware connect credential TTL |
| `T3_CONNECT_REQUIRE_APPROVAL` | off | Default approval requirement |

### Tests and loopback measurements

`blood test packages/connect` runs 21 tests: 10 pure unit tests (`unit_tests.blood`), 4 SQL/CLI
tests (`sql_cli_tests.blood`), 2 SQL directory/cross-process tests (`r2_tests.blood`), and 5
real-relay loopback tests (`loopback_tests.blood`, skipped when no relay binary is available).
The suite covers:

1. registration, heartbeat refresh, relay outage → TTL expiry, relay restart → reconnect and
   re-registration, trusted device session surviving the outage;
2. two-peer pairing (QR payload roundtrip, claim → enrolled), WS stream auth and text roundtrip
   over the relay, 32 KiB text throughput both ways, approval flow (pending → approve by code →
   enroll), revoke while connected (peer sees `CloseReason.Revoked`, session rejected on re-dial),
   revoked pairing link rejection (`unavailable`), and unlink;
3. CLI end-to-end: `t3 pair create` → `t3 connect serve` registers with the directory →
   `t3 pair join` enrolls and saves the device session → `connect status` / `pair disconnect` →
   serve shutdown → `connect unlink` → `connect logout` clears devices;
4. durable SQL directory: direct store operations (seq bump, peer mismatch, heartbeat, expiry
   sweep, list/lookup, stats), pruning of expired links/sessions/token rows, and
   `DirectoryExchange.Sql` HTTP register/lookup/heartbeat/list/unlink across a server restart on
   the same `statev2.sqlite`;
5. shared SQL auth state across OS processes: `blood run connect.cli.main` processes create,
   list, approve, logout, and read each other's SQL rows (`pair create` → `pair list` →
   `pair approve` → device visible in another process → `connect logout` → empty), plus
   `t3 directory stats` / `t3 directory prune --retention 1s`;
6. direct-vs-relay upgrade with the real relay: relay-only probe stays `PathMode.Relay`, UDP
   probe upgrades to a direct mode after stream auth, 128 KiB text both directions on each path;
7. pluggable `HostStreamHandler` seam (custom echo handler replies with `HostReply.Text` and
   suppresses `StreamText` events), graceful `host_shutdown` closing the active connection with
   `CloseReason.Shutdown`, and `host_unlink` closing a fresh connection with
   `CloseReason.Revoked` (host SQL auth branches exercised through `host.db_path`).

Loopback measurements recorded on 0.0.30 (Mikasa, real `p2p-relay`, loopback):

| Flow | Bytes | Time | Throughput |
| --- | --- | --- | --- |
| register | 0 | 3.7 ms | — |
| heartbeat | 0 | 280 ms | — |
| outage detect | 0 | 5.7 ms | — |
| outage → directory TTL expiry | 0 | 1.50 s | — |
| outage → reconnect + re-register | 0 | 152 ms | — |
| pair claim (relay-only) | 0 | 41.9 ms | — |
| WS stream auth (relay-only) | 0 | 32.5 ms | — |
| WS text device → host (32 KiB, relay-only) | 32,768 | 10.5 ms | ~3.1 MB/s |
| WS text host → device (32 KiB, relay-only) | 32,768 | 10.6 ms | ~3.1 MB/s |
| approval pending / enroll | 0 | 41.7 / 41.6 ms | — |

Slice 2 direct-vs-relay loopback measurements (128 KiB WS text, real `p2p-relay`, 3 runs):

| Flow | Path | Bytes | Time | Throughput |
| --- | --- | --- | --- | --- |
| pair claim (relay-only probe) | Relay | 0 | 42–55 ms | — |
| pair claim (UDP probe) | Relay→Direct | 0 | 42–47 ms | — |
| WS stream auth (relay-only) | Relay | 0 | 32–39 ms | — |
| WS stream auth (UDP) | Direct | 0 | 34–37 ms | — |
| direct upgrade after auth | Relay→DirectLan | 0 | 44–50 ms | — |
| WS text device → host | Relay | 131,072 | 10–17 ms | ~7.4–12.6 MB/s |
| WS text device → host | DirectLan | 131,072 | 15–25 ms | ~5.2–8.7 MB/s |
| WS text host → device | Relay | 131,072 | 10–13 ms | ~9.7–13.0 MB/s |
| WS text host → device | DirectLan | 131,072 | 18–25 ms | ~5.2–7.1 MB/s |

The UDP probe upgrades to `DirectLan` on loopback after ~45 ms; on this single-host loopback
setup the relay hop is local so 128 KiB single-stream text throughput is comparable/slightly
faster over the relay (bursty UDP retransmits), while the direct path removes the relay from the
data path for real networks. Measurements are appended to `/tmp/t3code-connect-bench.txt` on each
run (`relay-*`, `direct-*`, `direct-upgrade` labels).

### R2 slice 2 decisions and gaps

- Keys-only identity: the p2p Ed25519 peer key (64 hex) is the proof key; there is no account,
  billing, or hosted control plane. Relay and directory are self-hosted.
- Directory is durable SQLite (`connect_environments` + stats) served by `DirectoryExchange.Sql`
  / `t3 directory serve`; `DirectoryExchange.Live` remains the in-memory test layer. Registrations
  survive restarts; expired rows sweep on register/heartbeat/list/lookup, and
  `t3 directory prune --retention 7d` removes expired links/sessions/token rows.
- CLI, host runtime, directory, and server/desktop auth share one `statev2.sqlite` via
  `connect.store` / `connect.auth_sql` / `connect.sql_auth`. The default connect home maps to
  `~/.t3code/userdata/statev2.sqlite`; explicit `--home` maps to `<home>/statev2.sqlite`;
  `T3_CONNECT_STORE=file` forces the JSON file backend. Session tokens are stored only as SHA-256
  hashes in `connect_session_tokens`; raw tokens are returned once to the device.
- The host runtime keeps an in-memory authority mirror plus `db_path`: auth operations run against
  SQL per call and a 250 ms sync reloads the authority, closing connections whose session/peer was
  revoked externally (`HostEvent.ExternalRevoke`).
- Direct-vs-relay: host registers its local UDP candidate endpoints (`ip:port`, plus srflx when
  configured); `pair join`/probes enable UDP by default (`--no-udp` opts out); probes expose
  `path_mode`/`path_rtt_ms`/`path_changes` and `HostEvent.Connected`/`PathChanged` report the
  host-side path. No `p2p_conn` changes were needed for direct upgrade.
- Pluggable host seam: `HostStreamHandler` (`on_authed`/`on_text`/`on_binary`/`on_close`) returns
  `HostReply` text/binary/close frames; `host_step_with` dispatches to it and `host_step` uses the
  default `EventStreamHandler` (unchanged `Stream*` events). Handler methods are pure because
  Blood trait impls cannot declare `needs`.
- Graceful shutdown/unlink: `host_shutdown` aborts active connections with `CloseReason.Shutdown`,
  clears streams, emits `Shutdown`, and leaves directory unlink to the caller; `host_unlink`
  closes active connections with `CloseReason.Revoked`; `connect serve` handles SIGTERM and
  `directory serve` exits cleanly on SIGTERM.
- `pair create` defaults to a single-use token with no approval; `--require-approval` / `--for HEX`
  issues an approval-aware 10-minute pending connect credential that is reused on retry; trusted
  devices get a 2-minute non-approval link; approved pending links cannot be revoked singly
  (matches t3code parity) — revoke the device or `logout`/`pair revoke --all` revokes all unspent
  links including approved pending ones.
- The host closes the pair-link connection right after sending the claim result; stale peer
  connections left open by a vanished client are cleared by the pinned endpoint's idle timeout
  (or by revoke/unlink/shutdown), so a reconnecting peer with a different protocol should retry
  `busy` closes with backoff.
- Outage renewal (known trusted device during relay loss / TTL expiry) is allowed up to 23 hours
  (`OUTAGE_RENEWAL_CAP_MS = 82_800_000`).
- Deploy manifests and ops guide live in `packages/connect/deploy/` (systemd, Docker, TLS edge,
  health checks, backup/restore, restart/upgrade, troubleshooting). The directory endpoints are
  unauthenticated JSON over HTTP (peer keys asserted in payload, not signed); terminate TLS at the
  edge and rate-limit at the proxy. The directory HTTP server binds loopback by default; binding
  `0.0.0.0` is explicit via `--listen`.

## Orchestration-v2 persistence integration slice 1 (`apps/server/orchestration-v2`, `t3.server.orchestration-v2`)

Additive persistence integration of the orchestration-v2 stores over the existing
`t3.server.persistence` SQLite layer (`bsqlite`; verified on Blood 0.0.28 and 0.0.30). The new modules keep the pure traits and
in-memory mirrors from slices 1–3 and add SQL-backed plain functions over `mut db: bsqlite.Database`
plus `service`/`layer` pairs (`...Memory` / `...Live(path)`) mirroring the TS Effect Service+Layer
shape. **27 new tests** (7 new test files, 34 test files in the package, **185 tests total** in
`apps/server/orchestration-v2`). Telemetry is stripped: `RunMetrics` SQL prepare/record returns the
outcomes that would have been exported instead of emitting OTLP metrics.

### Source map

| TS source | Blood source | Ported symbols / behavior |
| --- | --- | --- |
| `EventStore.ts`, `persistence/OrchestrationEventStore.ts` | `src/sql_event_store.blood`, `src/sql_support.blood` | `open_state`, `append_events` (BEGIN IMMEDIATE, rollback on failure), `append_project_event`, `read` (after/through/thread/event_type/limit), `read_by_command_id`, `latest_sequence`, `latest_application_sequence`, `publish_committed`; `SqlEventStoreV2` service + Memory/Live(path) layers; error messages matching TS |
| `CommandReceiptStore.ts`, `persistence/OrchestrationCommandReceipts.ts` | `src/sql_command_receipt_store.blood`, `src/command_receipt_store.blood` (extended) | `insert_if_absent_thread`/`_project`, `upsert_thread`/`_project`, `get_by_command_id`/`get_project_by_command_id` (cross-kind reads are None), `reserve_thread`/`reserve_project`, `settle` (`result_sequence` = MAX `orchestration_events.sequence`); `SqlCommandReceiptStoreV2` service + Memory/Live layers; pure trait + `MemoryCommandReceiptStore` gained reserve/settle |
| `ProjectStore.ts` | `src/project_store.blood` | `projection_projects` row JSON shape, `upsert_row` (CASE + MAX custom-title preservation), `get`, `list` (`json_each` filters, limit/offset), `find_active_by_workspace_root` (exact then Windows case-insensitive via shared path helpers), `apply` (`project.created`/`deleted`/`meta-updated`), `get_shell`/`list_shells`; `ProjectStoreV2` service + Memory/Live layers |
| `PendingSettleScripts.ts` | `src/sql_pending_settle_scripts.blood` | `open` (rows → pure mirror), `persist_settlement`, `remove_settlement`, `enqueue` (only when the settlement row is still persisted), `settle` (3 DELETE attempts; keeps protecting on failure), `is_persisted`; `SqlPendingSettleScripts` service + Memory/Live layers |
| `TurnItemPositionStore.ts` | `src/turn_item_position_store.blood` | `AllocateInput`, `allocate_input`, `position_input` (`keepExisting`, `newest_run`, run ranges), `allocate` (BEGIN IMMEDIATE; `run_start` slot, out-of-range/move UPDATE, WHERE NOT EXISTS INSERT, SELECT), `normalize`; `TurnItemPositionStoreV2` service + Memory/Live layers |
| `RunMetrics.ts` | `src/run_metrics_sql.blood`, `src/run_metrics.blood` (fixed) | `is_subagent_thread` (`orchestration_v2_projection_threads.payload_json` lineage), `prepare_run_outcomes_sql`, `record_committed_outcomes` (lineage read inside BEGIN IMMEDIATE, record after commit); `delegatedTaskId` now requires a non-null string like TS `!== undefined` |
| `CommandOutputHub.ts`, `packages/shared/src/commandOutput.ts` | `src/command_output_hub.blood` | `PersistedCommandOutput`, `persisted_command_output` (4x tail source window, newline cut when remainder ≥ 64K tail, JS UTF-16 slicing, SGR normalize, truncation), `command_item_output` (early Claude raw Bash envelope unwrap before the 2026-10-08 cutoff), `read_persisted_command_output`; live hub constants |

### Wired vs remaining

Wired (SQL-backed + tests): event store (append/atomic rollback/read filters/sequences/project
events/service/live restart, L1 canonical `DomainEventJson` fixture roundtrip), command receipts
(idempotency, cross-kind reads, reserve conflict/receipt race, settle = MAX sequence), project store
(pin/archive/tracked folders, Windows root case-insensitive match, list/shell/soft delete, custom
title preservation, live restart), pending settle scripts (dequeue-failure protection via BEFORE
DELETE trigger, restart/enqueue/settle/newer settlement, live restart), turn item positions (reuse
without redundant insert via trigger, run ranges/`run_start`/`newest_run`/`move_to_end`, service,
live restart), run metrics (clock skew, dedup, lineage from projection row, `delegatedTaskId`,
prepare vs record), command output (bounded tail, Claude envelope, persisted read).

Remaining (not in this slice): `ProjectionStore.ts` SQL persistence/maintenance (~15.7k LOC TS):
`apply` across projection tables, control reads, projection recovery/settlement,
`ProjectionMaintenance` prune/rebuild (uses `WITH RECURSIVE`, unsupported in bsqlite 0.0.28 — needs
iterative queries); `EffectOutbox` SQL; `CommandOutputHub` live tail ring/subscribers/frame
throttling (Effect streams); EventSink/Orchestrator wiring over these stores. The pure traits
(`EventStore`, `CommandReceiptStore`, `ProjectionStore`) remain pure/in-memory; SQL-backed stores
expose services + layers instead because Blood trait `impl` ops cannot declare `needs` and
`bsqlite` needs `std.sys.Fs`.

### bsqlite / Blood notes

- Blood trait `impl` ops are pure (no `needs`), so SQL stores cannot implement the pure traits;
  they use plain `needs { std.sys.Fs }` functions over `mut db: bsqlite.Database` plus
  `service`/`layer` pairs owning `std.sync.Mutex<Handle>`.
- `bsqlite.Database` is a `linear struct`: structs holding it are closed via
  `defer close_handle(move store)` and error paths consume the db.
- `WITH RECURSIVE` fails in bsqlite 0.0.28 (`Error.Unsupported`); `ProjectionMaintenance` must be
  rewritten iteratively when ported.
- `CREATE TEMP TRIGGER` fails via `exec`; non-TEMP `CREATE TRIGGER ... BEFORE DELETE/INSERT ...
  RAISE(ABORT, ...)` works in-memory (used by tests).
- JS `undefined` vs `null` matters for JSON: `delegatedTaskId` counts as delegated only when
  present as a non-null string.
- L2 replay goldens in this fork are provider-replay fingerprints (`L2-fixtures`), not persisted
  event sequences, so the golden cross-check is L1 canonical `DomainEventJson` roundtrip through
  the SQL store plus the L5 migration-head schema used by every SQL test.

## Orchestration-v2 persistence integration slice 2 (`apps/server/orchestration-v2`, `t3.server.orchestration-v2`)

Additive persistence integration of the remaining orchestration-v2 persistence surfaces over
`t3.server.persistence` SQLite (`bsqlite`; verified on Blood 0.0.30): the SQL-backed
`ProjectionStore` apply/reads/recovery/settlement, `EffectOutbox`, `ProjectionMaintenance`
prune/rebuild/verify, the `CommandOutputHub` live tail/subscribers/frame throttling, and
`EventSink` commit/replay/stream wiring. **33 new tests** (4 new test files plus the extended
`command_output_hub_tests.blood`; 38 test files in the package, **218 tests total** in
`apps/server/orchestration-v2`). Telemetry remains stripped.

### Source map

| TS source | Blood source | Ported symbols / behavior |
| --- | --- | --- |
| `EffectOutbox.ts` | `src/sql_effect_outbox.blood` | SQL effect rows + `enqueue`, `get`, `list_by_command_id`, `cancel_unsettled`, `succeed`, `retry`, `fail`, `prune_settled`, `next_claimable_at`, `set_resend_waiting`, `claim_next` (lane serialization, housekeeping/unknown-effect failure, deleted-cleanup priority), `reschedule_after_clock_set_back`, `reconcile_after_process_loss`, steer/checkpoint/restart read helpers; `SqlEffectOutboxV2` service + Memory/Live(path) layers |
| `ProjectionStore.ts` | `src/sql_projection_store.blood` | `apply_event` across projection tables (threads, runs, attempts, nodes, subagents, provider sessions/bindings/threads/turns/runtime requests, messages, plans, turn items, checkpoint scopes/checkpoints, context handoffs/transfers), `thread_touch`, `finish_progress`, `apply_stored_events`, `load_projection`, `get_thread`/`find_thread`/`get_thread_projection`/`get_thread_snapshot`/`get_run`/`get_turn_item`/`get_runtime_request`/`get_messages_by_id`/`get_next_turn_item_ordinal`/`get_thread_records`, `get_held_queued_runs`, `get_inherited_background_turn_items`, `get_running_turn_context`, `get_provider_control_context`/`get_thread_provider_context`/`get_runtime_response_context`, `get_thread_shell`/`get_shell_snapshot`, `count_threads`/`list_thread_ids`, `is_node_stored`, live-fork helpers, `get_settlement_candidates`, `get_recovery_thread_ids` (6 kinds), `end_deleted_thread_provider_work`, `get_unreadable_thread_ids`, `cjk_search_pairs`, `is_inline_work_output`; `SqlProjectionStoreV2` service + Memory/Live(path) layers |
| `CommandOutputHub.ts` | `src/command_output_hub.blood` (extended) | Live hub state: bounded tails (64 live / 16 finished), subscribers, `hub_append`, `hub_finish`, `hub_with_live_output`, `hub_subscribe`, `hub_next_frame` (replace/append/pending/ended frames), 100 ms frame / 500 ms replace throttling, event polling through `sql_event_store.read`, initial-item validation (`No such command.`), snapshot-only streams, finished-tail fallback and eviction recovery; `CommandOutputHubV2` service + Memory/Live(path) layers |
| `EventSink.ts` | `src/sql_event_sink.blood`, `src/event_sink.blood` (helpers exposed `pub`) | `write`/`write_with_effects`, `commit_command` (idempotent receipt replay, project command conflict, fork/merge-back source deleted/missing rejection, background-work settle `keep_stored_goal`, delegated completion update, normalized events, one `BEGIN IMMEDIATE` transaction across event log + outbox + receipts + projection apply + `turn_item_positions`, rollback restores the `EventLogState` snapshot), `commit_rejected_command`, `commit_project_command`, `commit_rejected_project_command`, `stream` (reactor/lifecycle filters), `latest_sequence`, `read_by_command_id`; `SqlEventSinkV2` service + Memory/Live(path) layers |
| `ProjectionMaintenance.ts`, `StepRetention.ts`, `ProjectionReplay.ts` | `src/sql_projection_maintenance.blood` | `purge_deleted_thread` (tombstone payload/lifecycle/head, content-table deletes, stream/outbox/legacy cleanup, fork-source cascade), `prune_event_store` (metadata marks, 1-day retained history, prompt-sequence anchors, stream heads, running `run.updated`, legacy v1 events/receipts, reclaimable bytes), `rebuild_projections` (17 tables + positions, 500-event pages), `verify_projections` (expected/actual thread ids, unreadable threads, schema/sequence vs `latest_sequence`); `SqlProjectionMaintenanceV2` service + Memory/Live(path) layers |

### Wired vs remaining

Wired (SQL-backed + tests): effect outbox enqueue/idempotency, claim serialization/lanes and
housekeeping unknown-effect failure, deleted cleanup priority, retries, clock set back,
process-loss reconciliation, pruning and steer/checkpoint/restart helpers; projection apply of
all domain event types with FTS trigger fallback, CJK bigrams, control reads, reconstruction,
shell/snapshot, record filters, held queued runs, inherited background items, settlement
candidates, live-fork handling, six recovery kinds, deleted-thread provider cleanup and
unreadable threads; command output hub live append/finish/subscribe/frames, throttling,
snapshot-only/ended/evicted fallbacks and restart persistence; event sink atomic command commit,
idempotent replay, rollback on failing effect, planned fork rejection, project/rejected command
receipts, stream filters and live restart visibility; projection maintenance purge tombstone and
content cleanup, fork retention/cascade, covered-history pruning with marks/anchors/heads/legacy
cleanup, rebuild/verify parity and corruption repair.

Remaining (not in this slice): the remaining `ProjectionStore.ts` reads outside the surface
above; EventSink guarded conditional writes (`write_if_run_current`,
`write_if_provider_thread_owner`, unchanged-row guards) and provider batching/live pubsub stay on
the in-memory sink; FTS virtual tables cannot be queried through bsqlite, so tests assert
projection rows and the CJK bigram column instead of `MATCH` queries.

### bsqlite / Blood notes

- bsqlite 0.0.30 lacks `WITH RECURSIVE` and correlated subqueries, so the outbox claim/prune
  decisions, maintenance shown-thread closure, fork-source cascade, prune scans and rebuild
  pages are evaluated iteratively in Blood over simple indexed queries and written back by key.
- `CommandOutputHub` live streams are modelled with explicit subscription handles and
  `hub_next_frame(sub_id, now_ms)` polling the SQL event log; the caller supplies the clock for
  the 100 ms/500 ms throttle instead of Effect streams/queues.
- `SqlEventSinkV2` runs normalization/guards against a `MemoryProjectionStore` loaded from the
  projection tables, then projects and writes events/outbox/receipts inside one transaction.
- FTS virtual-table queries are unsupported via bsqlite; `search_text` is stored `NULL` so the
  schema triggers fall back to the payload text, and CJK bigrams are computed in Blood.
- `cjk_search_pairs` matches the TS `cjkSearchPairs` implementation; the
  `orchestration_v2_cjk_search` agnogad parity unit passes its gate (40/40 replay, 16/16
  held-out differential, 30/30 fuzz), including JS `String()` coercion for non-string protocol
  arguments.

## Orchestration-v2 command dispatch slice 1 (`apps/server/orchestration-v2`, `t3.server.orchestration-v2`)

Additive port of the Orchestrator command-dispatch slice of
`apps/server/src/orchestration-v2/Orchestrator.ts` over the SQL-backed stores (verified on Blood
0.0.30): one `OrchestratorHandle` (SQL event sink handle + command-output hub state + shell
change log) behind a `std.sync.Mutex`, planning each command against the SQL projection,
committing events/effects/receipts atomically through the SQL event sink and recording shell
changes for the read side. **19 new tests** in `src/orchestrator_dispatch_tests.blood` (39 test
files in the package, **237 tests total** in `apps/server/orchestration-v2`). Telemetry remains
stripped; see `apps/server/orchestration-v2/README.md` for the source map and the full gap list.

### Source map

| TS source | Blood source | Ported symbols / behavior |
| --- | --- | --- |
| `Orchestrator.ts` dispatch switch, `dispatchCommandWithReceipt`, `commandThreadId` | `src/orchestrator_dispatch.blood` | `OrchestratorV2` service (`dispatch`, `dispatch_with_limit`, `dispatch_project` + read side + command-output hub) with `OrchestratorConfig { providers, dispatch_limit, runtime_mode_ceiling }` and Memory/MemoryWith/Live/LiveWith layers; receipt replay/rejection/conflict, cross-thread and project/thread command-id conflicts, no-event commands (`thread.visit`, `thread.stop`, `queued-run.reorder`, `thread.guest-share.close`, settled `run.interrupt`, unused `thread.delete`), unsupported-command errors |
| `Orchestrator.ts` `dispatchThreadCreate` / `dispatchThreadMutation` | `src/orchestrator_dispatch.blood` | `thread.create` (optional `initialMessage`, workspace strategy, provider/model validation), `thread.metadata.update` (title, expected-state guards, title effects), `thread.runtime-mode.set` / `thread.interaction-mode.set`, `thread.model-selection.set` / `provider.switch`, `thread.archive` (queue cancel, active interrupt, session detach, cleanup effects), `thread.unarchive`, `thread.delete` (`onlyIfUnused`, run cancellation), dispatch-mode limit and managed runtime-mode ceiling rechecks |
| `Orchestrator.ts` `dispatchThreadFork`, `ThreadForkService.ts` | `src/orchestrator_dispatch.blood` | `thread.fork` over `run` / `latest_stable` source points and side chats: target thread + lineage, pending `context-transfer.created`, forkable-status and missing-source refusals, replay and duplicate-target refusal |
| `Orchestrator.ts` `dispatchMessage`, `dispatchQueuedRun*`, `startNextQueuedRun` | `src/orchestrator_dispatch.blood` | `message.dispatch` (`start_immediately`, `queue_after_active`, `defer_start` with workspace preparation item, active steering resolution), user turn items with ordinals, queued runs with positions/held flags/steer-when-ready, `queued-run.start` / `queue.resume` starting the next queued run through guarded `EventSink.write` with a `provider-turn.start` effect, `queued-run.reorder`, `queued-run.cancel` |
| `Orchestrator.ts` `dispatchSteerIntoRun`, `dispatchRunInterrupt`, `dispatchThreadStop` | `src/orchestrator_dispatch.blood` | active steering message + user turn item (`inputIntent: "steer"`) with `provider-turn.steer` effect; slash/maintenance commands queue instead of steering; `run.interrupt` request/result turn items, settlement before provider start and `allowAlreadySettled`; `thread.stop` interrupts active runs and holds the queue |
| `Orchestrator.ts` guest-share commands, `GuestShareDecider.ts` | `src/orchestrator_dispatch.blood` | `thread.guest-share.open` / `redeem` / `close`, `thread.guest-message.submit` / `dismiss`, released guest attachments queued as `guest-attachment.cleanup` effects |
| `Orchestrator.ts` project dispatch, `ProjectCommands.ts`, `ProjectStore.ts` | `src/orchestrator_dispatch.blood`, `src/project_store.blood` (`apply`) | `project.create` / `project.meta.update` / `project.delete` committed atomically (event log + project row apply + receipt), active workspace-root conflicts, idempotent replay, remembered rejected receipts, project/thread command-id collisions |
| `Orchestrator.ts` shell/read side, `ShellChangeLog.ts` | `src/orchestrator_dispatch.blood` | `get_thread_shell`, `get_shell_snapshot`, `get_thread_snapshot`, `get_thread_projection`, `get_thread_records(threadId, fields, RecordFilter)`, `get_thread`, `find_thread`, `get_thread_event_sequence`, `latest_sequence`, `list_thread_ids`, `count_threads`, `stream_events(after, through, threadId, eventType)`, `shell_changes_after(cursor)`, `apply_projection_event` |
| `CommandOutputHub.ts` | `src/orchestrator_dispatch.blood` | `append_command_output`, `finish_command_output`, `subscribe_command_output`, `next_command_output_frame(subscription, nowMs)`, `with_live_command_output`; defer-start preparation items stream through the SQL-backed hub |

### Wired vs remaining

Wired (SQL-backed + tests): thread lifecycle create/rename/modes/model selection/archive/
unarchive/delete/fork; message dispatch immediate/queue/defer-start/steer; run interrupt and
thread stop with queue hold/resume; queued-run start/reorder/cancel; guest share; project
commands with conflicts and replay; read side shell/snapshot/records/sequences/stream/shell
deltas; command-output hub integration; receipt replay/rejection/conflict; dispatch-mode limits
and managed runtime-mode ceiling; persistence across database reopen.

Remaining (not in this slice): live provider runtimes (`ProviderSessionManager`,
`ProviderTurnManager`, `ProviderAdapterRegistry` processes) and provider event ingestion; effect
worker execution (effects stay queued in the SQL outbox); restart steering and provider-side
interrupt acknowledgement/unresponsive escalation; usage-limit continuations, delegated
completion updates/cohort settlement, snooze/settle/pin/reorder/visit/unread/active-reorder/tag/
tool-override commands, pull-request/issue sync, thread handoff/move-back, workspace moves,
thread groups, checkpoint scope creation events, citation expansion for input limits, live-fork
attachment retention and side-chat archive/delete cascades.

## Running checks

```sh
export PATH="$HOME/.blood/toolchains/v0.0.30:$PATH"
cd blood
blood check
blood test
```

`blood test` runs **977** tests across the workspace (35 in `packages/contracts`, 19 in
`packages/ws`, 12 in `packages/shared`, 94 in `packages/client-runtime`, 23 in `packages/p2p`, 17 in `packages/connect`, 8 in `packages/i18n`,
5 in `packages/ui-kit`, 3 in `packages/web-host`, 31 in `apps/web/ui`, 3 in
`apps/web/ui` live stream-item reducer tests (`t3web.live_tests`), 10 in `apps/web/ui` composer
store tests (`t3web.composer_tests`), 16 in `apps/web/server` (mock backend), 5 in
`apps/web/client` (Wire codecs), 75 in `apps/server/persistence`, 237 in
`apps/server/orchestration-v2`, 190 in `packages/provider-core`, 26 in
`packages/provider-testing`, 25 in `packages/effect-acp`, 121 in `packages/provider-acp`, and 22
in `packages/provider-acp-registry`). The
contracts suite covers base schema vectors, branded IDs, typed branded ID structs, ForwardCompatible codecs, canonical JSON/digest
vectors, JS number formatting, id table encode/decode/roundtrip, id table invalid vectors, method
table parity (both tables, including the telemetry strip list), shell wire policy parity, shell
wire encode/decode/roundtrip vectors, schema-runtime shell-wire decode/encode, schema vectors
decode/encode/roundtrip and invalid rejection, parity catalog/canonical/invalid/function
cross-checks, orchestration-v2 catalog/descriptor/JSON-schema parity, schema-runtime record
id-table fixtures, RPC definitions/golden parity and RPC vectors (653 valid / 666 invalid across
641 roots), and pure-function/constants tests for auth, providerInstance, providerRuntime, usage,
environment, keybindings, providerPolicy, managedPolicy, settings, clientRpcPermissions,
orchestrationV2, and the slice-6 pure functions/constants (41 modules, 987 vectors, 168
constants). The `packages/shared` suite adds 12 fixture-driven tests asserting all **5,580**
TS-generated cases (path 894, string 822, array/struct 32, schemaJson 45, feature flags 37,
semver 1,094, helpers 256, git 700, terminal output 642, markdown/HTML 1,058). The `packages/ws`
suite adds 11 pure sans-I/O tests and 8 live loopback tests (see the WebSocket section below). The persistence suite (75 tests) covers manifest/L5 parity,
fresh head schema parity, V1 schema dumps at 52/54, preview history reconciliation,
check/upgrade/rollback/read-only behavior, seeded migrations 026/044/046 and 85/102/161 count
backfill plus anchor and CJK search trigger maintenance, the desktop-launch fixture
reconstruction at 69 plus upgrade to 192, the event store and command receipts, auth sessions,
pairing links and connect devices, provider session runtime, issue-tracker/PR stores, SQLite
open/upgrade/ownership/future-schema paths, V1→V2 initialization and preview upgrade integration,
errors/correlation, offline maintenance and storage pacing/fallback.

The orchestration-v2 suite (237 tests: 48 from slice 1 + 73 from slice 2 + 37 from slice 3 + 27 from persistence integration slice 1 + 33 from persistence integration slice 2 + 19 from command dispatch slice 1)
covers the effect outbox/worker, event sink/receipts, projection store/settlement, maintenance
pruning, startup recovery, queued-run ordering, dispatch-mode limits, command policy, project
commands, guest-share decisions, thread fork/deletion planning, shell change logs/stream
filters, notification mailbox prompts, live-stream budget sizing, live-event coalescing,
pending settle scripts, run outcome accounting, subagent projection, runtime-policy decisions,
run-output schema/command helpers, restart background notes, imported-history/thread-import
planning, thread-management run/provenance helpers, thread tags, and the persistence-backed event
store, command receipts, project store, pending settle scripts, turn item positions, run metrics
lineage, persisted command output, SQL projection store apply/reads/recovery, SQL effect outbox,
command output hub live tail/frames, SQL event sink commit/replay/stream, projection
maintenance purge/prune/rebuild/verify, and the SQL-backed Orchestrator command dispatch core
(thread lifecycle, message/queued-run dispatch, run interrupt/stop, guest share, project
commands, read side, shell change deltas and command-output hub integration).

## Shared package (`packages/shared`, Phase 1 shared slice 1)

`blood/packages/shared` ports the pure, host-independent subset of `@t3tools/shared` selected for
shared slice 1: path/string helpers, git env/branch helpers, terminal-output state, schema/JSON
helpers, feature flags, semver, CLI-arg/pin-order/diff-cut helpers, and the pure markdown/HTML
helpers. Package manifest: `name: "shared"`, `caps: []`, `test_caps: [.Fs]`, deps `contracts`
(local), `md`, `html`, `regex` (Blood 0.0.30 official packages).

### Shared source map

| Blood source | TS source | Ported symbols / fixture coverage |
| --- | --- | --- |
| `src/text.blood`, `src/path.blood`, `src/path_nfkd_data.blood` | `path.ts` + `String.ts` trim/UTF-16 primitives | JS `trim`/`trimStart`/`trimEnd` whitespace set, UTF-16 helpers (`utf16_len`, byte/unit index helpers, `js_slice_utf16`), scalar helpers, `js_lowercase` (U+0130 and final sigma), NFD/NFC, NFKD-strip-marks table (Hangul algorithmic), `js_encode_uri_component`/`js_decode_uri_component`, `js_number_text_from_f64`, and all 25 `path.ts` fixture functions: 894 `path.json` cases |
| `src/string.blood` | `String.ts` | `truncate`, `sliceCodeUnits`, `trimToCodeUnits`, `trimCutPrefix`, `normalizeThreadSearchQuery`, `graphemeCutIndex` (via `std.text` grapheme clusters); 822 `string.json` cases |
| `src/array.blood`, `src/struct.blood` | `Array.ts`, `Struct.ts` | `copySortedNumbers`, `copySortedNumbersDefault`, `copySortedStrings`, `deepMerge`; 32 `array_struct.json` cases |
| `src/schema_json.blood` | `schemaJson.ts` | JSONC comment/trailing-comma stripping, `decodeLenient`, `extractJsonObject`, pretty encoder; 45 `schema_json.json` cases |
| `src/feature_flags.blood` | `FeatureFlags.ts` | `resolve` token parsing (case-sensitive tokens, invalid values fall back, empty client id → `None`); 37 `feature_flags.json` cases |
| `src/semver.blood` | `semver.ts` | `parseSemver`, `compareSemverVersions`, `satisfiesSemverRange`; 1,094 `semver.json` cases |
| `src/cli_args.blood`, `src/helpers.blood` | `cliArgs.ts`, `formatBytes.ts`, `pinOrderKey.ts`, `diffCutLines.ts`, `scriptNumber.ts` | `tokenizeCliArgs`, `parseCliArgs`, `formatBytes`, pin-order key generation/ordering, cut-line notes, `scriptNumber`; 256 `helpers.json` cases |
| `src/git.blood` | `git.ts` | 25 pure git helpers: branch-name sanitizers/formatters, temporary worktree branch flattening/detection, ref-name sanitizing, remote URL parsing/normalization/canonicalization (SCP/SSH/URL forms), bare-config/origin URL parsing, ref-search and shadowing, remote-branch dedupe, git-status merge and stream-event application; 700 `git.json` cases |
| `src/terminal_output.blood` | `terminalOutput.ts` | Full terminal output state machine: SGR pen parsing/application, control-string replacement, cursor-move detection, line redraw folding, tail truncation (UTF-16 units), style restoration, incremental append/normalize, plain text, span styling/palettes, `TerminalOutputBuffer`; 642 `terminal_output.json` cases |
| `src/markdown_frontmatter.blood`, `src/markdown_task_edits.blood`, `src/markdown_alerts.blood`, `src/markdown_ranges.blood` | `markdownFrontmatter.ts`, `markdownTaskEdits.ts`, `markdownGithubAlerts.ts`, `markdownRanges.ts` | frontmatter masking, task-marker offset/checkbox edits, GitHub alert marker regex sources + `githubAlertMarkerWrittenAt`, `AscendingRangeLookup`; 124 cases |
| `src/markdown_stream_blocks.blood` | `markdownStreamBlocks.ts` | `githubHeadingSlug`, `splitMarkdownBlocks`, `splitMarkdownStreamBlocks` (hand-ported block scanner: fences, lists, quotes, setext/ATX headings, code spans, HTML/anchor scoping, duplicate heading slugs, raw HTML id detection); 213 cases |
| `src/markdown_links.blood`, `src/markdown_prose_links.blood`, `src/file_links.blood` | `markdownLinks.ts`, `fileLinks.ts` | link destination normalization, search/hash split, host-path/image-size keys, image source classification, `viewedImageMarkdownSource`, `isRelativeFilePath`, `isWindowsDrivePathHref`, inline-code file links/candidates, table delimiter detection, script punctuation, `parseFileUrlHref`, `splitFilePathPosition`, `formatFilePathPosition`, `joinPath`, prose bare-path matching (`absoluteFilePathMatches`, `mayHaveProseFilePath`); 622 cases |
| `src/markdown_hast.blood`, `src/markdown_data.blood`, `src/html_render.blood` | `markdownHast.ts`, `htmlRender.ts` | `chatMarkdownImageSource`, embedded chat sanitize schema JSON, html render reference read/equality/height clamping/frame/fit/file-name helpers and embedded constants; 99 cases |
| `src/markdown_regex_data.blood` | `markdownLinks.ts` regex sources | Inline-code file-link patterns, bare absolute/drive path patterns, relative file path/name and dotfile/spaced-path patterns, copied verbatim for Blood's PCRE engine (final JS `$` rewritten to `\z`) |
| `src/test_support.blood` | — | fixture loading, JSON argument extraction, `check_cases` with exact case-count assertions using `contracts.schema_runtime.same_json_value` |

Total: **10 fixtures / 5,580 cases** across 12 `*_tests.blood` test files in
`packages/shared`, all passing. `src/markdown_data.blood` and `src/markdown_regex_data.blood`
hold embedded JSON/regex tables derived from the TS-generated fixtures/sources; update them
alongside schema/regex changes (they are checked in as source data, not written by the fixture
generator).

### Shared fixtures

```sh
export PATH="$HOME/.blood/toolchains/v0.0.30:$PATH"
cd t3code
# effect must resolve from repo root (workspace install or node_modules/effect symlink)
node blood/packages/shared/fixtures/generate.mts
cd blood && blood check && blood test packages/shared
```

Fixtures (all committed under `blood/packages/shared/fixtures/`): `path.json` 894,
`string.json` 822, `array_struct.json` 32, `schema_json.json` 45, `feature_flags.json` 37,
`semver.json` 1,094, `helpers.json` 256, `git.json` 700, `terminal_output.json` 642,
`markdown.json` 1,058. The generator is deterministic (verified byte-identical across two runs);
it imports the real TS modules and writes `{module, cases:[{fn,args,expected}]}`. Three
`terminal_output.json` generator cases that would split a UTF-16 surrogate pair were excluded
because Blood `str` values are valid UTF-8 scalars and cannot hold lone surrogates; all other
cases are byte-exact TS outputs. `markdown.json` includes the full pure helper set plus embedded
data tables (`chatSanitizeSchema`, `htmlRenderConstants`).

### Shared slice decisions and gaps

- **Telemetry strip:** no telemetry/analytics modules were ported (`telemetryId.ts`,
  `telemetryScrub.ts`, `otelEnvironment.ts`, `relayTracing.ts`, `observability.ts`, and telemetry
  helpers in `managedPolicyFile.ts`/`shell.ts` are absent), consistent with the crew hard
  boundary.
- **Deferred to later shared slices:** the Effect Schema/React/Node-coupled shared modules not in
  the slice 1 fixture set (markdown remark/rehype AST plugin chain and renderer components,
  markdown block scanner helpers not exported in slice 1, markdown chunks/display math/list
  indentation/task list/windows paths/codex directives, HTML render DOM/script/bootstrap helpers,
  image/PNG/theme/editor/settings/provider modules, and all host/network/worker modules).
- **Markdown scope:** pure helpers are ported and fixture-verified; `markdownLinks.ts`'s
  `visitMarkdownLines`/`blankMarkdownCode`/display-math block scanners and `markdownHast.ts`'s
  hast sanitize/rehype passes are deferred. `markdown_stream_blocks.blood` ports
  `scanMarkdownBlocks` without the TS stream checkpoint cache; outputs match all 213 fixture cases
  because the cache is an optimization and rescanning returns identical blocks/length/tail.
- **Semver:** `compareSemverVersions` matches all 1,094 fixture cases; for invalid inputs Blood
  falls back to UTF-16 comparison instead of JS `localeCompare` (fixtures cover valid versions;
  documented deviation).
- **PCRE adaptation:** JS regexes used by inline-code file links and bare path matching are
  compiled through `pkg/regex` PCRE with `\z` end anchors and `(?i)`/`\p{...}` properties;
  fixtures confirm byte-exact matches for all 622 link cases and 213 stream cases.
- **NFKD table:** generated from Node 26 `String.normalize("NFKD")` with Hangul algorithmic
  decomposition; Node Unicode 17 vs Blood std Unicode 18 could differ only on newly added
  scalars outside the fixtures.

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
export PATH="$HOME/.blood/toolchains/v0.0.30:$PATH"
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
export PATH="$HOME/.blood/toolchains/v0.0.30:$PATH"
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

## Provider-core slice 1 (`packages/provider-core`, `packages/provider-testing`)

Phase 3 slice 1 ports the pure surface of `packages/provider-core` plus the provider-testing
equivalents its unit tests need. Both packages are pure (`caps: []`); tests are plain Blood tests
(`blood test packages/provider-core packages/provider-testing`). Telemetry was not ported (no
event projection, OTLP export, relay tracing, crash reporting or install-identity hashing appears
in this slice; local provider usage/maintenance data stays).

### Source map (`packages/provider-core`, 26 source files + 17 test files)

| TS module | Blood module | Notes |
| --- | --- | --- |
| `server/providerAdapter.ts` (types, errors, turn input/message) | `provider_adapter.blood` | Runtime policy env/key digests, session status wire values, error constructors, stub adapter. |
| `server/failure.ts` | `failure.blood` | Curated cause-chain messages, URL/credential redaction, grapheme-bounded messages, HTTP 413 handling, trusted Google verification URL check, usage-limit resetAt formatting. |
| `server/IdAllocator.ts` (pure derivation) | `id_allocator.blood` | `derive*` IDs with URI-encoded parts, SHA-256 subagent/attempt digests, delegated-task detection. Effect `allocate` (UUIDv7) stays in TS. |
| `server/modelShortName.ts` | `model_short_name.blood` | Family short names and vendor prefix stripping. |
| `server/ModelCatalog.ts` | `model_catalog.blood` | `catalogServerModel`, `classifyCatalogModels`, `applyCatalogDefault`, `applyModelCatalog` over JSON drafts. |
| `server/ProviderLatestVersions.ts` | `provider_latest_versions.blood` | Synchronous cache state machine: FOUND/MISSING TTLs, in-flight sharing, `lastKnown` retention, invalidation, stale fallback. |
| `server/maintenanceResolver.ts` (pure surface) | `maintenance_resolver.blood` | Capability/action construction, shell quoting, npm prefix derivation, Homebrew/Chocolatey parsing, mise/pnpm/bun/yarn/nix/WinGet path classification, env cache key, advisory creation. FS/process probing stays in TS. |
| `server/compatibility.ts` | `compatibility.blood` | Broken-version detail with recommended version/range and action. |
| `server/listenerOwner.ts` | `listener_owner.blood` | `LISTENER_OWNER_ENV` and encoded listener owner. |
| `server/nativeProtocolLogging.ts` | `native_protocol_logging.blood` | Structural method/tag validation and payload summaries without values. |
| `server/instanceIdentity.ts` | `instance_identity.blood` | `withInstanceIdentity` draft stamping. |
| `server/snapshotSettings.ts` | `snapshot_settings.blood` | Provider snapshot settings construction/change detection. |
| `server/pathExpansion.ts` | `path_expansion.blood` | Home path/variable expansion. |
| `server/selectionTransition.ts` | `selection_transition.blood` | Turn-scoped and ACP selection transition planning. |
| `server/errors.ts`, `adapterDriver.ts` errors | `errors.blood` | Driver/credential/adapter-create error messages. |
| `server/processGroup.ts` | `process_group.blood` | Process-group helper values. |
| `server/collectStreamText.ts` | `collect_stream_text.blood` | Stream text collection and UTF-8 handling helpers. |
| `server/client.ts` | `client.blood` | Provider client registry/definition helpers. |
| `server/mcpSession.ts` | `mcp_session.blood` | MCP session config/relay helpers. |
| `server/mcpToolPresentation.ts` + `shared/t3McpToolPresentation.ts` | `mcp_tool_presentation.blood` | Tool-name tables and MCP tool presentation normalization. |
| `server/runtimeInstructions.ts` | `runtime_instructions.blood` | Runtime instruction envelope parsing/building. |
| `server/orchestrationInstructions.ts` | `orchestration_instructions.blood` | Orchestration instruction envelopes and first-range parsing. |
| `server/notification.ts` | `notification.blood` | Notification projection helpers. |
| `server/promptSuggestion.ts` | `prompt_suggestion.blood` | Prompt suggestion filters and latest-sampler state machine. |
| `server/attachmentPrompt.ts` | `attachment_prompt.blood` | Attachment prompt rendering/accessibility compaction and WAV header checks. |
| shared helpers | `support.blood` | JSON object accessors, JS trim/lowercase/slice, SHA-256/base64url digests, ISO formatting/parsing, UTF-16 grapheme prefix, UTF-8 decode. |

Test coverage: 20 `*_tests.blood` files, 75 test cases (ported from `failure.test.ts`,
`IdAllocator.test.ts`, `ModelCatalog.test.ts`, `ProviderLatestVersions.test.ts`,
`maintenanceResolver.test.ts`, `attachmentPrompt.test.ts`, `collectStreamText.test.ts`,
`mcpSession.test.ts`, `mcpToolPresentation.test.ts`, `notification.test.ts`,
`orchestrationInstructions.test.ts`, `processGroup.test.ts`, `promptSuggestion.test.ts`,
`runtimeInstructions.test.ts`, plus coverage for modules without upstream unit files such as
`compatibility`, `listenerOwner`, `nativeProtocolLogging`, `instanceIdentity`,
`snapshotSettings`, `errors`, `providerAdapter`, `client`).

### Source map (`packages/provider-testing`, 5 source files + 3 test files)

| TS module | Blood module | Notes |
| --- | --- | --- |
| `replayTranscript.ts` | `replay_transcript.blood` | `<workspace>` placeholder materialization in `expect_outbound` frames and NDJSON decoding (header/fallback metadata, empty/missing-header/line-parse errors). |
| `replayGate.ts` | `replay_gate.blood` | Gate label state machine: duplicate detection, reached/released, releaseAll, finish-armed debounce records. Promise/AbortSignal plumbing stays in TS. |
| `fakeCli.ts` | `fake_cli.blood` | Pure file plan (stub, env sidecar, POSIX launcher or Windows `.cmd` shim). |
| `replayWorkspace.ts` + `shared/testing/gitRepositoryEnv.ts` | `replay_workspace.blood` | Fixture git args, README content, git error message, inherited repository env selector/unset lists. |
| `TestProviderHost.ts` | `test_provider_host.blood` | Path layout, credential key, attachment path, background-work default. |

11 test cases cover these helpers; `replayWorkspace.test.ts` itself needs a real git repository and
is deferred with the Effect/Node harness.

### Provider-core agnogad gate (telemetry stripped)

A standalone `provider_core` agnogad unit was recorded against the TS oracle snapshot of
`npmGlobalPrefixFromCommandPath` from `maintenanceResolver.ts` (scratch copy at
`~/.capy/work/tcod3/agnogad_provider_core`, kept outside `parity/` so the read-only parity corpus
is untouched). `blood-anything gate provider_core --json` on Blood 0.0.28 reports **PASS**:
31/31 replay cases matched (11 manual + 20 generated edge cases), 16/16 held-out differential
inputs matched, recording verified, `blood check`, `blood build` and `blood test` passed;
`drift` 31/31 unchanged and `canary` 31/31 accepted / 31/31 altered rejected. No telemetry code is
present in the oracle snapshot or the Blood port.

### Remaining provider-core work (not in slice 1)

- Effect-service orchestration modules: `ProviderHost`, `driver.ts`, `adapterDriver.ts`,
  `managedProvider.ts`, `providerAuthFlow.ts`, `McpProviderSessions.ts`, `lazyAdapter.ts`,
  `snapshotProbe.ts`, `snapshot.ts`, `auth.ts`, `maintenance.ts`, `ProviderEventLoggers.ts`,
  `ProviderContinuationRequests.ts`, `randomUuid.ts`.
- Pure logic still unported: `instanceEnvironment.ts` (AppImage env strip + vendor CLI PATH),
  `handoffBudget.ts`, `subagentProjection.ts`, `textGeneration*.ts`, `usage.ts`, `usageLimits.ts`,
  `threadTitleContext.ts`.
- `provider-testing` Effect harness: `adapterContract.ts`, `adapterHarness.ts`,
  `TestProviderHost.layer`, `replayWorkspace.checkpointWorkspace` (git process), and the
  `writeFakeCli` filesystem writer.

### Provider-core gotchas found while porting

- Effect services and fibers are not ported directly: `ProviderLatestVersions` became a
  synchronous begin/settle state machine with explicit TTLs, and `replayGate` tracks
  reached/released state without promises. Keep those TS host layers until the Effect runtime
  slice lands.
- `str` has no `+`; use `std.text.push` on a `let` string. `.len` is a field on `str` but a method
  on `Vec`/`buf`. `let` is mutable; write `let` (never `let mut`).
- `std.test.assert_eq(label, got, want)` takes the label first; `assert_msg(ok, label)` takes the
  condition first. Test helper functions that assert need `needs { std.test.Asserts }`.
- Read parameters are borrows: storing a parameter in a struct/JSON value or returning it needs
  `.clone()` (or a `move` parameter). Match bindings over cloned values are views and need
  `.clone()` before being kept.
- `std.url.Url.href` returns the stored `text` rather than rebuilding from cleared fields, so
  failure URL redaction reconstructs `scheme://host[:port]path` from parsed fields.
- `support.grapheme_prefix` must compute the first excluded code point and pass it to
  `shared.string.grapheme_cut_index` (it walks back over extenders/ZWJ/regional-indicator pairs);
  passing an included count splits flags and joined emoji.
- `std.json.Value.parse` yields `Option`-style `?? Null`; parse failure handling checks
  `is_object`. PCRE lookbehind/backreferences work through `regex.compile_pcre`, but callbacks are
  unavailable, so redaction loops over `captures_at` spans and rebuilds text manually.
- `std.text.from_utf8` raises `std.Malformed` in 0.0.28 rather than returning a `Result`; wrap it
  in `try { ...? } catch { std.Malformed { .. } => ... }`.

## Provider-core slice 2 (`packages/provider-core`, `packages/provider-testing`)

Phase 3 slice 2 ports the Effect-service orchestration layer of `packages/provider-core` as
synchronous Blood state machines + service traits + JSON contract payloads (following the
TCOD-20/TCOD-22 pattern), plus the remaining pure logic and the provider-testing harness pieces
needed by unit tests. Both packages stay pure (`caps: []`; provider-testing tests get
`.Env, .Fs, .Process` for real git fixtures). Telemetry was not ported (no event projection, OTLP
export, relay tracing, crash reporting or install-identity hashing appears in this slice).

### Source map (`packages/provider-core`, slice 2 additions: 24 modules + 11 test files)

| TS module | Blood module | Notes |
| --- | --- | --- |
| `server/ProviderHost.ts` | `provider_host.blood` | `ProviderHost` service (paths, settings snapshot, background work, readiness, attachment resolution, credential binding/get/set/remove, compatibility advisory) + in-memory `ProviderHost.Memory` layer over `Shared<Mutex<ProviderHostState>>`. |
| `server/driver.ts` | `driver.blood` | Provider driver descriptor/kind helpers and capability/settings shaping. |
| `server/adapterDriver.ts` | `adapter_driver.blood` | `ProviderAdapterDriver` trait/descriptor and adapter factory error mapping. |
| `server/randomUuid.ts` | `random_uuid.blood` | UUID v4 formatting/validation helpers; randomness is passed in explicitly (`random_uuid_v4` needs `std.sys.Random`). |
| `server/ProviderEventLoggers.ts` | `provider_event_loggers.blood` | Event-logger state (capture/buffer/drain) over `Shared<Mutex<...>>`. |
| `server/ProviderContinuationRequests.ts` | `provider_continuation_requests.blood` | Continuation request queue state (enqueue/take/cancel/clear) over `Shared<Mutex<...>>`. |
| `server/maintenance.ts` | `maintenance.blood` | Maintenance service state (checks, advisories, caching) as synchronous transitions. |
| `server/auth.ts` | `auth.blood` | Auth credential store/view helpers and provider-auth status shaping. |
| `server/snapshot.ts` | `snapshot.blood` | Provider snapshot builder state and snapshot merging/selection helpers. |
| `server/snapshotProbe.ts` | `snapshot_probe.blood` | Pure helpers: probe timeouts/constants, `compactSlashCommand`, command-not-found detection (Windows patterns), `CommandResult`, `ProviderCommandNotFoundError`/`ProviderProbeOutputLimitError`, `probeFailure` classification, `nonEmptyTrimmed`, `providerProbeEnvironment` (`MISE_OFFLINE=1`), `parseGenericCliVersion`, `parseCliVersionResult(_with)`, `normalizeCustomModelSlug`, `readCustomModelEntries`, `providerModelsFromSettings`, option descriptors, `buildServerProvider` (uses maintenance advisory). Process spawn/collect stays in TS. |
| `server/managedProvider.ts` | `managed_provider.blood` | Usage-auth label, `ManagedProviderState`, usage-limit application/probes, snapshot publish/enrichment transitions, usage refresh claim/release, first-check deferral. Effect interval loops/subscriptions/semaphores/enrichment fibers stay in TS. |
| `server/providerAuthFlow.ts` | `provider_auth_flow.blood` | `ActiveAuthFlow`/`AuthFlowState` state machine: start, method select, interaction, verification, respond/complete/cancel, logout, adopt credentials, remove method, invalidation, session admission, credential-change check, view subscription. Fibers/scopes/streams are explicit state; callbacks are not interrupted. |
| `server/lazyAdapter.ts` | `lazy_adapter.blood` | `LazyAdapterState`/`LazyTextGenerationState` transitions: preload, module load, capabilities source, own-turn check, steers, open session, capability/text-generation resolution, `ProviderModuleLoadError`. |
| `server/McpProviderSessions.ts` | `mcp_provider_sessions.blood` | Session config store, HTML render page matching (path/title/height, inline hash, bounded tail), tool-result exact/ambiguous/limit matching with epoch/session guards, approval requests (record/find/forget/answer-once/take-per-thread/session replacement clears), startup-failure rows (project/settings/agent scopes, moved-row pruning, shown-by selection, sign-in thread clearing, load identity via explicit `end_load`). `randomUuidV4` approval ids modeled deterministically as `approval-N`; `clearStartupFailures(matches)` modeled as `clear_startup_failures_for_sign_in`; `stillLoads(settings)` check skipped. |
| `server/instanceEnvironment.ts` | `instance_environment.blood` | AppImage env strip and vendor CLI PATH merge helpers. |
| `server/handoffBudget.ts` | `handoff_budget.blood` | Latest native context usage, compaction since usage, context usage for handoff, attachment token allowance, token estimate, byte cap, window/budget, command output limiting, historical message rendering, history response items/cost/selection, handoff coverage. Local `with_message_sender_note` (contracts orchestration_v2_pure lacks it); attached-context callback modeled as explicit list. |
| `server/subagentProjection.ts` | `subagent_projection.blood` | Subagent title detail/thread title, child thread/conversation artifacts, executed-model note, stop notice/result/progress projection, completion hold, orphaned native subagent/root-turn ending with explicit event ids. |
| `server/textGenerationPolicy.ts` | `text_generation_policy.blood` | Text-generation policy constants/selection helpers. |
| `server/textGenerationUtils.ts` | `text_generation_utils.blood` | `TextGenerationError` + message, `limitSection` (surrogate-safe truncation), `sanitizeCommitSubject`, `sanitizePrTitle`, `sanitizeThreadTitle` (JSON title unwrap, quote pair, whitespace collapse, grapheme truncation), `normalizeCliError`. `toJsonSchemaObject` stays TS (Effect Schema). |
| `server/textGenerationPrompts.ts` | `text_generation_prompts.blood` | Commit/PR/review-guide/branch/thread-title prompt builders + schema descriptor functions over JSON inputs. |
| `server/textGenerationOperations.ts` | `text_generation_operations.blood` | `ProviderTextGeneration`/`TextGenerationRunner` traits, `WithoutInvestigation`/`RunnerTextGeneration`, reply/schema decoding for transcription/commit/PR/branch/thread-title/review-guide, generated thread title, investigation unsupported, timeout error, constants. The TS `textGeneration.ts` service interface is folded into `ProviderTextGeneration`. |
| `server/threadTitleContext.ts` | `thread_title_context.blood` | Title message truncation marker (21 UTF-16 units), citation parsing (manual scan; PCRE quantifier limit), context assembly. |
| `server/usage.ts` | `usage.blood` | Usage bucket/aggregate helpers. |
| `server/usageLimits.ts` | `usage_limits.blood` | `UsageLimitsTracker` state: limit windows/percentages, usage-limit probes and reset handling. |

Test coverage: 31 `*_tests.blood` files, **190 tests** in `packages/provider-core` (75 from
slice 1 + 115 new in slice 2), covering `slice2_foundation_tests` (ProviderHost memory layer,
event loggers, continuation queue, driver/adapterDriver/auth/snapshot/usage), `lazy_adapter_tests`,
`managed_provider_tests`, `provider_auth_flow_tests`, `mcp_provider_sessions_tests` (ported
`McpProviderSessions.test.ts`: tool-result exact/ambiguous/limit/stale-session/epoch, approval
requests, HTML render match, startup-failure project/shared/sign-in/load rows),
`snapshot_probe_tests`, `handoff_budget_tests`, `subagent_projection_tests`,
`text_generation_tests` (ported `textGenerationUtils`/`Prompts`/`Operations` pure tests),
`thread_title_context_tests`, `usage_limits_tests`.

### Source map (`packages/provider-testing`, slice 2 additions: 3 modules + 1 test file)

| TS module | Blood module | Notes |
| --- | --- | --- |
| `TestProviderHost.ts` | `test_provider_host.blood` | Adds `memory_config(options, base_dir, default_cwd)` (the `TestProviderHost.layer` configuration over `ProviderHost.Memory`), `set_settings` (`TestProviderHostSettings.set`) and `seed_credential`. |
| `replayWorkspace.ts` | `replay_workspace.blood` | Adds `ReplayFixtureGitCommandError`, `fixture_git_env` (strips inherited `GIT_DIR`/`GIT_INDEX_FILE`/etc., applies overrides), `make_checkpoint_workspace` (temp dir, git init/config/add/commit with `-c maintenance.auto=false -c gc.auto=0`, README + extra files), `remove_checkpoint_workspace`. Uses `std.sys.Fs`/`Env`/`Process`; `Command.env` replaces the child env so the full env is rebuilt from `Env.vars()`. |
| `adapterHarness.ts` | `adapter_harness.blood` | Pure helpers: `runtime_policy`/`default_runtime_policy`, `turn_message`, `app_thread`, `summarize_adapter_events` (all event kinds), `assistant_text` (latest message per id, turn filter, turn-item fallback), `canonical_invariant_violations` (driver mismatch, duplicate terminal, failed/null-failure mismatch, pending runtime request retained/responded checks), error structs + messages. Effect fiber/deferred `open`/turn handles stay in TS. |
| `adapterContract.ts` | `adapter_contract.blood` | Pure contract assertions over observed JSON: `unsupported_reason`/`is_unsupported`, default prompts/response, `check_capabilities`, `check_basic_turn`, `check_multi_turn`, `check_interrupted`, `check_runtime_request`, `check_turn_failure`, `check_usage_limit_failure`, `check_transport_crash`, `check_hung_open`, `check_steer`, `check_fork`, `check_rollback`, `scenario_names`. Effect suite driver execution stays in TS. |

Test coverage: 4 `*_tests.blood` files, **26 tests** in `packages/provider-testing` (11 from slice
1 + 15 new in `slice2_provider_testing_tests.blood`), including real git fixture tests for
`make_checkpoint_workspace` and the decoy-repository guard (inherited `GIT_DIR`/`GIT_INDEX_FILE`
left untouched).

### Provider-core slice 2 agnogad gate (telemetry stripped)

A standalone `provider_core` agnogad unit was recorded against the TS oracle snapshot of
`sanitizePrTitle` from `textGenerationUtils.ts` (scratch copy at
`~/.capy/work/tcod26/agnogad_provider_core`, handoff at
`~/.capy/artifacts/captain-t3code/handoffs/TCOD-26/agnogad_provider_core`, kept outside `parity/`).
`blood-anything gate provider_core` on Blood 0.0.28 reports **PASS**: 28/28 replay cases matched
(12 manual + 16 generated edge cases), 16/16 held-out differential inputs matched, recording
verified, `blood check`, `blood build` and `blood test` passed; `drift` 28/28 unchanged and
`canary` 28/28 accepted / 28/28 altered outputs and exits rejected.

### Remaining provider-core work (not in slice 2)

- Effect runtime/harness execution: `adapterHarness.open`/turn handles/waiters, `adapterContract.suite`
  driver runner, `TestProviderHost.layer` as an Effect `Layer` (mapped to `ProviderHost.Memory` +
  `memory_config`/`set_settings`), `writeFakeCli` filesystem writer, `snapshotProbe.spawnAndCollect`
  process probing, `managedProvider` intervals/subscriptions/semaphores/enrichment fibers,
  `providerAuthFlow` fiber interruption, `McpProviderSessions.clearStartupFailures(matches)`
  arbitrary predicate and `stillLoads(settings)`.
- Provider adapters (ACP/Claude/Codex/OpenCode) and their replay fixtures.
- `ProviderHost` settings stream (`changes`/`subscribe`) and `withSnapshot(use)` callback are
  flattened to `settings_snapshot()` because Blood closures are second-class.

### Provider-core slice 2 gotchas found while porting

- Blood `std.sys.Command.env = .Some(list)` replaces the child environment entirely; build the
  list from `std.sys.Env.vars()` and strip inherited git repository selectors explicitly. Bare
  `KEY` entries (without `=`) fail spawn; use `fixture_git_env` to rebuild `KEY=VALUE` pairs.
- `std.sys.Process.run_status` needs `std.sys.Process`; tests provide `std.sys.SystemProcess`,
  `std.sys.SystemFs` and `std.sys.Env.Fixed(std.sys.EnvMap.from(pairs)?)` with
  `test_caps: [.Env, .Fs, .Process]`. `std.sys.Env.Fixed` takes `move map` inside `provide`.
- `str` has no `+`; `let` is mutable (`let mut` is old syntax); `Vec.push` takes `move`, so push
  owned values or `.clone()` read parameters; `mut` function parameters mutate caller locals in
  place and call sites write `mut variable` (never expressions/clones).
- Struct field defaults must be closed values (no `.clone()`); empty Vec defaults use `[]`.
  Generic helpers over non-copyable types need `std.Clone` bounds; prefer concrete helpers.
- `Shared<Mutex<T>>` state with `with_mutex { s => ... }` works for in-memory layers, but
  functions returning rows should clone state slices before iterating to avoid live-view conflicts.
- `std.Option.unwrap_or` takes its fallback by `move`; pass `.clone()` when reusing a parameter.
- Match bindings over `Option`/cloned JSON values are views; `.clone()` before storing them in a
  struct/JSON value.
- `std.text.from_utf8` raises `std.Malformed`; tests use `?` inside test bodies.
- `McpProviderSessions` startup-failure `load` object identity is modeled with explicit `load_id:
  Option<u64>` plus `end_load(state, id)` rather than a shared mutable object.

## ACP runtime slice 3 (`packages/effect-acp`, `packages/provider-acp`, `packages/provider-acp-registry`, Phase 3 ACP slice 3)

`blood/packages/{effect-acp,provider-acp,provider-acp-registry}` port the generic ACP runtime
surface to Blood 0.0.30 (additive under `blood/`, no upstream TS changes). The workspace baseline
was 760 tests; the three new packages add **120** tests (20 + 78 + 22), bringing the workspace to 880.

### `effect-acp` (20 tests in slice 3; 25 total after slice 2)

Package `name: "effect_acp"`, `caps: []`, `test_caps: [.Fs]`, deps `contracts` and `regex`
(`.Blood`).

| TS source | Blood module | Coverage |
| --- | --- | --- |
| `schema.ts`, `_generated/schema.gen.ts`, `_generated/schema-v1.gen.ts` | `src/schema_runtime.blood`, `src/schema_v1.blood` (272 schemas), `src/schema_v2.blood` (265 schemas), `src/schema_tests.blood` | JSON descriptor runtime (Bool/Null/Json/Str/Int/Num/Literal*/Array/Record/Struct/Union/Ref, struct key order, unknown-key dropping, rest/optionalKey, first-match unions, protocol errors preserve `data: null`); 265 v2 + 272 v1 valid decode byte-for-byte, 632 invalid rejected, 15 curated vectors (incl. antigravity v1 initialize) |
| `fixtures` | `fixtures/generate_schemas.mts`, `fixtures/acp_schema_vectors.json` | Node 26 generator reads Effect 4.2 ASTs from the TS package and emits the Blood descriptor tables + TS-oracle vectors (v2 265 valid / 316 invalid, v1 272 valid / 316 invalid, 0 skipped, 15 curated); rerun with temporary `node_modules` symlinks to an Effect install, then remove them |
| `meta.ts`, `errors.ts`, `protocol.ts` | `src/meta.blood`, `src/errors.blood`, `src/protocol.blood`, `src/protocol_tests.blood` | protocol constants/method tables, request IDs, error constructors/to-protocol mapping, wire decode, `acpRequestIdentity` (`$t3:jsonrpc:`), effect RPC id predicate, NdJsonFramer, outgoing frame normalization, RawNotificationBuffer caps |
| `client.ts` | `src/client_normalize.blood`, `src/client_normalize_tests.blood` | pure v1/v2 normalization (content blocks, tool call content/update, config options, session updates, MCP server/resume/fork/initialize request+response, permission requests, notice updates) |

### `provider-acp` (78 tests in slice 3; 121 total after slice 2)

Package `name: "provider_acp"`, `caps: [.Fs, .Env]`, `test_caps: [.Env, .Fs]`, deps `contracts`,
`shared`, `provider_core`, `effect_acp`, `regex`.

| TS source | Blood module | Coverage |
| --- | --- | --- |
| `runtimeModel.ts` | `src/runtime_model.blood`, `src/runtime_model_tests.blood` (20 tests) | terminal chunks/base64 snapshots/tail trimming, content text bounds, tool-call state merge, model/session config options, MCP tool identity conventions (codex/antigravity/kiro/T3/goose/xd/mcp__/proxy/heredoc), embedded terminal IDs, tracked permissions/changed paths, unread updates, plan/usage/session-info/notice/compaction/unknown events, permission request parsing |
| `sessionConfig.ts` | `src/session_config.blood`, `src/session_config_tests.blood` | session mode parsing, empty/opaque choice IDs (UTF-16 length 256), thought-level option, select choice flattening, provider option descriptors |
| `stderr.ts` | `src/stderr.blood`, `src/stderr_tests.blood` | 4096-char UTF-16 stderr tail, home/secret env sanitization |
| `elicitationForm.ts` | `src/elicitation_form.blood`, `src/elicitation_form_tests.blood` | form parsing, choice fields, optional choices, responder parsing/echo keys, question form respond, number text formatting |
| `clientPolicy.ts` | `src/client_policy.blood`, `src/client_policy_tests.blood` | permission disposition Allow/Ask/Deny, changed-path merging (cap 256), raw input path keys, MCP approval elicitation policy, client execute disposition, grant records |
| `shared/toolActivity.ts` subset | `src/tool_activity.blood`, `src/tool_activity_tests.blood` | file/search path extraction, dynamic tool titles, tool activity classification/merge, command notification labels, file-change/command descriptions, presentation derivation |
| `capabilities.ts` | `src/capabilities.blood` | exact ACP provider capability map |
| `nativeLogging.ts` | `src/native_logging.blood`, `src/native_logging_tests.blood` | local-only NDJSON request log payload (secret omitted, method/errorTag/reasonCount); uses `provider_core.native_protocol_logging` |
| `posixProcessTree.ts` | `src/posix_process_tree.blood`, `src/posix_process_tree_tests.blood` | Linux `/proc/<pid>/stat` identity parsing, zombie check, process-tree controller seam |
| `adapter.ts` pure helpers | `src/adapter_pure.blood`, `src/adapter_pure_tests.blood` | scoped native IDs, unfinished stop messages, per-turn prompt usage, code-fence detection, self-invocation args, command resolver, MCP context/identity |
| `clientTerminals.ts` pure layer | `src/client_terminals.blood`, `src/client_terminals_tests.blood` | terminal limits, byte-bounded output buffer/UTF-8 lossy trim, exit-signal regex, environment merge/filter, shell command specs, listener owner, embedded terminal snapshot resolution |
| `mcpOverAcpBridge.ts` | `src/mcp_over_acp_bridge.blood`, `src/mcp_over_acp_bridge_tests.blood` | JSON-RPC error mapping, connection/session state machine, headers, renegotiation, DELETE 404 retry, limits, transport trait seam |
| `SharedAcpProcess.ts` pure layer | `src/shared_acp_process.blood`, `src/shared_acp_process_tests.blood` | protocol timeouts/limits, message parse/encode, handshake/session keys, streaming UTF-8 line splitter, close request |
| `AcpSessionRuntime.ts` pure helpers | `src/session_runtime_pure.blood`, `src/session_runtime_pure_tests.blood` | startup metadata cap, config option value formatting, spawn env, auth method selection/required detection, HTTP MCP acceptance, setup config options, mode update/selection |

**Remaining unported runtime** (Effect/process orchestration): full `AcpSessionRuntime` Effect
service, `adapter.ts` `makeAcpAdapter` (15k lines; pure helpers only ported here, `acpToolCallDiffPatch`
needs jsdiff structured/format patch), `SharedAcpProcess` multi-connection process server,
`clientTerminals` process-backed manager, and `testing.ts` fake runtime. `mcpOverAcpBridge`
Effect HTTP concurrency/AbortSignal timeouts and `clientTerminals` spawner/pumps are represented
by the synchronous state machine / pure buffer seams.

### `provider-acp-registry` (22 tests)

Package `name: "provider_acp_registry"`, `caps: [.Fs, .Env]`, `test_caps: [.Env, .Fs]`, deps
`contracts`, `shared`, `provider_core`, `effect_acp`, `provider_acp` (with `[.Env, .Fs]` caps),
`regex`.

| TS source | Blood module | Coverage |
| --- | --- | --- |
| `settings.ts`, `mcpTransport.ts` | `src/settings.blood`, `src/mcp_transport.blood`, `src/mcp_transport_tests.blood` | registry distribution/source preferences, command executable/entry-point regexes, HTTP MCP transport preference |
| `AcpRegistrySupport.ts` | `src/support_pure.blood`, `src/support_pure_tests.blood` (7 tests) | agent id/version/package/url validation, registry envelope/agent decode (bounds 512), platform target + windows-aarch64 fallback, npx/uvx spec parsing, package manager candidates, PATH merge/preferred path, archive validation/kind/file name, search ranking, distribution resolution (binary/npx/uvx, command override, musl fallback), launch identity, search metadata projection |
| `sessionPages.ts` | `src/session_pages.blood`, `src/session_pages_tests.blood` | cursor continuation cache (`t3-sessions-` prefix), expiry/wrong-cwd probe failure, long cursor stripping, bounded eviction, forget |
| `authenticationState.ts` | `src/authentication_state.blood`, `src/authentication_state_tests.blood` | auth state hash/binding, cache file path, read/write confirmed state, damaged file ignored, binding mismatch persists false |
| `registry_forms` + `opencodeAcp.ts` | `src/registry_forms.blood`, `src/opencode_acp.blood` | question/option forms, cancel/accept envelopes, attachment suffix regex; OpenCode qN/qN_custom folding, choices required, free-form companion, attachment split, blank cancel, missing skip |
| `droidAcp.ts`, `ompAcp.ts` | `src/droid_acp.blood`, `src/omp_acp.blood` | Droid question/option + other companion validation, exact/custom/attachment responses; OMP qN/qN__other forms and responses |
| `subagentSessions.ts` | `src/subagent_sessions.blood` | ACP v2 `subagent_update` state/result/title (null/omitted state leaves status absent, unfinished stop reasons), `session_message` delegation vs message routing, prompt text join |
| `claudeAcp.ts` | `src/claude_acp.blood` | Claude input decode, provisional subagent tool detection, async tool response meta, subagent update extraction (running/completed/failed/background/async) |
| `devinAcp.ts` | `src/devin_acp.blood` | Devin session update normalization (subagent context, streaming message id), tool-call inference name fallback, subagent update extraction, skill mention rewrite, permission option filtering |

**Remaining unported registry runtime**: `AcpRegistrySupport.ts` Effect catalog/download/install
orchestration (archive extraction, package manager execution, binary reservation, lock/retry),
`driver.ts` (1501 lines), `probe.ts` (1115), `auth.ts` (440), `AcpRegistryRuntimeCoordinator.ts`,
`learnedModelOptions.ts`, `kimiAcp.ts` watcher, `copilotAcp.ts` routing, `textGeneration.ts`,
registry `adapter.ts` (513), `testing.ts`. `rewrite_devin_skill_mentions` is a simplified naive
`$name` replacement (not markdown-code-aware), and `authentication_state` uses direct writes and
a simplified env sort.

### agnogad gate (`blood/parity/acp_unnamed`)

Standalone agnogad `json-function` unit for `acpUnnamedTextEndsInsideCode` from
`packages/provider-acp/src/server/adapter.ts` (fence and inline-code state machine, pure
string -> boolean). Blood 0.0.30 pin; 42 recorded cases (26 manual + 16 generated edge cases),
16/16 held-out differential, **gate PASS**, `drift` 42/42 unchanged, `canary` 42/42 real answers
accepted and 42/42 altered outputs/exits rejected. Scratch copy:
`~/.capy/work/tcod34/agnogad_acp_unnamed`; handoff copy under
`~/.capy/artifacts/captain-t3code/handoffs/TCOD-34/agnogad_acp_unnamed/`.

## ACP runtime slice 2 (`packages/provider-acp`, `packages/effect-acp`, Phase 3 ACP slice 2)

Additive follow-up to ACP slice 3: the Effect/process runtime surface left unported in slice 3
now has a synchronous Blood implementation over `std.sys` pipes, plus process-backed terminals,
a bounded `SharedAcpProcess` coordinator, an in-process fake runtime harness and ACP replay
fixtures wired through `provider_testing.adapter_contract` checks. No upstream TS changes; no
telemetry. **48 new tests** (5 `effect-acp` + 43 `provider-acp`), bringing `effect-acp` to 25,
`provider-acp` to 121 and the workspace to **945** tests.

Package changes: `provider-acp` keeps `caps: [.Fs, .Env]`, adds `.Process`/`.Scheduler` to
`test_caps`, and adds `provider_testing` to `deps` (for replay contract checks); `effect-acp`
unchanged (`caps: []`, `test_caps: [.Fs]`).

### `effect-acp` additions (5 tests)

| TS source | Blood module | Coverage |
| --- | --- | --- |
| `client.ts` live peer helpers | `src/client_runtime.blood`, `src/client_runtime_tests.blood` | request id allocation from `RPC_REQUEST_ID_START`, frame builders, `AcpJsonRpcPeer` pending correlation, `decode_peer_line` event decoding, wire error wrapping, startup (90s)/cancel (15s)/poll slices, error payload helpers, negotiated generation, idle-state prompt response extraction |

### `provider-acp` additions (43 tests)

| TS source | Blood module | Tests | Coverage |
| --- | --- | --- | --- |
| `server/AcpSessionRuntime.ts` spawn helper | `src/acp_process.blood`, `src/acp_process_tests.blood` | 5 | `AcpSpawnInput` env/command resolution, `AcpAgentProcess` over `spawn_io` pipes with process group isolation, NDJSON writes, bounded stdout reads, stderr tail, exit info, SIGTERM/force termination, dispose |
| `server/AcpSessionRuntime.ts` | `src/acp_session_runtime.blood`, `src/acp_session_runtime_tests.blood` | 13 | live runtime: v1/v2 initialize negotiation, eager auth + auth-required retry, session new/load/resume/fork/list/close/delete, load replay gate + candidate config options, startup metadata buffer/flush, config option validation/writes (boolean/select/unlisted/custom models/resend), modes + `session/set_mode`, model/session-model writes, prompts (v1 response; v2 response + idle `state_update`), cancel token → `session/cancel` + 15s timeout retirement, inbound dispatch (permission, elicitation create + legacy wrapping, fs read/write, mcp connect/message/disconnect, terminal create/output/wait_for_exit/kill/release, unknown ext requests/notifications), events, stderr sanitization + `AcpProcessExitedError`, `AcpSessionHost` trait seam |
| `server/clientTerminals.ts` process manager | `src/client_terminals_runtime.blood`, `src/client_terminals_runtime_tests.blood` | 7 | process-backed `t3-term-N` terminals, session env override + listener owner, shell source, byte-limit truncation, 30s wait-for-exit pump, SIGTERM/SIGKILL escalation, release keeps bounded snapshot and rejects released handles, foreign-session rejection, embedded terminal content from live snapshots, limits |
| `testing.ts` fake runtime/controller | `src/testing.blood`, `src/testing_tests.blood` | 4 | synchronous `FakeAcpRuntime` + controller recording prompts/cancels/config/mode/model/session-model/requests/notifications, event emission, inbound request recording, `RuntimeRequestLedger` duplicate-settlement guard |
| `server/SharedAcpProcess.ts` multi-connection server | `src/shared_acp_process_coordinator.blood`, `src/shared_acp_process_coordinator_tests.blood` | 7 | bounded synchronous coordinator: handshake dedup + auth-required cache clear, per-connection id rewriting, session ownership claim/busy error, agent request routing to owner, unclaimed `session/new`/`fork` updates, unowned rejection, close confirmation (`-32002` gone), disconnect closes owned sessions / last disconnect stops process |
| `testing.ts` + recorded fixtures + `adapter_contract` | `src/acp_replay_driver.blood`, `src/acp_replay_driver_tests.blood` | 7 | replays NDJSON transcripts through the live runtime + `fixtures/acp/acp-replay-agent.mjs` (plain-JS port of `apps/server/scripts/acp-replay-agent.ts`), projects observed turns to JSON checked by `provider_testing.adapter_contract` (`check_capabilities`, `check_basic_turn`, `check_multi_turn`, `check_interrupted`, `check_runtime_request`) |

### Replay fixtures (`packages/provider-acp/fixtures/acp/`)

- Recorded upstream transcripts copied verbatim: `simple.ndjson`, `multi_turn.ndjson`,
  `turn_interrupt.ndjson`, `acp_elicitation.ndjson` (from
  `apps/server/testkit/fixtures/<scenario>/registry_transcript.ndjson`).
- Hand-authored protocol-semantic fixtures: `permission.ndjson`, `terminal_fs_mcp.ndjson`,
  `auth_required.ndjson`, `load_session.ndjson`, `config_options.ndjson`,
  `session_methods.ndjson`, `v2_simple.ndjson`.
- `acp-replay-agent.mjs` accepts JSON-object or NDJSON transcripts, implements `<any>` /
  `<workspace>` matching, FIFO per-method client request ids, agent request ids from 1, atomic
  status writes and mid-transcript `runtime_exit` resume; runs offline via `/usr/bin/env node`.

### Slice 2 differences / remaining

- Runtime RPCs are synchronous single-threaded 5 ms poll loops over `std.sys.IoChild` pipes (no
  Effect fibers/queues). Cancellation uses `std.tasks.CancelToken`; on cancel the runtime sends
  `session/cancel` and waits for the prompt response under the 15s cancel timeout.
- `AcpSessionHost` is a pure trait (no `needs`), so inbound permission/elicitation/fs/mcp
  handlers respond synchronously; terminal/process operations stay in runtime functions with
  `needs { std.sys.Process, std.sys.Env }`.
- `SharedAcpProcess` coordinator replaces the 20s ownership wait with an immediate busy error,
  represents the 5s close timeout via explicit close confirmations, and does not own the
  process pool (`makeSharedAcpProcesses`).
- `testing.ts` fake runtime is synchronous (no Deferred/manualDispatch/handler callbacks).
- Not ported in this slice: `adapter.ts` `makeAcpAdapter` orchestration (the replay driver feeds
  `adapter_contract` checks directly), registry runtime/install effects, optional agnogad unit
  for slice-2 helpers (slice 1 `acp_unnamed` remains the ACP parity unit).

## Telemetry stripped

Per project policy (CREW.md, 2026-12-31), telemetry/analytics is not ported into Blood
(`stripped` in the TCOD-6 report). This slice strips:

- **Shared package telemetry modules (not ported)**: no telemetry/analytics/OTLP/relay-tracing
  code from `packages/shared` was ported; `telemetryId.ts`, `telemetryScrub.ts`,
  `otelEnvironment.ts`, `relayTracing.ts`, `observability.ts`, and telemetry-related helpers in
  `managedPolicyFile.ts`/`shell.ts` are absent from `blood/packages/shared`.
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
- **Slice 2/5 schema strip**: `STRIPPED_SCHEMA_NAMES` excludes 14 target-module schemas:
  `settings.AgentFeedbackMode`, `settings.ObservabilitySettings`, `settings.TelemetryTier`,
  `relay.RelayMobileTelemetrySignal`, and 10 `server` schemas (`ClientErrorSource`,
  `OtlpEndpointCheckInput`, `OtlpEndpointCheckResult`, `OtlpEndpointSource`, `OtlpSignal`,
  `ServerReportClientErrorInput`, `ServerSetTelemetryTierInput`, `ServerTelemetryStatus`,
  `TelemetryLockSource`, `TelemetryLockedError`). Mixed fields recorded in
  `schema_parity.json.catalog.mixedFields` (11 schemas) are stripped from descriptors:
  `desktopBootstrap.DesktopBackendBootstrap` (5 telemetry fields),
  `environment.ExecutionEnvironmentCapabilities` (`otlpEndpointCheck`, `agentFeedback`,
  `telemetryTiers`), `managedPolicy.ManagedPolicyLimits` / `ManagedPolicySummaryLimits`
  (`telemetry`), `server.ServerConfigSettingsUpdatedPayload` (`telemetry`,
  `relayTracingAllowed`), `server.ServerObservability` (14 OTLP/relay/telemetry fields),
  `settings.ClientServerSettingsPatch` (`agentFeedback`, `observability`),
  `settings.ClientSettingsSchema` (`telemetryTier`, `telemetryTierUpdatedAt`),
  `settings.ServerSettings` / `ServerSettingsFullWire` / `ServerSettingsPatch` (`agentFeedback`,
  `telemetryTier`, `telemetryTierUpdatedAt`, `observability`). `settings.ServerSettingsUpdateResult`
  is additionally stripped by hand for the same four fields (it is a custom sparse-envelope
  transform and is not listed in the upstream catalog's mixed-field map). The 6 `agentFeedback`
  schemas are excluded as additional stripped roots, for 20 stripped schemas total.
- **Slice 2 pure/table strip**: no telemetry-tier/agent-feedback/observability pure functions or
  constants are ported; `clientRpcPermissions.CLIENT_GUARDED_RPC_SCOPES` omits the 3 stripped
  wire methods (`server.checkOtlpEndpoint`, `server.setTelemetryTier`,
  `agentFeedback.answerRequest`), records them in `strippedTable`, and the Blood test asserts
  they are absent from the guarded table and listed in `stripped_methods()`.
- **Slice 4/5 RPC/schema strip**: `rpc_definitions.blood` omits the 4 telemetry RPC methods from
  `RPC_DEFINITIONS` and lists them in `STRIPPED_RPC_METHODS` with reasons; the generator fails if
  a kept RPC root references a stripped schema or the strip list names an unknown method. The
  generator excludes the 14 target-module stripped schemas above plus the 6 `agentFeedback`
  schemas (`AgentFeedbackAnswerInput`, `AgentFeedbackKind`, `AgentFeedbackPreview`,
  `AgentFeedbackRequestError`, `AgentFeedbackRequestStatus`, `AgentFeedbackTrace`) from registry
  closure (20 stripped schemas total). Mixed-field additions (beyond the slice-2 list):
  `desktopBootstrap.DesktopBackendBootstrap` (`otlpTracesUrl`, `otlpMetricsUrl`, `otlpLogsUrl`,
  `desktopTelemetryFd`, `desktopTelemetryControlFd`),
  `server.ServerConfigSettingsUpdatedPayload` (`telemetry`, `relayTracingAllowed`), and
  `server.ServerObservability` (14 OTLP/relay/telemetry fields). Nested `STRIPPED_PATHS`:
  `server.ServerConfigStreamSettingsPatchedEvent.payload.{telemetry,relayTracingAllowed}` and
  `server.CompactServerConfig.settings.{agentFeedback,telemetryTier,telemetryTierUpdatedAt,observability}`.
  The generator's fixture model strip is AST-guided across nested named schemas and these paths,
  and the RPC tests assert stripped methods/fields are absent from definitions, descriptors, and
  vectors. `orchestration_v2_parity.json.stripped.schemaStripped` now lists all 14 stripped schema
  names and its test asserts that count.
- **Persistence slice strip**: migrations 108 (`AgentFeedback`) and 121
  (`AgentFeedbackErrorCode`) remain in the manifest and history for compatibility but have no
  steps; the `agent_feedback` table is absent from the Blood schema and excluded from L5 schema
  parity.

**Kept** (not stripped): local-only diagnostics — `server.getTraceDiagnostics`,
`server.getProcessDiagnostics`, `server.getHostResources`, `server.getProcessResourceHistory`,
and the resource-telemetry diagnostics methods (`server.getResourceTelemetryHistory`,
`server.retryResourceTelemetry`, `subscribeResourceTelemetry`, backed by
`resourceTelemetry.ts` for the CPU/memory/process diagnostics view) — plus the triage
self-improvement workflow (`server.prepareTriage`) and provider usage/limits views
(`server.getUsageSummary`, `server.refreshUsageRates`, `server.getProviderRuntimeModeLimits`).
The generator fails if the strip list names a method that disappears upstream, and the Blood
test asserts each stripped wire is absent from `WS_METHODS` and does not parse.

## agnogad parity harness (`parity/acp_unnamed`, `parity/agent_tools`, `parity/cli_args`, `parity/managed_policy`, `parity/markdown_frontmatter`, `parity/orchestration_v2`, `parity/orchestration_v2_cjk_search`, `parity/orchestration_v2_core`, `parity/orchestration_v2_notification_mailbox`, `parity/orchestration_v2_position_input`, `parity/orchestration_v2_was_cut_owing_output`, `parity/persistence_migrations`, `parity/rpc_definitions`, `parity/scheduled_task`)

Fourteen pure units are verified with agnogad/blood-anything's `json-function` gate against the
original TS oracle. Each unit is a scoped directory (agnogad's recording provenance hashes the
cwd, so keep each isolated):

```sh
export PATH="$HOME/.blood/toolchains/v0.0.30:$PATH"
AG=~/.capy/work/tcod2/agnogad-blood-anything/target/release/blood-anything

cd blood/parity/acp_unnamed
$AG gate acp_unnamed --json  # PASS: 42/42 replay, 16/16 held-out differential
$AG drift acp_unnamed        # OK: 42/42 recorded cases unchanged
$AG canary acp_unnamed       # 42/42 accepted; altered outputs/exits rejected
$AG fuzz acp_unnamed --iterations 30 --seed 42   # 30/30 matched

cd blood/parity/agent_tools
$AG gate agent_tools --json  # PASS: 143/143 replay, 16/16 held-out differential
$AG drift agent_tools        # OK: 143/143 recorded cases unchanged
$AG canary agent_tools       # 143/143 accepted; altered outputs/exits rejected
$AG fuzz agent_tools --iterations 30 --seed 42   # 30/30 matched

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

cd blood/parity/markdown_frontmatter
$AG gate markdown_frontmatter --json  # PASS: 38/38 replay, 16/16 held-out differential
$AG drift markdown_frontmatter        # OK: 38/38 recorded cases unchanged
$AG canary markdown_frontmatter       # 38/38 accepted; altered outputs/exits rejected
$AG fuzz markdown_frontmatter --iterations 30 --seed 42   # 30/30 matched

cd blood/parity/orchestration_v2
$AG gate orchestration_v2 --json # PASS: 172/172 replay, 16/16 held-out differential
$AG drift orchestration_v2       # OK: 172/172 recorded cases unchanged
$AG canary orchestration_v2      # 172/172 accepted; altered outputs/exits rejected
$AG fuzz orchestration_v2 --iterations 30 --seed 42   # 30/30 matched

cd blood/parity/orchestration_v2_cjk_search
$AG gate orchestration_v2_cjk_search --json # PASS: 40/40 replay, 16/16 held-out differential
$AG drift orchestration_v2_cjk_search       # OK: 40/40 recorded cases unchanged
$AG canary orchestration_v2_cjk_search      # 40/40 accepted; altered outputs/exits rejected
$AG fuzz orchestration_v2_cjk_search --iterations 30 --seed 42   # 30/30 matched

cd blood/parity/orchestration_v2_core
$AG gate orchestration_v2_core --json # PASS: 54/54 replay, 16/16 held-out differential
$AG drift orchestration_v2_core       # OK: 54/54 recorded cases unchanged
$AG canary orchestration_v2_core      # 54/54 accepted; altered outputs/exits rejected
$AG fuzz orchestration_v2_core --iterations 30 --seed 42   # 30/30 matched

cd blood/parity/orchestration_v2_notification_mailbox
$AG gate orchestration_v2_notification_mailbox --json # PASS: 66/66 replay, 16/16 held-out differential
$AG drift orchestration_v2_notification_mailbox       # OK: 66/66 recorded cases unchanged
$AG canary orchestration_v2_notification_mailbox      # 66/66 accepted; altered outputs/exits rejected
$AG fuzz orchestration_v2_notification_mailbox --iterations 30 --seed 42   # 30/30 matched

cd blood/parity/orchestration_v2_was_cut_owing_output
$AG gate orchestration_v2_was_cut_owing_output --json # PASS: 73/73 replay, 16/16 held-out differential
$AG drift orchestration_v2_was_cut_owing_output       # OK: 73/73 recorded cases unchanged
$AG canary orchestration_v2_was_cut_owing_output      # 73/73 accepted; altered outputs/exits rejected
$AG fuzz orchestration_v2_was_cut_owing_output --iterations 30 --seed 42   # 30/30 matched

cd blood/parity/rpc_definitions
$AG gate rpc_definitions --json  # PASS: 335/335 replay, 16/16 held-out differential
$AG drift rpc_definitions        # OK: 335/335 recorded cases unchanged
$AG canary rpc_definitions       # 335/335 accepted; altered outputs/exits rejected
$AG fuzz rpc_definitions --iterations 30 --seed 42   # 30/30 matched

cd blood/parity/persistence_migrations
$AG gate persistence_migrations --json # PASS: 41/41 replay, 16/16 held-out differential
$AG drift persistence_migrations       # OK: 41/41 recorded cases unchanged
$AG canary persistence_migrations      # 41/41 accepted; altered outputs/exits rejected
$AG fuzz persistence_migrations --iterations 30 --seed 42   # 30/30 matched

cd blood/parity/scheduled_task
$AG gate scheduled_task --json  # PASS: 112/112 replay, 16/16 held-out differential
$AG drift scheduled_task        # OK: 112/112 recorded cases unchanged
$AG canary scheduled_task       # 112/112 accepted; altered outputs/exits rejected
$AG fuzz scheduled_task --iterations 30 --seed 42   # 30/30 matched
cd blood/parity/orchestration_v2_position_input
$AG gate orchestration_v2_position_input --json # PASS: 109/109 replay, 16/16 held-out differential
$AG drift orchestration_v2_position_input       # OK: 109/109 recorded cases unchanged
$AG canary orchestration_v2_position_input      # 109/109 accepted; altered outputs/exits rejected
$AG fuzz orchestration_v2_position_input --iterations 30 --seed 42   # 30/30 matched

```

- **`acp_unnamed`**: `acpUnnamedTextEndsInsideCode` from `packages/provider-acp/src/server/adapter.ts`
  (ACP slice 3), pinned to Blood 0.0.30; 42 cases (26 manual + 16 generated edge cases) covering
  backtick/tilde fences, longer/shorter/wrong-char/mistyped closes, inline single/double/mismatched
  ticks, escaped backtick/backslash, blank-line and NBSP reset, indented fences/closes, CRLF and
  trailing inline state, plus V8 `TypeError` envelopes for non-string/missing args. Gate PASS,
  drift 42/42, canary 42/42 accepted and altered outputs/exits rejected.
- **`agent_tools`**: the default function is `suggestMcpServerName` from `agentTools.ts`; the
  port also dispatches `isSuggestedMcpServerName`, `mcpServerTransportSummary`, and
  `mcpServerVariableRecord` for manual cases (all 4 pure functions covered). 143 cases = 20
  generated edge cases + 123 manual cases (`manual_cases.jsonl`) covering name normalization
  (Unicode, Turkish `İ`, leading digits, trailing dashes, 48-char truncation, reserved names,
  numbered suffixes incl. double-digit and JS `Number` rounding), `Set`/`Map` `taken`
  membership, V8 `TypeError` envelopes for non-string names and non-Set `taken`, transport
  summaries (`stdio`/`http`, join coercion, missing args), and variable records (redacted
  empty values dropped, duplicate keys, key coercion, non-iterable inputs). `recorded-from.json`
  records the 143-case digest and 2-file source fingerprint (`agent_tools.mts` +
  `manual_cases.jsonl`).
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
- **`markdown_frontmatter`**: the default function is `maskMarkdownFrontmatter` from
  `markdownFrontmatter.ts`; 38 cases = 16 generated edge cases + 22 manual cases covering YAML
  frontmatter variants (LF/CRLF/lone-CR, BOM, dots closing fence, trailing spaces, unclosed/
  indented/four-dash openings, empty and blank-line blocks, EOF closing, unicode/emoji values,
  two blocks, setext-looking text, leading text). `markdown_frontmatter.mts` is the exact TS
  source snapshot; `src/port.blood` mirrors `blood/packages/shared/src/markdown_frontmatter.blood`
  with the same JS `TypeError` envelopes for non-string arguments.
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
- **`orchestration_v2_cjk_search`**: `cjkSearchPairs` from `messageSearchIndex.ts`; 40 manual
  cases (`manual_cases.jsonl`) covering ASCII/empty, single and repeated Han runs, dedup,
  compatibility ideographs, Ext-A, decomposed Hangul/kana NFC composition, prolonged marks,
  halfwidth kana, punctuation/newline splits, surrogate/Ext-B non-letters and range boundaries.
  The port mirrors JS `String()` coercion and `MAY_HOLD_CJK`/`text.normalize` TypeError behavior
  for non-string protocol arguments (`$undefined`, `$num`, `$set`, `$bytes`, arrays, objects,
  markers). `recorded-from.json` records the 40-case digest and 2-file source fingerprint
  (`orchestration_v2_cjk_search.mts` + `manual_cases.jsonl`).
- **`orchestration_v2_core`**: default function `isSnoozed` from `ProjectionStore.ts`; the
  port also dispatches `threadHasQueuedTurnStart`, `isAutoSettlementCandidate`, and
  `lanesForEffects` (EffectOutbox.ts) for manual cases. 54 cases = 17 generated edge cases +
  37 manual cases (`manual_cases.jsonl`) covering snooze/guest/background-task/PR-watch/queued-turn
  branches, settlement candidates, delegated threads, and effect lanes including unknown types
  (`{"$undefined":true}` marker). The default function implements JS property-read/`TypeError`
  and `ToNumber` coercion for the held-out differential value pool (null thread → V8
  `Cannot read properties of null (reading 'snoozedUntil')`, primitives/arrays/markers → `false`,
  `$num` NaN/±Infinity, string/bool/array/object `nowMs` coercion). `recorded-from.json` records
  the 54-case digest and source-tree fingerprint (verified by `gate` and `drift`).
- **`orchestration_v2_notification_mailbox`**: `delegatedCompletionText` from
  `NotificationMailbox.ts`; 66 cases = 13 generated edge cases + 53 manual cases
  (`manual_cases.jsonl`) covering single/multiple/empty task ids, escaping, unicode and
  surrogate pairs, non-string entries, array-like objects, and protocol markers (`$undefined`,
  `$num`, `$bigint`, `$utf16`, `$map`/`$set`, `$bytes`/`$buffer`/`$typed`, `$date`/`$regexp`,
  `$object`). The port reproduces JS `JSON.stringify` (key enumeration order, marker decoding,
  BigInt `TypeError`) and V8 `Cannot read properties of null/undefined (reading 'length')`
  errors. `recorded-from.json` records the 66-case digest and 2-file source fingerprint
  (`orchestration_v2_notification_mailbox.mts` + `manual_cases.jsonl`; verified by `gate` and
  `drift`).
- **`orchestration_v2_was_cut_owing_output`**: `wasCutOwingOutput` from `runOutput.ts`;
  73 cases = 13 generated edge cases + 60 manual cases (`manual_cases.jsonl`) covering cancelled
  runs with/without output schema and output, every other run status, `$undefined` markers,
  `$object` wrappers, protocol-marker args (`$num`, `$bigint`, `$utf16`, `$map`, `$set`, `$date`,
  `$regexp`, `$bytes`/`$buffer`/`$typed`), and V8 `Cannot read properties of null/undefined
  (reading 'status')` TypeErrors. `recorded-from.json` records the 73-case digest and 2-file
  source fingerprint (`orchestration_v2_was_cut_owing_output.mts` + `manual_cases.jsonl`).
- **`persistence_migrations`**: `reconciledV2PreviewHistory` from
  `reconcileV2PreviewMigration.ts`; 41 cases = 13 generated edge cases + 28 manual cases
  (`manual_cases.jsonl`) covering preview 53/54/cleanup histories, invalid combinations,
  pre-V2 rows with preserved extra fields, string ids, missing/extra arguments, non-array args,
  and JS `TypeError`/marker semantics (`$undefined`, `$bytes`). `recorded-from.json` records the
  case digest and source-tree fingerprint (verified by `gate` and `drift`).
- **`scheduled_task`**: the default function is `scheduledTaskThreadMode` from
  `scheduledTask.ts`; the port also dispatches `scheduledTaskEffectiveSendMode`,
  `reportedScheduledRunStatus`, `isWebhookDedupeTemplate`, and
  `scheduledTaskEffectiveIntervalMs` for manual cases (all 5 pure functions covered). 112 cases
  = 17 generated edge cases + 95 manual cases (`manual_cases.jsonl`) covering thread-mode
  fallbacks and raw `??` values, send-mode gating, reported run status (`queued`/`running`
  precedence, strict `=== true`), webhook dedupe templates (placeholders, trim/whitespace
  edges, stray braces, non-string V8 `TypeError`s), and interval clamping with JS `Math.max`
  coercion (`$num` NaN/Infinity, strings, arrays, null, missing arg). `recorded-from.json`
  records the 112-case digest and 2-file source fingerprint (`scheduled_task.mts` +
  `manual_cases.jsonl`).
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
- **`orchestration_v2_position_input`**: `positionInput` from `TurnItemPositionStore.ts`;
  109 cases = 20 generated edge cases + 89 manual cases (`manual_cases.jsonl`) covering the four
  `newest_run` news types with `runId: null` / non-null / missing / `$undefined`, `nodeId` null /
  missing / `$undefined` / number / empty string, `keepExisting` statuses, `runOrdinal` missing /
  `$undefined` / null / numbers / string, `moveToEnd` missing / null / markers, non-object and
  marker items, `$object` wrappers, and V8 `Cannot read properties of null/undefined (reading
  'threadId')` TypeErrors. The port mirrors the driver's marker round trip (`$undefined`, `$bytes`)
  and JS `JSON.stringify` number formatting for pass-through values. `recorded-from.json` records
  the 109-case digest and 2-file source fingerprint (`orchestration_v2_position_input.mts` +
  `manual_cases.jsonl`).
- Each unit pins its toolchain (`0.0.28`; `orchestration_v2_cjk_search` pins `0.0.30`, and
  `orchestration_v2_position_input` pins `0.0.30`, verified on both). See
  `parity/agent_tools/blood/agent_tools/REPORT.md`,
  `parity/cli_args/blood/cli_args/REPORT.md`,
  `parity/managed_policy/blood/managed_policy/REPORT.md`,
  `parity/markdown_frontmatter/blood/markdown_frontmatter/REPORT.md`,
  `parity/orchestration_v2/blood/orchestration_v2/REPORT.md`,
  `parity/orchestration_v2_cjk_search/blood/orchestration_v2_cjk_search/REPORT.md`,
  `parity/orchestration_v2_core/blood/orchestration_v2_core/REPORT.md`,
  `parity/orchestration_v2_notification_mailbox/blood/orchestration_v2_notification_mailbox/REPORT.md`,
  `parity/orchestration_v2_position_input/blood/orchestration_v2_position_input/REPORT.md`,
  `parity/orchestration_v2_was_cut_owing_output/blood/orchestration_v2_was_cut_owing_output/REPORT.md`,
  `parity/persistence_migrations/blood/persistence_migrations/REPORT.md`,
  `parity/rpc_definitions/blood/rpc_definitions/REPORT.md`, and
  `parity/scheduled_task/blood/scheduled_task/REPORT.md` for the latest scorecards.

## Compiler 0.0.28 → 0.0.30

The workspace moved from 0.0.28 to 0.0.30 (forward pin: zrowui needs 0.0.29+, blood-native needs
0.0.30, blood-web `dev` pins 0.0.30). 0.0.30 is a point release with zero public `std`/`pkg` API
changes versus 0.0.29; the 0.0.29 changes apply.

- **Pin + lock**: `workspace.blood` sets `toolchain: "0.0.30"`; `blood pkg update` refreshed 18
  lock entries — the `.Blood` deps (`ansi`, `brotli`, `bsqlite`, `cbor` new, `crypto`, `html`,
  `http`, `md`, `motion`, `regex`, `schedule`, `tls`, `tls.io`) moved to `refs/tags/v0.0.30`
  (`c28f09053cb2`), and the `.Git` blood-web deps (`sync`, `web`, `web.auth`, `web.http`,
  `web.runtime`) moved from `9c1cdb0d2d75` to `902671ab369f` (the blood-web commit that bumps its
  toolchain to 0.0.30; it includes the `web.auth.verify_password` `crypto.Error.InvalidKey` match
  arm from #157 and the new `cbor` dep).
- **Rewrites**: `blood rewrite --to 0.0.30 --from 0.0.28` previewed 0 file edits and 12 advisory
  notes (the 103 `.Rename` / 262 `.Note` rules in `to-0.0.29.blood` target std/pkg symbols not used
  by the port; `to-0.0.30.blood` has no rules).
- **Code fixes**: `packages/ws/src/live.blood` `WsExchange.on_upgrade` now matches
  `http.Duplex.from_detached`'s `Result<Duplex, DetachedConn>` and returns the detached connection
  (`Option.Some(back)`) on `.Err` so the dispatcher closes it. `client-runtime`
  `live_connection.blood`'s `http.FetchError` match already had a wildcard (the removed
  `UnsupportedAddress` arm was not referenced). `std.sys.Poller` is move-only in 0.0.29 but the
  `ws` event loop already borrows it through `mut` parameters. No `crypto.awslc` dependency exists
  in this workspace, so the new `caps: [.Random]` requirement does not apply here. In
  `apps/web/ui/thread_view.blood`, each home thread-card metadata segment is wrapped in its own
  inline `span` because blood-web 0.0.30 coalesces adjacent `View.text` calls into one DOM text
  node; this keeps the rendered DOM/a11y tree and `web/home` golden byte-identical without
  touching `parity/`.
- **blood-web dev patch**: `patches/blood-web-dev.patch` rebased onto `902671ab369f`
  (`Config.contract_files: Vec<str> = []` with fullstack-todo fallback, generic `/__bw_dev/wasm`
  route, `examples/t3web-dev` member) and `tools/apply-blood-web-patch.mjs` updated; the patch
  applies cleanly and `t3web.dev.main` builds on 0.0.30.
- **0.0.30 compiler requirements**: non-Windows AArch64 needs Clang 18+ / Apple Clang 17+; stricter
  lent-local ownership rule; `OLDEST_CHECKOUT_PIN` raised to 0.0.30 (older manifests need
  `BLOOD_TOOLCHAIN=local`).
- **Verification**: `blood check --all-errors` ok; `blood lint` reports only pre-existing
  warnings/advice across the workspace (0 errors; lint is not a gate); `blood test` **521/521**
  on the bump branch before merging in-flight work
  (0.0.28 baseline 521/521) and **657/657** after merging `origin/blood` (TCOD-26 provider-core
  slice 2, TCOD-30 C1 web slice 2); web `build.sh` ok; `apps/web/scripts/smoke.mjs` 100/100;
  `parity/ui/scripts/capture-goldens.mjs --check` (web/home, web/ui-kit),
  `apps/web/scripts/capture-shell-goldens.mjs --check` (8 shell/timeline goldens),
  `parity/ui/scripts/validate-ui-ledgers.mjs` (12,909 checks, 10 goldens),
  `apps/web/scripts/check-client-sync.mjs`, and `parity/scripts/verify-goldens.mjs` (8,152 checks)
  all pass with the new pin.
- **blood-p2p on 0.0.30 (scratch check, not a workspace member)**: with `.Random` added to
  `crypto.awslc` `Dep` caps and the package caps ceiling in 5 packages (`p2p_verify`, `p2p_probe`,
  `p2p_io`, `p2p_relay_srv`, `p2p_ffi`), blood-p2p @ `86eaf735` checks on 0.0.30 and
  `blood build p2p_ffi.main --staticlib --release` succeeds (`libblood_p2p.a` 7.16 MB, 42 `bp_*`
  symbols). Upstream blood-p2p's pinned `package.blood` files still declare `caps: []` for
  `crypto.awslc`, so TCOD-29's `blood/packages/p2p` will need that caps update when it moves to
  0.0.30.
- **C1 web slice 3 (composer) on 0.0.30**: the real thread composer landed on top of the bumped
  toolchain: markdown-aware editing with format toolbar + preview, @/#/$/: trigger menus (files,
  threads, projects, PRs, models, slash commands, skills), attachments from picker/paste/drop with
  image thumbnails and attachment JSON dispatch, model/permissions/Plan-Default/Steer-Queue pickers,
  queued-message strip (send now/edit/remove), Stop, and localStorage drafts/history/stash/prefs.
  Mock backend adds `/rpc/mock.composerCatalog` plus runtime-mode/interaction-mode/model-selection
  commands and run/stop/`/clear`/`/compact`/`/goal` dispatch handling. Verification after merging
  `origin/blood` (05ad8a2f): `blood check --all-errors` ok; `blood test` **727/727**; web
  `build.sh` ok; `apps/web/scripts/smoke.mjs` 157/157; `capture-goldens.mjs --check` (web/home,
  web/ui-kit) and `capture-shell-goldens.mjs --check` (15 shell/timeline/composer goldens);
  `validate-ui-ledgers.mjs` (12,991 checks, 17 web feature cells partial). See
  `apps/web/README.md`.
- **C1 web slice 4 (interactive + live timeline)**: SSE turn-item deltas (`event` + `text-delta`
  stream items) fold into the cached projection and patch rows incrementally with offset-mismatch
  resync; pending approval rows render approve/session-allow/decline actions that dispatch
  `runtime-request.respond` optimistically and roll back on error; Stop drives Stopping ->
  Unresponsive -> Force stop (`orchestration.forceStopThread`); plan rows offer copy/download, todo
  rows show progress + active step, and subagent rows link to a hidden child thread with a Parent
  thread link back. The mock backend adds `/rpc/orchestration.forceStopThread`, a 50 ms
  `http.Ticker` publishing live thread stream items to `/live`, a seeded showcase approval request
  (`req-item-showcase-10`), a hidden child thread (`thread-showcase-child`), and a stop/force-stop
  state machine (with the mock-only `stuck` message trigger for the unresponsive path). Verification
  after merging `origin/blood`: `blood check --all-errors` ok; `blood test` **740/740**; web
  `build.sh` ok; `apps/web/scripts/smoke.mjs` 174/174; `capture-goldens.mjs --check` (web/home,
  web/ui-kit) and `capture-shell-goldens.mjs --check` (18 shell/timeline/composer/live goldens, incl.
  new `web/approval-pending`, `web/streaming-deltas`, `web/stop-state`); `validate-ui-ledgers.mjs`
  (13,025 checks, 20 web goldens, 18 web feature cells partial); `parity/scripts/verify-goldens.mjs`.
  See `apps/web/README.md`.
- **Left as-is**: the ten standalone agnogad units under `blood/parity/*/blood/*/package.blood`
  still pin `toolchain: "0.0.28"` (outside the workspace members; run on their own 0.0.28
  toolchain), and `parity/ui/goldens/web/manifest.json` + `parity/ui/scripts/lib/web-golden.mjs`
  still record the 0.0.28 / `9c1cdb0d` capture provenance (goldens were not recaptured; rendered
  bytes unchanged).

## Compiler 0.0.27 → 0.0.28

The workspace was switched to 0.0.28 after the project adopted it for the web client. No Blood
source changes were needed: `blood check` and the workspace tests pass unchanged, and all eleven
agnogad gates pass on 0.0.28 (`blood 0.0.28 (#43475fb3)`, agent_tools 143/143, cli_args 29/29,
managed_policy 68/68, markdown_frontmatter 38/38, orchestration_v2 172/172,
orchestration_v2_core 54/54, orchestration_v2_notification_mailbox 66/66,
orchestration_v2_was_cut_owing_output 73/73, persistence_migrations 41/41, rpc_definitions
335/335, scheduled_task 112/112, each + 16/16 held-out differential). APIs used are stable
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
- The Effect Schema synthesizer cannot satisfy custom object/filter checks or a few string
  refinements: slice 5 has **18** synth failures (1916/1934 synthesized): the 7 preview-automation
  target checks, `RelayDeviceRegistrationRequest`, `RelayMintKeyReadinessRequest` (minLength 2),
  `CompactServerConfig` / `ServerConfigStreamCompactSnapshotEvent` (require `settings` or
  `sparseSettings`), `ThreadMetadataMcpUpdateInput` (rename/title pairing),
  `ResponseContextRecord` (citation range), the 3 `ipc` `Uint8Array` schemas (synth emits null
  instead of base64), the two UUID-v4 `ipc` notification schemas (synth emits nil UUID), and
  `OrchestrationV2LimitRecoveryUpdate` (already covered by curated `auto-resume`/`snooze`). All 18
  are covered by curated valid vectors so every kept target schema has at least one vector.
  `CompactServerConfig` inputs include the two stripped telemetry booleans
  (`otlpTracesEnabled`, `otlpMetricsEnabled`) only because upstream TS still requires them on
  decode; Blood descriptors and fixture `decoded`/`encoded`/`roundtrip` models strip them.
- The parity invalid golden `rpc.vcsCreateWorktree.rejects-git-hooks-path` names
  `VcsCreateWorktreeInput`, but the upstream test exercised the inline RPC payload
  `{...VcsCreateWorktreeInput.fields, path: Schema.Null}` (`rpc.ts`), which is not an exported
  target schema; `git.VcsCreateWorktreeInput` accepts that input. The generator records it in
  `schema_parity.json.skippedInvalidCases` (1 entry) instead of emitting a failing vector, and the
  parity test asserts that drift list so it cannot grow silently. `parity/` is untouched.
- `Schema.Uint8Array` is a `Declaration` whose `annotations.representation.id` is
  `effect/schema/Uint8Array` *and* which also carries `toCodecJson`; the generator must check the
  representation id before the generic JSON-codec declaration fallback. Its JSON codec is standard
  padded base64 (`A-Za-z0-9+/`, `=` padding, length multiple of 4, CR/LF ignored anywhere, spaces
  and tabs rejected, lenient trailing bits), and its decoded model is an object keyed `"0"`,
  `"1"`, … with byte numbers (empty bytes → `{}`).
- Effect `isUUID()` accepts nil/max UUIDs and versions 1–8 with variant 8/9/a/b, while
  `isUUID(4)` accepts only version 4 (nil/max rejected); slice 5 adds `STR_CHECK.UuidV4` for
  `ipc.DesktopThreadNotification*` and keeps generic `Uuid` for `assets.mcpAppDocumentId`.
- `BoundedJson` checks `JSON.stringify(payload).length <= 64000` (UTF-16 code units) and runs on
  both decode and encode; Blood uses `utf16_len(std.json.encode(v))`.
- `FcArray` (ForwardCompatibleArray) source-array checks (`isMaxLength`, serialized-length filter)
  live on the source array link, not the target array; the generator captures them in the
  transform param (`max_len`, `min_len`, `serialized_limit`) and Blood applies them before dropping
  undecodable items on decode and to the encoded array on encode, then applies target array checks
  (`UniqueContextIds`).
- Schema transform descriptors store `[target, source]` (the AST itself is the target, `link.to`
  is the source): `ClampMax` decodes source → clamps → target and encodes target → source;
  `FromJsonString` parses/stringifies; `RecordToSelections` maps record entries to
  `{id,value}` selections (target array decode trims ids) and back with `Obj.set` (last value wins,
  first key position); `SpeechBenchmark` normalizes scalar/object `secondsPer30s` and always
  encodes scalar `secondsPer30s` plus `cpuSecondsPer30s` when `cpu` is present;
  `SpeechBenchmarkTier` fills a missing tier from `acceleration`/`gpuDevices` and keeps an explicit
  tier; `DropOptional` rejects present values on decode and omits the field on encode.
- `IsoWithOffset` now also enforces that the parsed UTC instant stays in years 0000–9999
  (`scheduledTask.runAt` `9999-12-31T23:30-01:00` rolls into year 10000 and is rejected).
- Blood's JSON parser cannot preserve a lone UTF-16 surrogate escape (`"\ud800"` normalizes to
  U+FFFD in a UTF-8 `str`), so the TS-only invalid lone-surrogate vector for
  `ThreadMetadataMcpUpdateInput.clientRequestId` is not included; a valid paired-surrogate vector
  (`"a😀b"`) covers the `PairedSurrogates` acceptance path.
- Blood string literals interpolate `$name`; the generator's string-literal helper escapes `$` as
  `$$` so the `t3ProjectFile` schema's `$schema` field name survives in `schema_registry.blood`.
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
- **bsqlite 0.0.28**: expression indexes return `Error.Unsupported`; FTS5 trigram is
  unsupported (unicode61 contentless-delete works); `pragma_table_info` TVF, `json_group_array`,
  `INDEXED BY`, and `WITH` on DML are unsupported; `ON CONFLICT ... DO UPDATE` and correlated
  subqueries inside `CREATE TRIGGER` bodies are rejected (only `NEW`/`OLD` references are
  allowed); `PRAGMA foreign_key_list`/`PRAGMA query_only` are unsupported on read-only
  connections; `PRAGMA auto_vacuum` queries/writes, `PRAGMA incremental_vacuum`, `ATTACH`,
  `VACUUM INTO`, `PRAGMA temp_store = MEMORY`, `ANALYZE` and `PRAGMA main.locking_mode` are
  unsupported. Locks are per-process `fcntl`, so a second in-process connection is not refused.
  `sqlite_master.sql` is stored trimmed compared with `node:sqlite`, and SQLite
  normalizes declared column types to uppercase in `PRAGMA table_info`. See the persistence
  sections above for the generator rewrites, compatibility rewrites and test normalizations.
- Raw Blood string literals (`r#"..."#`) do **not** interpolate `$`; normal strings do (write
  `$$` for a literal dollar). The shared markdown regex tables embed `$`-containing PCRE patterns
  as raw strings.
- Blood `str` is valid UTF-8 and cannot hold lone UTF-16 surrogates, so JS behavior that slices
  through a surrogate pair differs; the shared fixture generator excludes three
  `terminal_output` cases whose cut splits a surrogate, and `htmlRenderFileName`/filename slicing
  drops a partially cut astral scalar instead of keeping a lone surrogate.
- Blood `std.f64.round` rounds ties away from zero, while JS `Math.round` rounds ties toward
  +infinity; `htmlRender` uses `std.f64.floor(x + 0.5)` for JS `Math.round` behavior. JS
  `trim`/whitespace and `Math.ceil`/`Math.min`/`Math.max` are otherwise matched with the shared
  text helpers.
- Blood's `pkg/regex` PCRE engine supports the Unicode property escapes, lookaheads, and
  lookbehinds needed by the markdown helpers; rewrite a JS final `$` anchor to `\z` (PCRE `$`
  also matches before a trailing newline) and keep raw-string delimiters wide enough for
  patterns containing `"` (e.g. `r##"...\"...\"..."##`). Test regex-bearing helpers against
  TS fixtures; all 622 link and 213 stream-block cases match byte-for-byte.
- Blood `let` bindings are mutable without a `mut` keyword; `let mut x` is a parse error. Method
  receivers that mutate use `fn T.method(mut x: T)` (not `mut self`), and read parameters cannot
  be returned/moved without `.clone()`.
- The shared markdown fixture generator reads `effect` from the repo root; `node
  blood/packages/shared/fixtures/generate.mts` works from `t3code` when
  `node_modules/effect` resolves (workspace install or a symlink to `packages/shared/node_modules/effect`).
