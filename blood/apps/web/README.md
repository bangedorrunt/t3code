# `blood/apps/web` — t3code web client foundation (C0 slices 1–2)

Minimal Blood web client built on `anomalyco/blood-web` pinned at
`9c1cdb0d2d75698029ccb1a8493283bfba56f726`, wired as `.Git` dependencies in each package's
`package.blood` plus the committed workspace `blood/package.lock`. Shared host helpers live in
`blood/packages/web-host` (`webhost` package).

## Packages

| Package | Name | Caps | Role |
| --- | --- | --- | --- |
| `contract/` | `t3web.contract` | `[]` | Route table (47 addressable URLs from the 49 upstream route files, 29 settings routes), typed RPC descriptors (`/rpc/echo` JSON, `/rpc/echo-wire` Wire), `LiveEvent`, island `Props`. |
| `ui/` | `t3web.ui` | `[]` | Single root `web.App` shell + scoped stores (`shell.blood`, `session.blood`, `threads.blood`, `uikit_demo.blood`). SSR on native, zero-import wasm32 in the browser. Depends on `i18n` + `ui_kit`. |
| `wasm/` | `t3web.wasm` | `[]` | Thin cdylib entry exporting `bw_call` → `web.host.dispatch(t3web.ui.app(), …)`. |
| `server/` | `t3web.server` | Clock/Env/Fs/Net/Process/Random/Scheduler/Stdio | Native `pkg/http` host: SSR shell for every route, `web.http.page` island mount, embedded `web.runtime` JS, `/assets/{app.wasm,app.css,ui-kit.css,ui-fonts.js}`, `/assets/fonts/{inter.woff2,meslo.woff2}`, typed JSON + Wire RPC, SSE `/live` subscription, `/__health`, `X-Blood-Contract`. |
| `public/` | — | — | `app.css` (shell, sidebar, cards, live pill, `/ui-kit` demo layout) + `fonts/` (Inter variable woff2, MesloLGS NF subset woff2). |

## Build, run, test

```sh
cd blood
export BLOOD_WASM_LD=/Users/bangedorrunt/.rustup/toolchains/1.99.1-aarch64-apple-darwin/lib/rustlib/aarch64-apple-darwin/bin/gcc-ld/wasm-ld
blood check --all-errors
blood test --engine native            # 52 tests: i18n 8 + ui-kit 5 + contracts/webhost/t3web.ui

apps/web/scripts/build.sh             # target/app.wasm + target/webhost-server (prod; --dev for fast dev)
node apps/web/scripts/smoke.mjs       # 39 headless-Chromium checks (spawns the server itself)
```

Manual run:

```sh
./target/webhost-server --port 0 --port-file target/port.txt --root . --wasm target/app.wasm
# then open http://127.0.0.1:<port>/ (or any of the 47 routes, e.g. /settings/general, /threads/local/demo)
# demo route: http://127.0.0.1:<port>/ui-kit (theme/appearance + locale switchers, primitives showcase)
```

## What the slice demonstrates

- **SSR per route** (no-JS readable): `/`, `/settings/general`, `/threads/local/demo`, … all render
  the shell + route title/path; the island is mounted with `web.http.page(head, .Island, gzip)` and
  the strict island CSP.
- **Hydration** (`data-bw-hydrated="1"`) of the single root `web.App` (`web-app` island).
- **Typed RPC**: JSON (`POST /rpc/echo`) and Wire (`POST /rpc/echo-wire`) mutations with 422 domain
  errors (`{"reason":"empty_name"}`), CSRF-checked same-origin fetch.
- **Live subscription**: SSE `/live` (`Subs.events("live", "/live", events: ["hello","update"])`);
  server pushes `hello` on subscribe and `update` after each successful echo RPC; a second tab
  receives updates published by the first.
- **Single-root shell + scoped stores** (prototype for decision 4b): `shell.Store` (route, sidebar,
  theme, counter), `session.Store` (name draft, JSON/Wire mutations, live status/seq/message),
  `threads.Store` (`web.Keyed<str, Draft>` per-thread drafts). Route changes go through
  `Subs.route` without reloading or remounting; shell state and thread drafts survive route
  round-trips.
- **Route table**: 47 addressable upstream URL routes (`api.sample_routes()`), 29 settings routes,
  plus `NotFound` and the additive `/ui-kit` demo route (`Route.UiKit`); `web.Route`
  `parse`/`href` round-trip tested for all 47 upstream routes.
- **Design system + i18n (slice 2)**: `/ui-kit` renders the `ui_kit` primitives inside a
  `[data-theme-id]` token scope with 5 theme buttons, a light/dark toggle and an 11-locale tab
  switcher; real catalog keys from `i18n` label the buttons, locale tabs and sample strings.
  `apps/web/public/fonts/{inter.woff2,meslo.woff2}` are registered by `/assets/ui-fonts.js` via the
  FontFace API; `/assets/ui-kit.css` serves `ui_kit.all_css()` (tokens + icon masks + components).

## Dev loop (HMR)

`web.dev` in the pinned blood-web is coupled to `examples/fullstack-todo` (contract hash paths +
`/__bw_dev/todo.wasm`). Decision (a): keep a local patch file (`blood/patches/blood-web-dev.patch`)
applied to a local checkout via `blood/tools/apply-blood-web-patch.mjs`; no upstream PR without user
approval.

```sh
apps/web/scripts/dev.sh --port 8545   # materializes blood/.blood-web, builds target/t3web-dev, runs supervisor
```

Verified with the patched supervisor (13/13 checks): dev page hydrated through the proxy port,
`#hmr-badge` connected, WASM swap ~0.4 s with state preserved (`count` kept, no reload),
CSS swap (`/assets/app.css?v=N`, computed `--accent`), server child swap (SSR greeting changes
through the stable port). In dev mode the server serves `blood-boot.<hash>.js` (dev bundle with
`BW_DEV` swap support) plus `/__bw_dev/blood-dev.js` and an `#hmr-badge` element.

Without HMR, `apps/web/scripts/build.sh` (wasm ~2–5 s, server ~2 s) + `smoke.mjs`, or
`build.sh --dev` for faster incremental builds.

## Related tooling

- `blood/tools/apply-blood-web-patch.mjs` — materialize pinned checkout + apply the dev patch.
- `blood/tools/i18n-export.mjs` — GT catalogs → intermediate JSON export (manifest + per-locale
  messages; 12,052 keys × 11 locales at current head).
- `blood/tools/i18n-codegen.mjs` — GT catalogs → generated `blood/packages/i18n/src/catalog_data.blood`
  + parity fixtures (`--check`).
- `blood/tools/ui-kit-codegen.mjs` — `themePalettes.ts` + `apps/web/src/index.css` + Lucide SVG icons
  → generated `ui-kit` token/icon data + fixtures (`--check`).
- `parity/ui/` — L6 UI parity ledgers, validator, golden harness (`validate-ui-ledgers.mjs`,
  `capture-goldens.mjs`, `render-web.mjs`, `a11y-snapshot.mjs`).
