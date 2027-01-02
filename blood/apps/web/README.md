# `blood/apps/web` — t3code web client (C1 slice 4)

Real web client shell for t3code on `anomalyco/blood-web` pinned at
`902671ab369fa9dabde4d755c5154a99b82f4a38`, wired as `.Git` dependencies in each package's
`package.blood` plus the committed workspace `blood/package.lock`. Shared host helpers live in
`blood/packages/web-host` (`webhost` package).

Slice 1 replaced the C0 single-root prototype with a multi-file shell: sidebar + top bar + main
pane, a 49-file route table (47 addressable URLs + 2 pathless layouts), a thread list and thread
view/composer driven by the client-runtime stores against a local in-memory mock backend, and a real
Settings -> Appearance page built on `ui_kit`, `i18n` and `t3web.client`.

Slice 2 turns the thread view into a real timeline renderer: markdown messages (GFM tables, task
lists, links, images), syntax-highlighted code blocks (`pkg/syntax`), inline/display math as inline
SVG (`pkg/math/tex`), mermaid diagrams as SVG (`pkg/mermaid`), attachment chips, reasoning, and
collapsible tool/activity rows for every orchestrationV2 turn-item kind, with streaming indicators,
timestamps, windowed long-thread rendering, load-earlier and stick-to-bottom/jump-to-latest. The mock
backend gains a seeded `thread-showcase` timeline covering every row kind.

Slice 3 replaces the plain composer with the real thread composer: markdown-aware editing with a
format toolbar and rendered preview, @-mentions of files/folders, threads, projects and models, `#`
pull-request references, `/` built-in and provider commands, `$`/`:` skills, attachments from a file
picker, drag-drop and paste with image thumbnails, model/provider and permission/interaction-mode
pickers, a Steer/Queue follow-up toggle with a queued-message strip (send now, edit, remove), Stop,
and localStorage-persisted drafts, history, stash and prefs. The mock backend gains a composer
catalog (`/rpc/mock.composerCatalog`) and richer `message.dispatch` / `thread.stop` /
runtime-mode / interaction-mode / model-selection command handling.

Slice 4 makes the timeline interactive and live: SSE turn-item deltas (`event` and `text-delta`
stream items) fold into the cached thread projection and patch rows incrementally with
offset-mismatch resync; pending approval rows render approve / session-allow / decline buttons that
dispatch `runtime-request.respond` optimistically and roll back on error; Stop drives a
Stopping -> unresponsive -> Force stop flow (`orchestration.forceStopThread`); plan rows offer copy
and markdown download, todo rows show progress and the active step, and subagent rows link to a
hidden child thread (with a Parent thread link back). The mock backend gains a 50 ms SSE ticker, a
deterministic turn-item script (reasoning/command deltas, approval wait, stop/force-stop state
machine), a seeded showcase approval request and a hidden child thread.

## Packages

