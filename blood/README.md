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
```

`parity/` is intentionally outside `packages/*` so the agnogad unit's standalone package
(`parity/cli_args/blood/cli_args/`) is not compiled as part of the contracts workspace. `parity/`
inside `blood/` is distinct from the repo-root `parity/` golden corpus.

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
  `contracts.json_value` and `contracts.utf8`; `src/rpc.blood` and `src/orchestration_v2.blood`
  are generated from the TS method tables.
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

Not ported in this slice (remaining in `packages/contracts`, 91 files / ~38.5k lines):
the rest of `rpc.ts` (`Rpc.make` payload/success/error definitions, `WsRpcGroup`, middleware),
the rest of `orchestrationV2.ts` (command/event/projection/turn-item schemas), and the other
~85 contract schema files. Type-level TS machinery (`ShellWirePolicy`/`ShellFieldPolicy`
exhaustiveness, `ForwardCompatible*` generic schema types, `Schema.brand` type branding) is
replaced by typed Blood enums/structs plus JSON-level validators.

## Fixtures

All fixtures are generated from the real TS implementation by
`packages/contracts/fixtures/generate.mts` (Node 26 runs `.mts` directly; `npx tsx` also works):

```sh
# `effect@4.2.2` must resolve from the repo root, e.g. from a workspace install:
corepack pnpm install --filter @t3tools/contracts...
node blood/packages/contracts/fixtures/generate.mts
```

The script imports the actual TS contracts (`baseSchemas.ts`, `canonicalDigest.ts`,
`orchestrationV2IdTable.ts`, `orchestrationV2ShellWire.ts`, `rpc.ts`, `orchestrationV2.ts`) and
writes:

| File | Contents |
| --- | --- |
| `base_schemas.json` | 221 vectors across 15 schema groups (decode/encode valid vectors + invalid-input reason codes), 402 vectors across 31 branded-ID groups, and 51 ForwardCompatible vectors (optional 6, nullable 4, omittedWhenNull 5, array 4 + 3 invalid, union 5 + 8 invalid, unionArray 4 + 5 invalid, hasUnknownUnionTag 7) |
| `canonical_digest.json` | 13 canonical JSON + FNV digest vectors (unicode key order, string escapes, JS number formatting incl. `1e400` → `null`) |
| `orchestration_v2_id_table.json` | 6 encode/decode/roundtrip cases (top-level, keyed, no-records, merged/repeated ids, empty) + 1 out-of-range invalid case |
| `orchestration_v2_shell_wire.json` | Policy tables + 20 shell wire cases (HTTP snapshot full/minimal/flags/PRs/empty/archived, archived snapshot, thread family, older-settled page, 6 stream item kinds) |
| `method_tables.json` | Exact key/variant/wire rows for the 258 kept `WS_METHODS`, the 4 `strippedWsMethods` (with reason), all 23 `ORCHESTRATION_V2_WS_METHODS`, and counts (incl. `upstreamWsMethods: 262`) |

It also regenerates `src/rpc.blood` and `src/orchestration_v2.blood` so upstream method-table
changes are picked up by re-running the generator. Fixtures are committed; re-run the generator
when the TS source changes and commit the diff. The Blood tests fail if fixtures and port drift.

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

## Running checks

```sh
export PATH="$HOME/.blood/toolchains/v0.0.28:$PATH"
cd blood
blood check
blood test
```

`blood test` runs 12 tests in `packages/contracts`: base schema vectors, branded IDs, typed
branded ID structs, ForwardCompatible codecs, canonical JSON/digest vectors, JS number formatting,
id table encode/decode/roundtrip, id table invalid vectors, method table parity (both tables,
including the telemetry strip list), shell wire policy parity, and shell wire
encode/decode/roundtrip vectors.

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
  `ServerReportClientErrorInput` (crash reports), `environment.ts` `telemetryTiers`
  capability, and the agent-feedback preview/trace fields in `orchestrationV2.ts` (none of
  those schemas are in this slice's port).

**Kept** (not stripped): local-only diagnostics — `server.getTraceDiagnostics`,
`server.getProcessDiagnostics`, `server.getHostResources`, `server.getProcessResourceHistory`,
and the resource-telemetry diagnostics methods (`server.getResourceTelemetryHistory`,
`server.retryResourceTelemetry`, `subscribeResourceTelemetry`, backed by
`resourceTelemetry.ts` for the CPU/memory/process diagnostics view) — plus the triage
self-improvement workflow (`server.prepareTriage`) and provider usage/limits views
(`server.getUsageSummary`, `server.refreshUsageRates`, `server.getProviderRuntimeModeLimits`).
The generator fails if the strip list names a method that disappears upstream, and the Blood
test asserts each stripped wire is absent from `WS_METHODS` and does not parse.

## agnogad parity harness (`parity/cli_args`)

One pure unit — `trimUnescapedCliArgEdges` from `baseSchemas.ts` — is verified with
agnogad/blood-anything's `json-function` gate against the original TS oracle. The unit is a
scoped directory (agnogad's recording provenance hashes the cwd, so keep it isolated):

```sh
export PATH="$HOME/.blood/toolchains/v0.0.28:$PATH"
AG=~/.capy/work/tcod2/agnogad-blood-anything/target/release/blood-anything
cd blood/parity/cli_args
$AG gate cli_args --json     # PASS: 29/29 replay, 16/16 held-out differential
$AG drift cli_args           # OK: recording matches source snapshot
$AG canary cli_args          # 29/29 accepted; altered outputs/exits rejected
$AG fuzz cli_args --iterations 30 --seed 42   # 30/30 matched
```

`cli_args.mts` is the original source snapshot; `manual_cases.jsonl` adds whitespace and
trailing-backslash edge cases on both sides of each branch (merged with agnogad's generated
edge cases during `record`). The unit pins `toolchain: "0.0.28"`. See
`parity/cli_args/blood/cli_args/REPORT.md` for the latest scorecard.

## Compiler 0.0.27 → 0.0.28

The workspace was switched to 0.0.28 after the project adopted it for the web client. No Blood
source changes were needed: `blood check` and all 12 tests pass unchanged, and the agnogad gate
passes on 0.0.28 (`blood 0.0.28 (#43475fb3)`, 29/29 + 16/16 differential). APIs used are stable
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
