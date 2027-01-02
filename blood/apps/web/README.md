# `blood/apps/web` — t3code web client (C1 slice 2)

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

## Packages

| Package | Name | Caps | Role |
| --- | --- | --- | --- |
| `contract/` | `t3web.contract` | `[]` | 49-file upstream route table (47 addressable URLs, 29 settings routes, 2 pathless layouts), `parse_path`/`path_of`/`route_id`/`title`, typed RPC descriptors (`/rpc/echo` JSON, `/rpc/echo-wire` Wire), `LiveEvent`, island `Props`, orchestration request/command builders. |
| `client/` | `t3web.client` | `[]` | Pure subset of `packages/client-runtime` vendored into the zero-import island: `state`, `query_cache`, `selectors`, `subscriptions`, `command_queue` (namespace rewritten `client_runtime.` -> `t3web.client.`) plus `wire_impl.blood` adding `web.Wire` codecs so stores live in the island's HMR state tape. `apps/web/scripts/check-client-sync.mjs` verifies the copies stay byte-identical modulo the namespace rename. |
| `ui/` | `t3web.ui` | `[]` | Single root `web.App` (`app.blood`) owning scoped stores: `shell` (route + sidebar), `appearance` (theme/mode/locale), `session` (RPC echo + live status), `threads` (keyed drafts), `workspace` (query cache, selector cache, subscription multiplexer, command queue, rows/messages/timeline rows/windowing/stick-to-bottom/pending dispatch jobs), `demo` (`/ui-kit`). Views: `thread_view.blood`, `settings_view.blood`, `appearance_view.blood`, `uikit_view.blood`; `markdown.blood` (`t3web.mdview`: markdown -> trusted HTML, syntax highlight, math SVG, mermaid SVG); `timeline.blood` (`t3web.timeline`: projection -> ordered message/turn-item rows + attachments + windowing helpers); strings via `strings.blood` (i18n catalogs). Deps: `md`, `syntax`, `math.tex`, `mermaid` (pure Blood packages). SSR on native, zero-import wasm32 in the browser. |
| `wasm/` | `t3web.wasm` | `[]` | Thin cdylib entry exporting `bw_call` -> `web.host.dispatch(t3web.ui.app(), …)`. |
| `server/` | `t3web.server` | Clock/Env/Fs/Net/Process/Random/Scheduler/Stdio | Native `pkg/http` host: SSR shell for every route, `web.http.page` island mount, embedded `web.runtime` JS, `/assets/{app.wasm,app.css,ui-kit.css,ui-fonts.js,timeline-preview.svg}`, `/assets/fonts/{inter.woff2,meslo.woff2}`, typed JSON + Wire echo RPC, SSE `/live`, `/__health`, `X-Blood-Contract`, and the local mock orchestration backend (`mock.blood`) at `/rpc/orchestration.subscribeShell`, `/rpc/orchestration.subscribeThread`, `/rpc/orchestration.dispatchCommand`. |
| `public/` | — | — | `app.css` (shell layout + components + timeline markdown/code/token/math/mermaid/activity styles on ui-kit tokens, reduced-motion handling, 8-bit rounded border tokens for deterministic renders), `timeline-preview.svg` (seeded inline-image asset), `fonts/` (Inter variable woff2, MesloLGS NF subset woff2). |

## Build, run, test

```sh
cd blood
export PATH="$HOME/.blood/toolchains/v0.0.30:$PATH"          # pin 0.0.30 (default ~/.blood/bin/blood is 0.0.23)
export BLOOD_WASM_LD="$HOME/.rustup/toolchains/1.99.1-aarch64-apple-darwin/lib/rustlib/aarch64-apple-darwin/bin/gcc-ld/wasm-ld"
blood check --all-errors
blood test --engine native            # 657 workspace tests, all green
blood test 't3web.ui' --engine native              # 21 shell/thread/timeline/markdown/appearance/route tests
blood test 't3web.mock_tests' --engine native      # 6 mock backend contract + showcase timeline tests
blood test 't3web.client.wire_impl_tests' --engine native  # 5 Wire round-trip tests

apps/web/scripts/build.sh             # target/app.wasm + target/webhost-server (prod; --dev for fast dev)
node apps/web/scripts/smoke.mjs       # 100 headless-Chromium checks (spawns the server itself)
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
node parity/ui/scripts/validate-ui-ledgers.mjs            # 103 features / 515 cells, 10 web goldens
node parity/ui/scripts/capture-goldens.mjs --check        # web/home + web/ui-kit
node blood/apps/web/scripts/capture-shell-goldens.mjs --check  # shell + timeline goldens (8)
```

`capture-goldens.mjs` rewrites `parity/ui/goldens/web/manifest.json` with the two C0 goldens; run
`capture-shell-goldens.mjs` afterwards (without `--check`) to merge the eight shell/timeline goldens
back in (`web/settings-appearance`, `web/settings-index`, `web/thread`, `web/settings-diagnostics`,
`web/timeline-light`, `web/timeline-dark`, `web/timeline-code`, `web/timeline-tools`).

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
- **Composer**: keeps per-thread drafts in `threads.Store` across route round-trips, sends via
  `orchestration.dispatchCommand` (`message.dispatch`) with an optimistic patch in
  `t3web.client.CommandQueue`, confirms at shell snapshot sequence, and applies server thread
  snapshots + shell updates from SSE. Errors show a localized banner with retry.