| Package | Name | Caps | Role |
| --- | --- | --- | --- |
| `contract/` | `t3web.contract` | `[]` | 49-file upstream route table (47 addressable URLs, 29 settings routes, 2 pathless layouts), `parse_path`/`path_of`/`route_id`/`title`, typed RPC descriptors (`/rpc/echo` JSON, `/rpc/echo-wire` Wire), `LiveEvent`, island `Props`, orchestration request/command builders (`runtime_request_respond_command`, `force_stop_path`/`force_stop_payload`). |
| `client/` | `t3web.client` | `[]` | Pure subset of `packages/client-runtime` vendored into the zero-import island: `state`, `query_cache`, `selectors`, `subscriptions`, `command_queue` (namespace rewritten `client_runtime.` -> `t3web.client.`) plus `wire_impl.blood` adding `web.Wire` codecs so stores live in the island's HMR state tape. `apps/web/scripts/check-client-sync.mjs` verifies the copies stay byte-identical modulo the namespace rename. |
| `ui/` | `t3web.ui` | `[]` | Single root `web.App` (`app.blood`) owning scoped stores: `shell` (route + sidebar), `appearance` (theme/mode/locale), `session` (RPC echo + live status), `threads` (keyed drafts with attachments, history, stash and localStorage persistence), `composer` (catalog, trigger/menu state, formatting, attachment encoding, dispatch-mode resolution, prefs), `workspace` (query cache, selector cache, subscription multiplexer, command queue, rows/messages/timeline rows/windowing/stick-to-bottom/pending dispatch jobs, live stream-item folding + resync, optimistic approval respond/rollback, stop/force-stop/settings commands, plan copy state), `demo` (`/ui-kit`). Views: `thread_view.blood` (timeline rows, approval actions, plan actions, todo progress, run-stop banner, subagent/parent links), `composer_view.blood` (`t3web.ui.draw_composer`: menu, popovers, queued strip, attachment chips, preview, toolbar, footer), `settings_view.blood`, `appearance_view.blood`, `uikit_view.blood`; `live.blood` (`t3web.live`: pure SSE stream-item reducer for snapshots, events and text deltas); `markdown.blood` (`t3web.mdview`: markdown -> trusted HTML, syntax highlight, math SVG, mermaid SVG); `timeline.blood` (`t3web.timeline`: projection -> ordered message/turn-item rows + attachments + windowing/upsert/delta helpers + `compute_run_stop`); strings via `strings.blood` (i18n catalogs). Deps: `md`, `syntax`, `math.tex`, `mermaid` (pure Blood packages). SSR on native, zero-import wasm32 in the browser. |
| `wasm/` | `t3web.wasm` | `[]` | Thin cdylib entry exporting `bw_call` -> `web.host.dispatch(t3web.ui.app(), …)`. |
| `server/` | `t3web.server` | Clock/Env/Fs/Net/Process/Random/Scheduler/Stdio | Native `pkg/http` host: SSR shell for every route, `web.http.page` island mount, embedded `web.runtime` JS, `/assets/{app.wasm,app.css,composer.js,ui-kit.css,ui-fonts.js,timeline-preview.svg}`, `/assets/fonts/{inter.woff2,meslo.woff2}`, typed JSON + Wire echo RPC, SSE `/live`, `/__health`, `X-Blood-Contract`, the local mock orchestration backend (`mock.blood`) at `/rpc/orchestration.subscribeShell`, `/rpc/orchestration.subscribeThread`, `/rpc/orchestration.dispatchCommand`, `/rpc/orchestration.forceStopThread`, the composer catalog at `/rpc/mock.composerCatalog`, and a 50 ms `http.Ticker` that publishes live turn-item deltas/events to `/live`. |
| `public/` | — | — | `app.css` (shell layout + composer + timeline markdown/code/token/math/mermaid/activity styles on ui-kit tokens, approval/plan/todo/run-stop/parent-link classes, reduced-motion handling, 8-bit rounded border tokens for deterministic renders, shell-scoped `--error` override so destructive buttons use the theme red), `composer.js` (composer DOM bridge: caret sync, autosize, paste/drop to file input, file-picker trigger, thumbnail hydration), `timeline-preview.svg` (seeded inline-image asset), `fonts/` (Inter variable woff2, MesloLGS NF subset woff2). |

## Build, run, test

```sh
cd blood
export PATH="$HOME/.blood/toolchains/v0.0.30:$PATH"          # pin 0.0.30 (default ~/.blood/bin/blood is 0.0.23)
export BLOOD_WASM_LD="$HOME/.rustup/toolchains/1.99.1-aarch64-apple-darwin/lib/rustlib/aarch64-apple-darwin/bin/gcc-ld/wasm-ld"
blood check --all-errors
blood test --engine native            # 740 workspace tests, all green
blood test 't3web.ui' --engine native              # 44 shell/thread/timeline/composer/approval/stop/plan tests
blood test 't3web.live_tests' --engine native      # 3 pure live stream-item reducer tests
blood test 't3web.composer_tests' --engine native  # 10 pure composer store/trigger/format/attachment/prefs tests
blood test 't3web.mock_tests' --engine native      # 16 mock backend contract + composer catalog + live/approval/stop tests
blood test 't3web.client.wire_impl_tests' --engine native  # 5 Wire round-trip tests

apps/web/scripts/build.sh             # target/app.wasm + target/webhost-server (prod; --dev for fast dev)
node apps/web/scripts/smoke.mjs       # 174 headless-Chromium checks (spawns the server itself)
node apps/web/scripts/check-client-sync.mjs  # vendored client-runtime copies match packages/client-runtime
```

Manual run:

```sh
./target/webhost-server --port 0 --port-file target/port.txt --root . --wasm target/app.wasm
# open http://127.0.0.1:<port>/ (or /threads/local/thread-showcase, /threads/local/thread-welcome,
# /new, /settings, /settings/appearance, /settings/diagnostics, /settings/general, /ui-kit, any route)
```

Goldens and ledgers (repo root):

```sh
node parity/ui/scripts/validate-ui-ledgers.mjs            # 103 features / 515 cells, 20 web goldens
node parity/ui/scripts/capture-goldens.mjs --check        # web/home + web/ui-kit
node blood/apps/web/scripts/capture-shell-goldens.mjs --check  # shell + timeline + composer + live goldens (18)
```

