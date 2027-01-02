# provider-acp (Blood)

Blood 0.0.30 port of `@t3tools/provider-acp`. Additive under `blood/`; upstream TypeScript is
untouched. Package `name: "provider_acp"`, `caps: [.Fs, .Env]`,
`test_caps: [.Env, .Fs, .Process, .Scheduler]`, deps `contracts`, `shared`, `provider_core`,
`effect_acp`, `provider_testing` (replay contract checks), `regex` (`.Blood`).

Run from `blood/`:

```sh
export PATH="$HOME/.blood/toolchains/v0.0.30:$PATH"
blood check packages/provider-acp
blood test packages/provider-acp
```

## Slice 1 modules (pure/runtime model)

`runtime_model`, `session_config`, `stderr`, `elicitation_form`, `client_policy`, `tool_activity`,
`capabilities`, `native_logging`, `posix_process_tree`, `adapter_pure`, `client_terminals`,
`mcp_over_acp_bridge`, `shared_acp_process`, `session_runtime_pure`, `support` (see the
workspace `blood/README.md` ACP slice 3 section for the full source map). Slice 1 left the
Effect/process runtime, terminals spawner, shared process server and testing harness unported.

## Slice 2 modules (live runtime, terminals, shared process coordinator, harness)

| TS source | Blood module | Tests | Coverage |
| --- | --- | --- | --- |
| `server/AcpSessionRuntime.ts` (spawn + client + session lifecycle) | `src/acp_session_runtime.blood` | `src/acp_session_runtime_tests.blood` (13) | Live runtime over `std.sys` pipes: initialize negotiation (v1/v2 via `client_normalize`), eager auth + auth-required retry, `session/new`/`load`/`resume`/`fork`, load replay gate (idle timeout, replay updates quarantined, candidate config options), startup metadata buffer (cap 32) + flush, config option validation/writes (boolean/select/unlisted/custom models/resend), mode state + `session/set_mode`, model writes, prompts (v1 response; v2 response + idle `state_update`), cancel token → `session/cancel` + 15s cancel timeout retirement, inbound dispatch (permission, elicitation `elicitation/create` + legacy wrapping, fs read/write, mcp connect/message/disconnect, terminal create/output/wait_for_exit/kill/release, unknown ext requests/notifications), events (`AvailableCommandsUpdated`, `ConfigOptionsUpdated`, `ConnectionTerminated`), stderr tail sanitization and `AcpProcessExitedError` enrichment, session list/close/delete/providers/logout/request/notify. Host interactions go through the `AcpSessionHost` trait; `NullAcpSessionHost` is the default no-op. |
| `server/AcpSessionRuntime.ts` spawn helper | `src/acp_process.blood` | `src/acp_process_tests.blood` (5) | `AcpSpawnInput`/`spawn_environment`/`resolve_spawn_command`, `AcpAgentProcess` over `std.sys.spawn_io` pipes with process group isolation, NDJSON line writes, bounded stdout reads (`Data`/`Timeout`/`Empty`/`Failed`), stderr drain/tail, exit info mapping, graceful/force termination and dispose. |
| `server/clientTerminals.ts` process-backed manager | `src/client_terminals_runtime.blood` | `src/client_terminals_runtime_tests.blood` (7) | Process-backed `AcpClientTerminals`: `t3-term-N` ids, session env override + listener owner, shell commands, output truncation at byte limit, 30s `wait_for_exit` pump, SIGTERM kill + SIGKILL escalation, release keeps bounded snapshot and rejects handles (`unknown terminal ID`), foreign-session rejection, embedded terminal content resolution from live snapshots, limits (16 live/64 unreleased/32 retained/16 MiB retained). |
| `testing.ts` fake runtime/controller | `src/testing.blood` | `src/testing_tests.blood` (4) | Synchronous `FakeAcpRuntime` + controller: default initialize result, start result/session setup, prompt/cancel/config/mode/model/session-model recording, request/notify recording, event emission (session updates, config options, available commands, termination), inbound request recording (permission/elicitation/fs/terminal/mcp/ext), `RuntimeRequestLedger` duplicate-settlement guard (typed duplicate error). |
| `server/SharedAcpProcess.ts` multi-connection server | `src/shared_acp_process_coordinator.blood` | `src/shared_acp_process_coordinator_tests.blood` (7) | Bounded synchronous coordinator over the slice-1 protocol helpers: per-connection request id rewriting (colliding client ids), handshake dedup (`initialize`/`authenticate`) + auth-required cache clear, session ownership claim/busy error, agent request routing to owner, `session/new`/`fork` unclaimed update buffering + settlement, unowned rejection (`No client has this session open`), close confirmation (`-32002` resource-not-found counts as gone), disconnect closes owned sessions and last disconnect stops the process. |
| `server/AcpSessionRuntime.ts` + `testing.ts` + recorded fixtures | `src/acp_replay_driver.blood` | `src/acp_replay_driver_tests.blood` (7) | Replays NDJSON transcripts through the live runtime + `fixtures/acp/acp-replay-agent.mjs` with a scripted `ReplayHost`, then projects observed turn results into JSON checked by `provider_testing.adapter_contract` (`check_capabilities`, `check_basic_turn`, `check_multi_turn`, `check_interrupted`, `check_runtime_request`). |