- **New thread**: `/new` form dispatches `thread.create` through the command queue, navigates to
  `/threads/local/thread-local-N`, loads the created empty thread and lets the composer send to it.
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
- **Tests + goldens**: 21 `t3web.ui` tests (route table, SSR, appearance store, thread list/view,
  markdown rendering, timeline projection, rich timeline DOM, windowing/stick-to-bottom, streaming
  SSE updates, composer queue, new thread, errors/retries, SSE lifecycle, drafts, diagnostics, ui-kit
  demo), 6 `t3web.mock_tests` (contract schema validation of seeds/subscriptions/commands plus the
  showcase timeline seed), 5 `t3web.client.wire_impl_tests` (Wire round-trips for QueryCache,
  Multiplexer, CommandQueue, SelectorCache, optimistic patches), 100 headless smoke checks, and 10
  deterministic web goldens (including timeline light/dark/code/tools states).

## Local backend (mock) methods served

`apps/web/server/mock.blood` (`t3web.mock`) keeps a deterministic in-memory `MockState` seeded with
4 active threads (`thread-welcome`, `thread-appearance`, `thread-routes`, and `thread-showcase` —
the timeline showcase with 2 markdown messages, 2 attachments, a streaming assistant reply and 15
turn items covering every row kind), 1 archived thread, 1 project (`project-1`) and `seq = 10`;
timestamps derive from `seq` so native tests and goldens are stable. Every payload is validated
against the real `contracts` orchestrationV2 schemas (`decode_named`) before being returned or
applied.

| Route | Contract method | Behavior |
| --- | --- | --- |
| `POST /rpc/orchestration.subscribeShell` | `orchestration.subscribeShell` | Validates `OrchestrationV2SubscribeShellInput`; returns a `snapshot` stream item with `schemaVersion`, `snapshotSequence`, active `threads`, `archivedThreads`, `projects`. |
| `POST /rpc/orchestration.subscribeThread` | `orchestration.subscribeThread` | Validates `OrchestrationV2SubscribeThreadInput`; returns a `snapshot` stream item (`thread` projection + `messages` + `turnItems` + `visibleTurnItems`, including attachments and `streaming` flags) or 404 `thread_not_found`. |
| `POST /rpc/orchestration.dispatchCommand` | `orchestration.dispatchCommand` | Validates `OrchestrationV2Command`; supports `message.dispatch` (idempotent on `messageId`, appends message, bumps timestamps, emits `shell` + `thread` SSE events), `thread.create`, `thread.archive`, `thread.unarchive`, `thread.delete`, `thread.stop`; 422 invalid/unsupported, 404 missing, 409 duplicate. |
| `GET /live` | SSE `Subs.events` | Sends `hello` (`LiveEvent{seq,kind:"hello",message:"connected"}`) + initial `shell` snapshot on subscribe; publishes `shell`/`thread` frames from dispatch commands and `update` frames from echo RPCs. |
| `POST /rpc/echo`, `/rpc/echo-wire` | typed JSON/Wire echo | Demo mutations used by `/settings/diagnostics`; 422 `empty_name` on empty name; successful echo bumps live seq and publishes `update`. |

No real provider/LLM, persistence, filesystem or git operations are performed by the mock; state
resets on server restart. `message.dispatch` SSE frames reuse the current live seq id (only echo
RPCs call `LiveClock.next_seq`), which is enough for the diagnostics pill but not a full event log.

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
  produced ±1-channel AA differences between Chromium raster runs; all 10 goldens re-capture
  byte-identically and `capture-goldens.mjs --check` / `capture-shell-goldens.mjs --check` pass.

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
- Local mock backend serving the three orchestration methods with contract-valid payloads and the
  seeded `thread-showcase` timeline; workspace native tests (including 21 `t3web.ui` and 6
  `t3web.mock_tests`); 100 headless smoke checks; 10 deterministic web goldens; 12 web feature cells
  updated to `partial` (F-SETTINGS-01/02/04/06, F-THREADS-01/02/13, F-WEB-01, F-CLIENT-01,
  F-COMPOSER-01/02/08).

Still remaining for C1 (not in this slice):

- **Composer/rich text**: rich markdown editor, attachment upload/paste/drag-drop, mentions/citations,
  slash commands and skills, prompt suggestions/stash/recall, voice input/read-aloud, queue/steer
  while a run is working.
- **Timeline**: interactive approval actions, todo/plan actions, live streaming of tool output and
  reasoning chunks (beyond snapshot `streaming` flags), full diff/review viewer, checkpoint
  rewind/edit earlier prompt, subagent delegation controls, provider/model pickers and provider
  instance management, virtualization beyond the windowed DOM slice for thousands of rows.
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
- `apps/web/scripts/capture-shell-goldens.mjs` — captures/merges the eight C1 shell + timeline goldens.
- `apps/web/scripts/check-client-sync.mjs` — enforces the vendored `t3web.client` copies.