`capture-goldens.mjs` rewrites `parity/ui/goldens/web/manifest.json` with the two C0 goldens; run
`capture-shell-goldens.mjs` afterwards (without `--check`) to merge the 18 shell/timeline/composer/live
goldens back in (`web/settings-appearance`, `web/settings-index`, `web/thread`,
`web/settings-diagnostics`, `web/timeline-light`, `web/timeline-dark`, `web/timeline-code`,
`web/timeline-tools`, `web/composer-empty`, `web/composer-light`, `web/composer-mention`,
`web/composer-attachments`, `web/composer-model-picker`, `web/composer-mode-picker`,
`web/composer-streaming`, `web/approval-pending`, `web/streaming-deltas`, `web/stop-state`).

## What works

- **App shell + routing**: sidebar (brand, new thread, search, Issues/Pull requests/Usage links,
  project-grouped thread list, archived count, Appearance/Settings links, appearance meta) + top bar
  (sidebar toggle, localized route title, route id, live connection pill, change-appearance link) +
  main pane. Client-side route navigation via `Subs.route` keeps the single island and scoped stores
  alive (drafts, sidebar state, appearance). `shell.blood` owns only `{route, sidebar_open}`.
- **49-route table**: `t3web.api.route_files()` lists all 49 upstream route files (47 `Page` routes
  + `__root` and `_chat` layouts); `sample_routes()`/`parse_path`/`path_of` cover the 47 addressable
  URLs and 29 settings routes. Real pages: `/`, `/threads/local/:threadId`, `/new`, `/settings`,
  `/settings/appearance`, `/settings/diagnostics`, additive `/ui-kit`; other routes render a
  graceful placeholder carrying `data-placeholder-route` and `route-path`-style context.
- **Thread list**: loads through `orchestration.subscribeShell` into `t3web.client.QueryCache`,
  sorts via the selector layer by latest user message, groups by project, filters by search
  (`title`/project), shows archived count, applies SSE shell deltas (message send reorders rows;
  new thread appears) and exposes retry on error.
- **Thread view + timeline**: fetches `orchestration.subscribeThread` and projects the snapshot into
  ordered rows (`t3web.timeline`: messages + visible turn items + pending rows). Messages render
  markdown via `t3web.mdview` (`pkg/md` GFM prose with tables/task lists/links/images, fenced code
  highlighted by `pkg/syntax`, inline `$...$` / display `$$...$$` math typeset by `pkg/math/tex` into
  inline SVG, mermaid fences rendered to SVG by `pkg/mermaid`), with attachment chips (image/file
  name, MIME type, size), localized roles, timestamps, pending and streaming indicators
  (`msg--streaming`, animated `loader-circle`, bottom `timeline-streaming` status). Every
  orchestrationV2 turn-item kind renders as a native `<details>/<summary>` activity row with icon,
  label, status pill, timestamp and kind-specific body: reasoning markdown, command line + output,
  file-change diff with `tok-addition`/`tok-deletion`, file/web search results, subagent
  prompt/progress/result, dynamic-tool JSON input/output, notices, errors with retry metadata,
  approval options, proposed plans, todo steps, checkpoint files and compaction stats. Long threads
  render a windowed slice (default 40 rows) with a "Load more" button for earlier rows; window scroll
  tracks `at_bottom`/`stick_bottom`, auto-scrolls to `#timeline-bottom` on new rows while pinned, and
  shows a floating "Jump to latest" button when scrolled away.
- **Interactive + live timeline (slice 4)**:
  - *Live stream items*: `/live` frames are decoded as `orchestrationV2` thread stream items
    (`{kind:"event", sequence, event:{id, threadId, runId?, type, payload, occurredAt}}` and
    `{kind:"text-delta", sequence, target:"message"|"turn-item"|"plan", id, offset, chunk,
    occurredAt, updatedAt?, done?}`). `t3web.live.apply_thread_item` folds them purely (snapshot,
    event, text-delta; duplicate / ignored / mismatch / applied), `Workspace.apply_thread_stream_item`
    upserts message/turn-item/approval/plan rows in the cached projection and patches text deltas at
    matching offsets; an offset mismatch (or a foreign/unrecognized delta) triggers one thread resync
    (`thread_resyncing` + `subscribeThread`), while duplicate sequences (`<= thread_seq`) are
    ignored and foreign-thread events only advance the sequence.
  - *Approval rows*: a pending approval turn item matched to its `runtimeRequest` renders approve,
    session-allow and decline buttons from the request's options (`data-decision`). Clicking
    dispatches `runtime-request.respond` through `Workspace.respond_approval`, patches the row
    optimistically (`completed`/`cancelled` + decided label) and rolls back status/decision plus
    shows the error banner on an RPC failure. Buttons are disabled while the decision is in flight
    and while a stop is in progress.
  - *Stop / force stop*: Stop dispatches `thread.stop`; `t3web.timeline.compute_run_stop` derives
    the run-stop state from `run_interrupt_request`/run fields, rendering a Stopping banner
    (`data-run-stop="stopping"`) and, once `unresponsiveAt` is set, an Unresponsive banner with a
    destructive Force stop button (`data-run-stop="unresponsive"`). Force stop posts
    `orchestration.forceStopThread` with the run id, shows a loading state, reports the
    `killed`/`released` outcome and refreshes the thread on error.
  - *Plan, todo and subagent rows*: plan rows (proposed plan items with a planId meta) render
    Copy and Download actions (`c.clipboard_write` -> "Copied!" + `c.download_text` markdown
    `<plan_id>.md`); save-to-workspace is disabled with an explanatory title because the mock has
    no filesystem write scope. Todo rows show completed/total progress (`data-todo-done`/
    `data-todo-total`, "X/Y completed") and mark the active step with `aria-current`. Subagent rows
    with a `childThreadId` link to `/threads/local/<child>`; child views render a Parent thread
    link back to the parent.