### Replay fixtures (`fixtures/acp/`)

- Recorded upstream transcripts copied verbatim from
  `apps/server/testkit/fixtures/<scenario>/registry_transcript.ndjson`:
  `simple.ndjson`, `multi_turn.ndjson`, `turn_interrupt.ndjson`, `acp_elicitation.ndjson`.
- Hand-authored protocol-semantic fixtures for slice-2 surfaces: `permission.ndjson`,
  `terminal_fs_mcp.ndjson`, `auth_required.ndjson`, `load_session.ndjson`,
  `config_options.ndjson`, `session_methods.ndjson`, `v2_simple.ndjson`.
- `acp-replay-agent.mjs` is a plain-JS port of `apps/server/scripts/acp-replay-agent.ts`
  (accepts JSON object or NDJSON transcripts; `<any>`/`<workspace>` matching; FIFO per-method
  request ids; agent request ids from 1; atomic status file; mid-transcript `runtime_exit`
  resume). It runs with `/usr/bin/env node` and requires no network or credentials.

### Bounded / synchronous differences from TS

- Runtime RPCs are synchronous single-threaded polls (5 ms slices) over `IoChild` pipes; there
  are no Effect fibers/queues. Cancellation is a `std.tasks.CancelToken` checked by
  `prompt_with_cancel`; on cancel the runtime writes `session/cancel` and waits for the prompt
  response (bounded by the 15s cancel timeout, which retires the runtime).
- `AcpSessionHost` is a pure trait (no `needs`); inbound permission/elicitation/fs/mcp handlers
  return synchronously. Terminal and process operations stay in runtime functions with
  `needs { std.sys.Process, std.sys.Env }`.
- `SharedAcpProcess` coordinator: ownership claim waits (up to 20s) become an immediate
  `-32602 Another client has this session open`; close timeout (5s) is represented by explicit
  `close_confirmations` / `rejected` outcomes; it routes lines for a live server loop rather
  than owning queues/fibers. The process pool (`makeSharedAcpProcesses`) is not ported.
- `testing.ts` fake runtime is synchronous and records calls/results instead of exposing
  Effect handlers/Deferreds; `RuntimeRequestLedger` models duplicate `respondToRuntimeRequest`
  rejection.
- No `adapter.ts` (`makeAcpAdapter`) port in this slice; `provider_testing.adapter_contract`
  checks consume replay observations instead.

### Remaining

- `adapter.ts` orchestration (`makeAcpAdapter`, 15k lines) wiring the live runtime/harness into
  the provider adapter surface; `provider-acp-registry` runtime/driver effects.
- Effect-fiber based `SharedAcpProcess` live server + process pool with real 20s/5s timeouts.
- Full `testing.ts` handler/Deferred surface (`manualDispatch`, `attach`, `onPrompt`/`onRequest`
  callbacks); current fake runtime records and returns scripted values.
- Optional agnogad parity unit for slice-2 pure helpers (none added in this slice; slice 1's
  `acp_unnamed` unit remains).
