# t3.server.orchestration-v2

Blood-language port of the t3code orchestration-v2 event-sourcing core. The package holds the
pure domain services (command policy, dispatch-mode limits, queued-run ordering, project and
guest-share planning, thread fork/deletion planning, shell change logs/streams, notification
mailbox, run metrics, projection maintenance) plus the SQLite-backed stores over
`t3.server.persistence` (`SqlEventSinkV2`, `SqlProjectionStoreV2`, `SqlEffectOutboxV2`,
`SqlCommandReceiptStoreV2`, `SqlProjectionMaintenanceV2`, `CommandOutputHubV2`).

Telemetry is stripped: no event projection, fleet sync, OTLP export, relay tracing, crash
reporting or agent-feedback telemetry is ported.

## Orchestrator command dispatch slice 1

Additive port of the Orchestrator command-dispatch slice of
`apps/server/src/orchestration-v2/Orchestrator.ts` over the SQL-backed event sink, receipt
store, effect outbox and projection tables (verified on Blood 0.0.30). One
`OrchestratorHandle` (SQL sink handle + command-output hub state + shell change log) sits
behind a `std.sync.Mutex`, so every command runs under one lock: plan against the SQL
projection, commit events/effects/receipt atomically through the SQL event sink, then record
shell changes for the read side.

**19 new tests** in `src/orchestrator_dispatch_tests.blood` (39 test files in the package,
**237 tests total** in `apps/server/orchestration-v2`).

### Source map