- **Composer**: real thread composer in `composer.blood` + `composer_view.blood` + `public/composer.js`.
  Markdown-aware textarea with a 9-button format toolbar (bold, italic, inline code, heading, quote,
  bullet list, numbered list, code block, link), rendered-markdown preview toggle, autosize, 120000
  character counter and over-limit alert, Enter send / Shift+Enter newline / Cmd+Ctrl+Enter alternate /
  Cmd+Ctrl+S stash / Cmd+Ctrl+B/I/E format shortcuts. Typing `@` opens a menu of files/folders,
  threads, projects and models (thread mentions insert `t3-context://` links, files relative markdown
  links, models `model:<instance>/<slug>`); `#` lists pull requests; `/` lists built-in commands
  (`/model`, `/plan`, `/default`, `/compact`, `/clear`, `/goal`) plus provider commands and skills;
  `$` and `:` list provider skills with disabled ones filtered; ArrowUp/Down/Tab/Enter/Escape drive
  the combobox. Attachments come from a hidden multi-file input (100 files / 10 MiB cap), clipboard
  paste (large text >= 32768 bytes becomes `pasted-text.txt`) and drag-drop onto the composer; image
  chips (png/jpeg/gif/webp <= 2 MB) show hydrated data-URL thumbnails and `message.dispatch` sends
  the attachment JSON. Footer pickers: model/provider search popover, permissions popover listing the
  provider's runtime modes with descriptions (Supervised, Auto-accept edits, Auto, Full access),
  Plan/Default interaction-mode toggle, and a Steer/Queue follow-up toggle persisted in prefs. While
  running, Enter steers (`steer_active` with `targetRunId`), Cmd/Ctrl+Enter queues
  (`queue_after_active`), the queued strip offers send now / edit newest (Alt+ArrowUp) / remove for
  unsent commands, and Stop dispatches `thread.stop` with optimistic idle and the Stopping/Force
  stop banner. Drafts, attachments,
  history (20), stash and prefs persist in localStorage (`t3code:drafts`, `t3code:composer-prefs`).
  Sends go through `orchestration.dispatchCommand` with optimistic patches in
  `t3web.client.CommandQueue`, confirm at shell snapshot sequence, and apply server thread snapshots
  + shell updates from SSE; errors show localized banners with retry.
- **New thread**: `/new` form dispatches `thread.create` (with composer prefs as model/runtime/interaction
  defaults) through the command queue, navigates to `/threads/local/thread-local-N`, loads the created
  empty thread and lets the composer send to it.
- **Settings -> Appearance**: real page at `/settings/appearance` with 5 built-in ui-kit themes
  (cards previewing their own `data-theme-id` swatches), light/dark/system mode, 11-locale language
  selector and Reset to default. Persists `t3code:theme`, `t3code:theme-appearance-mode`,
  `t3code:theme-follow-system`, `t3code:language`; applies `data-theme-id`, `class="dark"`, `lang`,
  `dir` to `<html>` and the root; restores state across reload. Legacy theme aliases are canonicalized.
- **Settings layout + diagnostics**: 29-section settings navigation and index; `/settings/diagnostics`
  shows served local backend methods, typed JSON + Wire echo mutations (422 `empty_name` domain
  errors decoded), and live SSE subscription state/seq (second tab receives updates from the first).
- **SSR + hydration + no-JS**: every route renders the shell server-side with readable content and
  island props; hydration mounts the single `web-app` island; `/ui-kit` demo (themes, locale tabs,
  dialog, primitives) still works inside the new shell.
