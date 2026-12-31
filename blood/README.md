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
  parity/
    cli_args/                  agnogad blood-anything parity unit (not a workspace member)
    managed_policy/            agnogad blood-anything parity unit (not a workspace member)
```

`parity/` is intentionally outside `packages/*` so the agnogad units' standalone packages
(`parity/cli_args/blood/cli_args/`, `parity/managed_policy/blood/managed_policy/`) are not
compiled as part of the contracts workspace. `parity/` inside `blood/` is distinct from the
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
| `src/orchestrationV2.ts` (5,596 lines; method table only) | `src/orchestration_v2.blood` (generated) | `OrchestrationV2WsMethod` enum, `wire_name`, `parse`, `ORCHESTRATION_V2_WS_METHODS` array — all 23 entries |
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
| Effect Schema ASTs for the tier-2 modules | `src/schema_registry.blood` (generated) + `src/schema_runtime.blood` | 313 descriptors: 256 kept target schemas + 3 extra roots (`git.GitPreparePullRequestThreadInput`, `git.GitRunStackedActionInput`, `peerLink.PeerLinkLinkPairingInput`) + 54 external closure schemas. `schema_runtime` is a generic JSON-level codec interpreter (`decode_named`, `encode_named`, `decode`, `encode`, `same_json_value`, `json_equal`, `js_trim`, `parse_date_time_utc`, `matches_pattern`, `utf16_len`, `descriptor_struct_fields`) with `CodecError` reasons, structs, records, arrays, unions, optional/default transforms, and the custom transforms used by the ported modules (model selection, provider env vars, chat attachments, read-aloud mapping, legacy writing style, binary-path fallback, hidden thread tags, duration-from-millis, sparse settings envelopes, defects) |

Slices 1–2 cover 17 of the 115 TS files in `packages/contracts/src` (the remaining ~98 files are other
contract schema modules and `*.test.ts` specs). Type-level TS machinery (`ShellWirePolicy`/
`ShellFieldPolicy` exhaustiveness, `ForwardCompatible*` generic schema types, `Schema.brand` type
branding) is replaced by typed Blood enums/structs plus JSON-level validators/descriptors.

### Slice 2 pure-function scope and model conventions

`fixtures/pure_functions.json` records **600** cases across 10 modules (auth 77, providerInstance 19,
providerRuntime 12, usage 0 constants-only, environment 20, keybindings 0 constants-only,
providerPolicy 20, managedPolicy 204, settings 227, clientRpcPermissions 21 + table/stripped
constants). `provider.ts` and `providerUsageLimits.ts` have no pure exports and are covered by
schema descriptors/vectors only.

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
- **Telemetry pure symbols**: telemetry-tier/agent-feedback/observability functions and constants
  are stripped rather than ported.

## Fixtures

All fixtures are generated from the real TS implementation by
`packages/contracts/fixtures/generate.mts`, which imports
`packages/contracts/fixtures/generate_schemas.mts` for slice 2 (Node 26 runs `.mts` directly;
`npx tsx` also works). `generate_schemas.mts` can also be run on its own:

```sh
# `effect@4.2.2` must resolve from the repo root, e.g. from a workspace install:
corepack pnpm install --filter @t3tools/contracts...
node blood/packages/contracts/fixtures/generate.mts
```

The scripts import the actual TS contracts (`baseSchemas.ts`, `canonicalDigest.ts`,
`orchestrationV2IdTable.ts`, `orchestrationV2ShellWire.ts`, `rpc.ts`, `orchestrationV2.ts`, and
the 11 slice-2 modules with their real Effect Schema ASTs) and write:

| File | Contents |
| --- | --- |
| `base_schemas.json` | 221 vectors across 15 schema groups (decode/encode valid vectors + invalid-input reason codes), 402 vectors across 31 branded-ID groups, and 51 ForwardCompatible vectors (optional 6, nullable 4, omittedWhenNull 5, array 4 + 3 invalid, union 5 + 8 invalid, unionArray 4 + 5 invalid, hasUnknownUnionTag 7) |
| `canonical_digest.json` | 13 canonical JSON + FNV digest vectors (unicode key order, string escapes, JS number formatting incl. `1e400` → `null`) |
| `orchestration_v2_id_table.json` | 6 encode/decode/roundtrip cases (top-level, keyed, no-records, merged/repeated ids, empty) + 1 out-of-range invalid case |
| `orchestration_v2_shell_wire.json` | Policy tables + 20 shell wire cases (HTTP snapshot full/minimal/flags/PRs/empty/archived, archived snapshot, thread family, older-settled page, 6 stream item kinds) |
| `method_tables.json` | Exact key/variant/wire rows for the 258 kept `WS_METHODS`, the 4 `strippedWsMethods` (with reason), all 23 `ORCHESTRATION_V2_WS_METHODS`, and counts (incl. `upstreamWsMethods: 262`) |
| `schema_vectors.json` | 299 valid vectors (256 synthesized one per kept target schema + 29 curated + 14 parity canonical cases) with `schema`, `name`, `input`, `decoded`, `encoded`, `roundtrip` JSON strings; 23 invalid inputs with schema/name/input/note. Every valid vector decodes, encodes, and re-decodes byte-for-byte in Blood; every invalid input is rejected. |
| `schema_parity.json` | Parity cross-check: catalog counts (256 target schemas, 3 stripped schemas, 259 exported target schemas), 256 target entries, 3 stripped entries, 8 mixed-field entries, 3 stripped WS method names; 14 canonical cases (with upstream `expectedEncoded`), 9 invalid cases, 7 `sessionGrantsScope` function vectors, 67 skipped out-of-scope case ids. |
| `pure_functions.json` | 10 modules, 600 cases + constants. Structure per module: `{constants: {...}, cases: [{fn, args, expected}]}`. |

`generate_schemas.mts` also regenerates `src/schema_registry.blood` (313 names / 313 descriptor
functions) from the real Effect Schema ASTs, so schema changes are picked up by re-running the
generator. Both generators are deterministic: running `node
blood/packages/contracts/fixtures/generate.mts` twice leaves the working tree byte-identical.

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
- **Parity canonical cases** compare `canonicalize_json(encode(decode(input)))` against
  `canonicalize_json(parse(expectedEncoded))`; the literal decoded/encoded bytes are also checked
  against the fixture. The parity catalog test asserts all 256 kept descriptors exist, all 3
  stripped descriptors are absent, every catalog mixed field is absent from its descriptor, and
  the four manually stripped `ServerSettingsUpdateResult` fields are absent.

## Running checks

```sh
export PATH="$HOME/.blood/toolchains/v0.0.28:$PATH"
cd blood
blood check
blood test
```

`blood test` runs **27** tests in `packages/contracts`: base schema vectors, branded IDs, typed
branded ID structs, ForwardCompatible codecs, canonical JSON/digest vectors, JS number formatting,
id table encode/decode/roundtrip, id table invalid vectors, method table parity (both tables,
including the telemetry strip list), shell wire policy parity, shell wire
encode/decode/roundtrip vectors, schema vectors decode/encode/roundtrip and invalid rejection,
parity catalog/canonical/invalid/function cross-checks, and pure-function/constants tests for
auth, providerInstance, providerRuntime, usage, environment, keybindings, providerPolicy,
managedPolicy, settings, and clientRpcPermissions.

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

**Kept** (not stripped): local-only diagnostics — `server.getTraceDiagnostics`,
`server.getProcessDiagnostics`, `server.getHostResources`, `server.getProcessResourceHistory`,
and the resource-telemetry diagnostics methods (`server.getResourceTelemetryHistory`,
`server.retryResourceTelemetry`, `subscribeResourceTelemetry`, backed by
`resourceTelemetry.ts` for the CPU/memory/process diagnostics view) — plus the triage
self-improvement workflow (`server.prepareTriage`) and provider usage/limits views
(`server.getUsageSummary`, `server.refreshUsageRates`, `server.getProviderRuntimeModeLimits`).
The generator fails if the strip list names a method that disappears upstream, and the Blood
test asserts each stripped wire is absent from `WS_METHODS` and does not parse.

## agnogad parity harness (`parity/cli_args`, `parity/managed_policy`)

Two pure units are verified with agnogad/blood-anything's `json-function` gate against the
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
- Each unit pins `toolchain: "0.0.28"`. See
  `parity/cli_args/blood/cli_args/REPORT.md` and
  `parity/managed_policy/blood/managed_policy/REPORT.md` for the latest scorecards.

## Compiler 0.0.27 → 0.0.28

The workspace was switched to 0.0.28 after the project adopted it for the web client. No Blood
source changes were needed: `blood check` and all 27 tests pass unchanged, and both agnogad gates
pass on 0.0.28 (`blood 0.0.28 (#43475fb3)`, cli_args 29/29 + 16/16 differential, managed_policy
68/68 + 16/16 differential). APIs used are stable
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
  protocol marker keys such as `$undefined` and `$num` (used in the `managed_policy` port).