| TS source (`apps/server/src/orchestration-v2/`) | Blood source | Ported symbols / behavior |
| --- | --- | --- |
| `Orchestrator.ts`: dispatch switch, `dispatchCommandWithReceipt`, `commandThreadId`, receipt replay/rejection/conflict, no-event commands | `src/orchestrator_dispatch.blood` (`dispatch_core`, `dispatch_in_handle`, `OrchestratorV2` service) | `dispatch`, `dispatch_with_limit(command, Option<DispatchModes>)`; receipt replay returns stored events with `replayed: true`; rejected receipts fail with `previously_rejected_error`; command ids conflict across threads and across project/thread receipts; unsupported command types fail with `Unsupported orchestration command <type>.`; no-event commands (`thread.visit`, `thread.stop`, `queued-run.reorder`, `thread.guest-share.close`, settled `run.interrupt` with `allowAlreadySettled`, `thread.delete` with `onlyIfUnused`) record accepted receipts |
| `Orchestrator.ts`: `dispatchThreadCreate` / `dispatchThreadMutation` (metadata, modes, selection, archive, unarchive, delete) | `src/orchestrator_dispatch.blood` (`plan_thread_create`, `plan_thread_metadata_update`, `plan_thread_mode_set`, `plan_thread_selection_set`, `plan_thread_archive`, `plan_thread_unarchive`, `plan_thread_delete`) | `thread.create` (with optional `initialMessage`, worktree strategy, provider/model validation), `thread.metadata.update` (title, expected-state guards, title-regeneration effects), `thread.runtime-mode.set` / `thread.interaction-mode.set`, `thread.model-selection.set` / `provider.switch` (session detach and handoff effects), `thread.archive` (queued-run cancellation, active-run interrupt, session detach, cleanup effects), `thread.unarchive`, `thread.delete` (`onlyIfUnused`, active-run cancellation, deletion effects); dispatch-mode limits and managed runtime-mode ceiling rechecks |
| `Orchestrator.ts`: `dispatchThreadFork`, `ThreadForkService.ts` | `src/orchestrator_dispatch.blood` (`plan_thread_fork`) | `thread.fork` over `run` / `latest_stable` source points, side chats, target title/lineage, `context-transfer.created` with pending transfer, forkable-status and missing-source refusals, replay and duplicate-target refusal |
| `Orchestrator.ts`: `dispatchMessage`, `threadCreateInitialMessage`, `dispatchQueuedRunReorder`, `dispatchQueuedRunCancel`, `dispatchQueuedRunStart`, `startNextQueuedRun` | `src/orchestrator_dispatch.blood` (`plan_message_dispatch`, `plan_immediate_run_creation`, `plan_queued_run_creation`, `start_next_queued_run`, `plan_queued_run_start`, `plan_queued_run_reorder`, `plan_queued_run_cancel`) | `message.dispatch` (`start_immediately`, `queue_after_active`, `defer_start` with workspace preparation item, `steer_active` resolution); user turn items with ordinals; queued runs with queue positions/held flags/steer-when-ready; `queued-run.start` / `queue.resume` start the next queued run through `EventSink.write` with system event ids and a `provider-turn.start` effect; `queued-run.reorder`, `queued-run.cancel`; run interruption and settlement before provider start |
| `Orchestrator.ts`: `dispatchSteerIntoRun`, `dispatchRunInterrupt`, `dispatchThreadStop`, `settleInterruptedRun` | `src/orchestrator_dispatch.blood` (`plan_steer_into_run`, `append_steering_message`, `plan_run_interrupt_inner`, `plan_thread_stop`) | Active steering appends the steer message and user turn item with `inputIntent: "steer"` and a `provider-turn.steer` effect; slash and maintenance commands queue instead of steering; `run.interrupt` writes interrupt request/result turn items and settles a run before provider start, honours `allowAlreadySettled`; `thread.stop` interrupts active runs, holds the queue and records a receipt |
| `Orchestrator.ts`: guest-share commands, `GuestShareDecider.ts` | `src/orchestrator_dispatch.blood` (`plan_guest_share`, `release_guest_attachments`) | `thread.guest-share.open` / `redeem` / `close`, `thread.guest-message.submit` / `dismiss`; releases stored guest attachments through `guest-attachment.cleanup` effects |
| `Orchestrator.ts`: project command dispatch, `ProjectCommands.ts`, `ProjectStore.ts` | `src/orchestrator_dispatch.blood` (`dispatch_project_core`, `dispatch_project_in_handle`), `src/project_store.blood` (`apply`) | `project.create`, `project.meta.update`, `project.delete` committed atomically through `EventSink.commitProjectCommand` (event log + project row apply + receipt); active workspace-root conflicts; idempotent replay; rejected project receipts remembered and replayed as `ProjectCommandRejected`; project/thread command-id collisions refused |
| `Orchestrator.ts`: `getThreadShell`, `getShellSnapshot`, `getThreadSnapshot`, `getThreadProjection`, `getThreadRecords`, `findThread`, event streams, `ShellChangeLog` | `src/orchestrator_dispatch.blood` read-side service methods | `get_thread_shell`, `get_shell_snapshot`, `get_thread_snapshot`, `get_thread_projection`, `get_thread_records(threadId, fields, RecordFilter)`, `get_thread`, `find_thread`, `get_thread_event_sequence`, `latest_sequence`, `list_thread_ids`, `count_threads`, `stream_events(after, through, threadId, eventType)`, `shell_changes_after(cursor)`, `apply_projection_event` |
| `CommandOutputHub.ts` (live command output) | `src/orchestrator_dispatch.blood` command-output service methods | `append_command_output`, `finish_command_output`, `subscribe_command_output`, `next_command_output_frame(subscription, nowMs)`, `with_live_command_output`; defer-start workspace preparation items stream through the SQL-backed hub |
| `CodexAdapterSupport.ts` capabilities, provider registry | `src/orchestrator_dispatch.blood` (`default_providers`, `codex_capabilities`, `provider_capabilities`) | Default `codex` provider registration with full Codex capability JSON; capabilities fall back to the projection's attached provider session rows |

### Service surface

- `OrchestratorConfig { providers, dispatch_limit: Option<DispatchModes>, runtime_mode_ceiling: Option<RuntimeModeCeiling> }`
- `OrchestratorV2` layer service: `dispatch`, `dispatch_with_limit`, `dispatch_project`, the read-side methods above, and the command-output hub methods.
- Layers: `OrchestratorV2Memory`, `OrchestratorV2MemoryWith(config)`, `OrchestratorV2Live(path)`, `OrchestratorV2LiveWith(path, config)` (all over SQLite; `needs { Fs, Random, Clock }`, `fails { StoreError }`).
- Errors are JSON-shaped `DispatchError` values (`tag`, `command_id`, `command_type`, `thread_id`, `message`, `cause`, `detail`, plus mode/ceiling fields) so callers can map them to the RPC error union.
- Deterministic identifiers: event ids `event:<commandId>:<n>`, effect ids `effect:<commandId>:<suffix>`, run ids `run:thread:<encoded threadId>:ordinal:<n>`, attempt/node ids derived from a compact digest of the run id, provider threads/sessions and context transfers derived from their inputs, and system start commands `command:system:start-queued:<runId>`.