- **Tests + goldens**: 44 `t3web.ui` tests (route table, SSR, appearance store, thread list/view,
  markdown rendering, timeline projection, rich timeline DOM, windowing/stick-to-bottom, streaming
  SSE updates, live deltas + resync, approval optimistic/rollback, stop/force-stop banners, plan
  copy/download, todo progress, subagent/parent links, composer trigger menu, format/preview/limit,
  attachments, pickers, queue strip, draft/prefs hydration, new thread, errors/retries, SSE
  lifecycle, diagnostics, ui-kit demo), 3 `t3web.live_tests` (pure live stream-item reducer:
  snapshots/events/deltas, offset mismatch, duplicate/foreign handling), 10 `t3web.composer_tests`
  (triggers, acceptance, catalog, menu items, formatting, attachments, dispatch mode, char limits,
  prefs, drafts/history/stash), 16 `t3web.mock_tests` (contract schema validation of
  seeds/subscriptions/commands, composer catalog schema, message.dispatch attachments/queue/steer/
  commands, runtime/interaction/model commands, thread.create prefs, approval stream + respond,
  decline cancels, stop -> unresponsive -> force stop, stop during approval wait, hidden child
  thread, showcase respond), 5 `t3web.client.wire_impl_tests` (Wire round-trips for QueryCache,
  Multiplexer, CommandQueue, SelectorCache, optimistic patches), 174 headless smoke checks, and 20
  deterministic web goldens (including timeline light/dark/code/tools, 7 composer states, and
  `web/approval-pending`, `web/streaming-deltas`, `web/stop-state`).

## Local backend (mock) methods served

`apps/web/server/mock.blood` (`t3web.mock`) keeps a deterministic in-memory `MockState` seeded with
4 active threads (`thread-welcome` codex/gpt-5-codex/full-access/default, `thread-appearance`
claude/claude-sonnet-4-5/auto-accept-edits/default, `thread-routes` codex/approval-required/plan,
and `thread-showcase` — running with `active_run_id: "run-showcase-1"`, 2 markdown messages, 2
attachments, a streaming assistant reply, 15 turn items covering every row kind and a seeded
pending approval request `req-item-showcase-10`), 1 archived thread, 1 hidden child thread
(`thread-showcase-child`, parent `thread-showcase`, lineage `relationshipToParent: "subagent"`,
excluded from the shell snapshot), 1 project (`project-1`), `seq = 10` and a `composer_catalog()` (3 providers: codex with 4
models incl. a legacy one, 2 commands, 3 skills incl. a disabled one, 4 runtime modes; claude with 3
models, 2 commands, 1 skill; opencode with 2 models; 10 file paths; 2 pull requests). Timestamps
derive from `seq` so native tests and goldens are stable. Every payload is validated against the
real `contracts` orchestrationV2 schemas (`decode_named`) before being returned or applied.

| Route | Contract method | Behavior |
| --- | --- | --- |
| `POST /rpc/orchestration.subscribeShell` | `orchestration.subscribeShell` | Validates `OrchestrationV2SubscribeShellInput`; returns a `snapshot` stream item with `schemaVersion`, `snapshotSequence`, active `threads`, `archivedThreads`, `projects`. |
| `POST /rpc/orchestration.subscribeThread` | `orchestration.subscribeThread` | Validates `OrchestrationV2SubscribeThreadInput`; returns a `snapshot` stream item (`thread` projection + `messages` + `turnItems` + `visibleTurnItems`, including attachments and `streaming` flags) or 404 `thread_not_found`. |
| `POST /rpc/orchestration.dispatchCommand` | `orchestration.dispatchCommand` | Validates `OrchestrationV2Command`; supports `message.dispatch` (idempotent on `messageId`, appends message with parsed attachments, starts a run (`running` + `active_run_id` + streaming assistant reply "Working on: …") unless running, schedules the mock turn-item script: reasoning/command rows streamed by the ticker, approval wait when `runtimeMode == "approval-required"`, or the stuck path when the text contains `stuck`; handles `/clear` freshContext (idle, clears streaming, no reply), `/compact*` ("Context compacted.") and `/goal*` (set/paused/resumed/cleared) replies; emits `shell` + `thread` SSE events), `runtime-request.respond` (approval decision for a pending mock runtime request; 404 `runtime_request_not_found`, 409 `runtime_request_resolved` incl. while stopping), `thread.create` (honours modelSelection/runtimeMode/interactionMode), `thread.archive`, `thread.unarchive`, `thread.delete`, `thread.stop` (sets stop state: ticker transitions stopping -> unresponsive for stuck runs and finalizes with a `run_interrupt_request` result; non-stuck runs finalize on the next tick; clears streaming/active run), `thread.runtime-mode.set`, `thread.interaction-mode.set`, `thread.model-selection.set`; 422 invalid/unsupported, 404 missing, 409 duplicate. |
| `POST /rpc/orchestration.forceStopThread` | `orchestration.forceStopThread` | Validates `OrchestrationV2ForceStopThreadInput`; finalizes a stuck/unresponsive run and returns `{outcome: "killed" \| "released", sharedWithThreadIds: []}`; 404 missing thread/run, 409 `not_running` or `superseded`. |
| `POST /rpc/mock.composerCatalog` | local mock route | Returns the deterministic composer catalog: providers with models (legacy flagged), slash commands, skills (disabled flagged), supported runtime modes, auth state; project file list; pull requests. |
| `GET /live` | SSE `Subs.events` | Sends `hello` (`LiveEvent{seq,kind:"hello",message:"connected"}`) + initial `shell` snapshot on subscribe; publishes `shell`/`thread` frames from dispatch commands, `update` frames from echo RPCs, and ticker-driven thread stream items (thread events with `id` = thread-id hint, plus text-delta frames) every 50 ms while runs are active. |
| `POST /rpc/echo`, `/rpc/echo-wire` | typed JSON/Wire echo | Demo mutations used by `/settings/diagnostics`; 422 `empty_name` on empty name; successful echo bumps live seq and publishes `update`. |

No real provider/LLM, persistence, filesystem or git operations are performed by the mock; state
resets on server restart. Dispatch/echo SSE frames keep the diagnostics pill moving; live turn-item
frames carry the thread id in the SSE `id` field so the client can route and dedupe them by the
stream item's `sequence` and `event.threadId`. `MockTicker.Live` runs an `http.Ticker` at 50 ms and
drains in-flight streams on a 500 ms timeout.

## Decisions and notes

- **Route count**: upstream has 49 route files; `__root.tsx` and `_chat.tsx` are pathless layouts, so
  the table records all 49 files while 47 URLs are addressable (plus 29 `/settings/*` routes and the
  additive `/ui-kit` demo route). `route_id` is unique per addressable route and shown in the top bar.
- **Vendored client runtime**: `client_runtime` cannot be imported by the wasm island (caps and a
  `provide { std.sys.Net.Live }` demo client fail `blood check`), so the pure modules are copied
  verbatim into `apps/web/client/src` with the namespace rewritten to `t3web.client` and checked by
  `apps/web/scripts/check-client-sync.mjs`. `wire_impl.blood` lives in the same package as the
  vendored types and implements `web.Wire` for `QueryCache`, `Multiplexer`, `SelectorCache`,
  `CommandQueue`.
- **Local backend**: an in-memory mock inside `apps/web/server` (rather than the Blood ws demo
  server) keeps the slice self-contained, deterministic and contract-shaped; it is the only backend
  this slice talks to.
- **Appearance persistence**: localStorage (`t3code:theme`, `t3code:theme-appearance-mode`,
  `t3code:theme-follow-system`, `t3code:language`) with document attrs mirrored on `<html>` and the
  root `.app-shell`; server demo RPC was not needed.
- **Telemetry**: stripped (F-SETTINGS-05 stays `stripped`); no analytics/OTLP/crash reporting or
  paid services were added.
- **Markdown/syntax/math/mermaid**: `t3web.mdview` uses the pure-Blood `pkg/md` GFM renderer for
  prose (raw HTML escaped by default), `pkg/syntax`'s line-oriented lexer for fenced code blocks
  (`tok-*` tone spans), `pkg/math/tex` layout rendered as inline SVG for `$...$` / `$$...$$` (with a
  styled code fallback when TeX is unsupported), and `pkg/mermaid` `render_svg_bare` for mermaid
  fences (with a code-block fallback on parse error). All four packages are `caps: []`; `pkg/diff`
  was avoided because it is FFI. The trusted fragment is wrapped in a single `<div class="md-body">`
  and inserted through `web.Html.trusted` / `View.html`, which blood-web wraps in a `<span>` inside
  islands so SSR and hydration adoption match.
- **Timeline projection + windowing**: `t3web.timeline.parse_projection` merges messages and
  `visibleTurnItems` (falling back to `turnItems`) ordered by timestamp then ordinal, preserves
  attachments/streaming flags, and maps every turn-item type to a `Row` kind; `Workspace` keeps the
  full row list plus a window size (default 40, +40 per load), and `on_scroll`/`maybe_stick`/
  `jump_to_latest` drive the stick-to-bottom behavior using `web.ScrollEvent` and
  `Cmds.scroll_into_view` on `#timeline-bottom`.
- **Golden determinism**: `app.css` honors `prefers-reduced-motion: reduce` (used by the golden
  harness), resolves border tokens to 8-bit sRGB via relative color syntax, and avoids borders that
  produced ±1-channel AA differences between Chromium raster runs; all 18 shell/timeline/composer/live
  goldens re-capture byte-identically and `capture-goldens.mjs --check` /
  `capture-shell-goldens.mjs --check` pass. Chromium can still produce ±1-LSB AA noise on the top-bar
  `conn-pill` rounded corner between raster runs (observed as a 6-byte PNG size change on
  `web/composer-empty`); re-capturing clears it and it is a harness raster quirk, not a DOM/style
  change. The `--error` token fix is scoped to `.app-shell[data-theme-id]` so destructive Force stop
  buttons and error text paint the theme red while the C0 `web/ui-kit` demo golden stays
  byte-identical.