### Wired vs remaining

Wired (SQL-backed + tests): thread lifecycle (`create` with/without initial message, rename/expected
state guards, runtime/interaction mode, model selection/provider switch, archive, unarchive,
delete with `onlyIfUnused`, fork); message dispatch (`start_immediately`, `queue_after_active`,
`defer_start`, active steering, slash/maintenance queueing); run start/stop (`run.interrupt`,
`thread.stop`, queue hold/resume, `queued-run.start`, `queued-run.reorder`, `queued-run.cancel`);
guest share commands; project commands (`create`, `meta.update`, `delete`) with workspace-root
conflicts and receipt replay; read side (shell snapshot, thread shell/snapshot/projection/records
with `RecordFilter`, sequences, filtered event stream, shell change deltas); command-output hub
integration; receipt replay/rejection/conflict handling; dispatch-mode limits and managed
runtime-mode ceiling; live SQLite persistence across reopen.

Remaining gaps and deliberate simplifications (slice 1):

- No live provider runtime: there is no `ProviderSessionManager` / `ProviderTurnManager` /
  `ProviderAdapterRegistry` process. Provider capabilities come from the configured registry or
  the projection's attached provider session rows, and turn/provider events are not ingested
  from a provider.
- Effects stay queued in the SQL outbox (`provider-turn.start`, `provider-turn.steer`,
  `provider-turn.interrupt`, session detach/handoff, title regeneration, guest attachment
  cleanup, thread deletion cleanup); no effect worker executes them in this slice.
- Restart steering (`restart_active`) and interrupt settlement are simplified: an interrupt of a
  starting/preparing run settles immediately; there is no waiting for provider-side interrupt
  acknowledgement, no unresponsive-interrupt escalation, and no restart note/background-work
  cancellation bookkeeping.
- Not ported: usage-limit continuations, delegated completion updates and cohort settlement,
  snooze/settle/unsettle/pin/reorder/visit/unread/active-reorder/tag/tool-override commands,
  pull-request and issue sync commands, thread handoff/move-back, workspace moves, thread groups
  (`thread.group.set` is only accepted as a no-event command), checkpoint scope creation events,
  selective read filters beyond `RecordFilter`, citation expansion for input limits, live-fork
  attachment retention, and side-chat cascades for archive/delete.
- `finish_command_output` only moves the live tail to the finished buffer; subscribers see the
  final/ended frame once the corresponding `turn-item.updated` settlement event reaches the event
  log (which requires a provider event ingestor).
- `thread.guest-message.send` and `thread.guest-share` owner-approval flows stay on the decider
  module (`guest_share_decider.blood`) rather than the dispatch switch.

### bsqlite / Blood notes

- Every command runs inside the `std.sync.Mutex` around `OrchestratorHandle`; SQL helpers are
  called directly on `mut handle.sink` / `mut handle.sink.db` inside one `BEGIN IMMEDIATE`
  transaction per commit.
- `EventSink.commit_command_handle` only applies `update_delegated_completion_only` when the
  caller supplies a run id, so non-run commands (archive, rename, fork, ...) are not rewritten.
- System-start events emitted by `start_next_queued_run` bypass the planner and are numbered
  `event:command:system:start-queued:<runId>:<n>` before the guarded `EventSink.write`.
- Tests drive the real SQL-backed service layers (memory and file-backed SQLite) and assert
  projections, stored events, receipts, shell reads, hub frames and outbox rows.

## Running tests

```sh
export PATH="$HOME/.blood/toolchains/v0.0.30:$PATH"
cd blood
blood check
blood test apps/server/orchestration-v2
blood test apps/server/orchestration-v2/src/orchestrator_dispatch_tests.blood
```