- **Live stream-item routing**: the mock ticker publishes `event` items (turn-item created/updated,
  message updated, run status, runtime request, plan) and `text-delta` items (reasoning/command
  output/message/plan text) with the thread id in the SSE frame `id`; `handle_live` routes thread
  frames by that hint and the item's `event.threadId`, folds through `t3web.live.apply_thread_item`,
  and calls `request_thread_resync` on mismatch. The reducer deliberately does not require
  `sequence == prev + 1` (gaps/out-of-order ticks from other threads are tolerated); duplicate
  `sequence <= thread_seq` items are ignored and unknown/foreign items only advance the sequence.
- **Approval decisions**: pending approval rows are matched to the snapshot's `runtimeRequests` by
  request id, and buttons come from the turn item's options (`accept`/`acceptForSession`/`decline`).
  The optimistic patch flips status/decision immediately, restores the previous status/decision on
  RPC failure, and disables the buttons while the request is in flight or while the run is
  stopping/unresponsive (the mock rejects a late respond during a stop with 409
  `runtime_request_resolved`).
- **Stop and force stop**: Stop posts `thread.stop`; the mock sets `stop_state` (1 = stopping, 2 =
  after two ticks -> unresponsive for runs whose user message contains the mock-only trigger `stuck`,
  finalizing otherwise) and emits a `run_interrupt_request` turn item that drives
  `compute_run_stop`. Force stop posts `orchestration.forceStopThread` with the run id; the mock
  validates `OrchestrationV2ForceStopThreadInput` and returns `{outcome: "killed"|"released"}` or
  409 `not_running`/`superseded`.
- **Plan, todo and subagent actions**: plan rows offer copy-to-clipboard and markdown download
  (`<plan_id>.md`); "Save plan to workspace" is intentionally disabled with an explanatory title
  because the web mock has no filesystem write scope (recorded gap in F-COMPOSER-08). Todo rows show
  completed/total progress and `aria-current` on the active step only — the orchestrationV2 contract
  defines no todo actions. Subagent rows link to the child thread, which is subscribable but hidden
  from the shell snapshot; the child view renders a Parent thread link back.
- **Composer bridge + keyboard**: `public/composer.js` is a guarded (`window.__t3ComposerBridge`)
  progressive-enhancement bridge that syncs the textarea caret into `#composer-caret`, autosizes the
  textarea, forwards paste/drop files and large pastes into the hidden `#composer-file-input`, opens
  the file picker from `[data-open-files]`, and hydrates `data-preview` image thumbnails (blood-web
  rejects `data:` URLs in `src` attrs). Keyboard handling stays in the reducer: the textarea
  `KEY_DOWN` event carries modifiers/composing/repeat to `.ComposerKey` and returns
  `Cmds.prevent_default()` for handled keys (menu nav/accept, send, alternate, history, stash,
  format, Escape).
- **Composer persistence**: drafts (body, attachments, 20-entry history, stash) persist under
  `t3code:drafts` via `t3web.threads.Store.encode`/`apply_persisted`; prefs (follow-up behaviour,
  default model/runtime/interaction) under `t3code:composer-prefs` via
  `t3web.composer.encode_prefs`/`apply_prefs`; both rehydrate on mount and via storage subscriptions.
- **Composer dispatch**: `t3web.api.message_dispatch_full` maps queue -> `queue_after_active`, steer
  with an active run -> `steer_active` + `targetRunId`, restart -> `restart_active`, else
  `start_immediately`; `/clear` sends `freshContext: true`. Runtime/interaction/model changes enqueue
  through the per-thread CommandQueue lane with optimistic thread patches; queued commands can be
  cancelled while unsent (send now / remove) and the newest edited via Alt+ArrowUp.

## Coverage vs remaining C1

Landed in this slice:

- Shell (sidebar + topbar + main), scoped stores, client-side route nav without remount, sidebar
  toggle, connection pill, placeholders for unported routes, 49-file route table + 29 settings routes.
- Thread list (project grouping, activity sort, search filter, archived count, SSE shell deltas,
  retry), thread view with rich timeline rendering (markdown, highlighted code, math/mermaid SVG,
  attachments, reasoning, collapsible tool/activity rows, streaming indicator, timestamps, windowed
  long-thread list + load-earlier + stick-to-bottom/jump-to-latest), drafts, optimistic send,
  error/retry, new-thread form + `thread.create`, plain-text composer, command queue per-thread lane.
- Settings layout/index + real Appearance page (themes, light/dark/system, 11 locales, persistence,
  reset) + diagnostics page (typed JSON/Wire echo, live SSE seq).
- Real thread composer: markdown-aware editing with format toolbar + preview, @/#/$/: trigger menus
  (files, threads, projects, PRs, models, commands, skills), attachments from picker/paste/drop with
  image thumbnails and attachment JSON dispatch, model/permissions/Plan-Default/Steer-Queue pickers,
  queued strip with send now/edit/remove, Stop, 120k limit, drafts/history/stash/prefs persistence.
- Interactive + live timeline (slice 4): SSE turn-item `event`/`text-delta` folding with
  offset-mismatch resync, optimistic approval decisions with rollback (approve / session-allow /
  decline), Stopping -> Unresponsive -> Force stop banners and `orchestration.forceStopThread`, plan
  copy/download actions, todo progress/active step, subagent child-thread links and parent link,
  50 ms mock ticker, seeded showcase approval request and hidden child thread.
- Local mock backend serving the orchestration methods + `/rpc/orchestration.forceStopThread` +
  `/rpc/mock.composerCatalog` with contract-valid payloads, seeded `thread-showcase` timeline and
  live ticker, and composer command handling; workspace native tests (including 44 `t3web.ui`, 3
  `t3web.live_tests`, 10 `t3web.composer_tests`, 16 `t3web.mock_tests`); 174 headless smoke checks;
  20 deterministic web goldens; 18 web feature cells updated to `partial` (F-SETTINGS-01/02/04/06,
  F-THREADS-01/02/05/07/09/13, F-WEB-01, F-CLIENT-01, F-COMPOSER-01/02/03/04/08, F-PROVIDERS-13).

Still remaining for C1 (not in this slice):

- **Composer/rich text**: Tiptap-style WYSIWYG editor (current editor is markdown textarea +
  preview), per-window draft isolation, reply/plan-comment citation chips and thread hover cards,
  provider command discovery beyond the mock catalog, remote attachment upload/video/folder intake,
  prompt suggestions, voice input/read-aloud, pause/resume/restart and offline queue replay.
- **Timeline**: save plan to workspace (mock has no filesystem write scope), full diff/review
  viewer, checkpoint rewind/edit earlier prompt, subagent delegation controls (delegate_task launch,
  parent-thread approvals, stop/archive cascade, `t3_submit_output`), hide-successful-calls/Zen mode,
  provider instance management, virtualization beyond the windowed DOM slice for thousands of rows.
- **Threads**: archive/settle/snooze/reorder/folder/tag UI (mock backend already accepts
  archive/unarchive/delete/stop), thread search over message content/highlights, thread links,
  pop-out, import, handoff.
- **Settings**: the 27 remaining sections (General, Providers, Models, Git, Terminal, Browser, Chat,
  Keybindings, Labs, Secrets, Projects, etc.), custom themes/CSS + import/export, layered settings,
  maintenance/storage, updates, account/auth.
- **Backend integration**: replace the in-memory mock with real orchestration/persistence over RPC/ws
  (including full `rpc_client`/connection supervisor/outbox persistence from `client-runtime`),
  filesystem/projects/worktrees, git/PR/issues, terminal PTY, browser preview, MCP/skills, devices,
  remote/pairing, notifications, secrets/auth.
- **i18n**: remaining hardcoded helper copy/settings section notes, full screen translations and
  RTL review (catalog and selector already cover 11 locales).
- **Web app**: hosted deployment/connect flow, command palette, responsive/mobile polish, route
  guards/not-found flows beyond the current placeholder/not-found pages, and telemetry-free
  diagnostics beyond the current developer card.

## Related tooling

- `blood/tools/apply-blood-web-patch.mjs` — materialize pinned checkout + apply the dev patch.
- `blood/tools/i18n-export.mjs` / `i18n-codegen.mjs` — GT catalogs -> generated
  `blood/packages/i18n/src/catalog_data.blood` + parity fixtures (`--check`).
- `blood/tools/ui-kit-codegen.mjs` — upstream theme palettes + CSS + Lucide icons -> generated
  `ui-kit` token/icon data + fixtures (`--check`).
- `parity/ui/` — L6 UI parity ledgers, validator, golden harness (`validate-ui-ledgers.mjs`,
  `capture-goldens.mjs`, `render-web.mjs`, `a11y-snapshot.mjs`).
- `apps/web/scripts/capture-shell-goldens.mjs` — captures/merges the 18 C1 shell + timeline + composer + live goldens.
- `apps/web/scripts/check-client-sync.mjs` — enforces the vendored `t3web.client` copies.
