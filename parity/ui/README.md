# L6 UI parity gate (`parity/ui/`)

Additive UI parity corpus layered on top of the L1–L5 ledger in [`parity/ledger.json`](../ledger.json)
(TCOD-3 / TCOD-5 / TCOD-7). Nothing in `parity/ui/` modifies `parity/goldens/`, `parity/ledger.json`,
or other L1–L5 parity files; feature IDs, status names, and telemetry stripping rules stay aligned
with `parity/ledger.json`.

## Files

| File | Layer | Contents |
| --- | --- | --- |
| `features.json` | L6.1 | 103 TCOD-3 features × 5 client surfaces (`web`, `desktop`, `mobile`, `mobile-nitro`, `cli`) = 515 cells. Each cell has `status`, `screens[]`, `components[]`, `tests[]`, `goldens[]`, `waiver`, `note`; applicable `mobile`/`mobile-nitro` cells also carry the optional `waivers[]` array referencing the approved Android surface waivers (cell status stays `unported` — iOS remains in scope). Current: 371 `unported`, 9 `partial` (C1 web shell cells), 130 `not-applicable` (surface not listed upstream), 5 `stripped` (F-SETTINGS-05, telemetry hard rule); 166 Android portion waiver refs (83 `mobile` + 83 `mobile-nitro`). |
| `browser-tests.json` | L6.4 | Disposition skeleton for all 241 `apps/web/src/**/*.browser.test.{ts,tsx}` files (`pending`, ~1,191 test blocks). Dispositions: `pending` → `ported` \| `logic-moved` \| `acceptance` \| `waived`. |
| `waivers.json` | L6.5 | Explicit waivers; each entry requires `id`, `scope`, `feature`, `surface`, `reason`, `owner`, `reviewDate` (`YYYY-MM-DD`), `status`. Currently 2 approved Android surface waivers: `waiver-android-mobile` (`surface: mobile`) and `waiver-android-mobile-nitro` (`surface: mobile-nitro`), owner Thanh, reviewDate 2028-01-02. |
| `goldens/web/` | L6.3 | Demo web goldens `web/home` (`home.png`, `home.a11y.json`) and `web/ui-kit` (`ui-kit.png`, `ui-kit.a11y.json`), plus `manifest.json` with sha256 checksums. |
| `scripts/validate-ui-ledgers.mjs` | CI | Dependency-free validator for all ledgers + golden checksums. |
| `scripts/capture-goldens.mjs` | L6.3 | Capture (`--check` to verify) the demo web golden via headless Chromium. |
| `scripts/render-web.mjs` | L6.3 | Headless Chromium render helper (screenshot + optional a11y tree). |
| `scripts/a11y-snapshot.mjs` | L6.3 | Accessibility-tree snapshot helper (role/name/level/href/live tree from the DOM). |
| `scripts/lib/web-golden.mjs` | — | Shared helpers: start `blood/target/webhost-server`, load `playwright-core`, settle the page, walk the a11y tree. |

## Status vocabulary

`features.json` uses the `parity/ledger.json` statuses plus UI-specific ones:

- `unported` — applicable surface cell with no Blood implementation yet (initial state).
- `partial` — some screens/components/tests/goldens landed; list them in the cell arrays.
- `ported` — implemented and covered by L6.2 tests + L6.3 goldens; list evidence in the cell arrays.
- `waived` — explicit waiver; the cell's `waiver` id must exist in `waivers.json` (approved, not expired).
- `deferred` — scheduled for a later phase (mobile / mobile-nitro default to C3).
- `stripped` — excluded by the telemetry hard rule (`F-SETTINGS-05`); no tests or goldens.
- `not-applicable` — surface is not listed for this feature in the upstream TCOD-3 inventory.

**Portion waivers (`waivers[]`):** a cell can reference one or more approved waivers in its optional `waivers` array without changing `status` — used for the Android portion of the `mobile` and `mobile-nitro` surfaces (`waiver-android-mobile`, `waiver-android-mobile-nitro`). The cell stays `unported` because iOS remains in scope for the mobile phase (mobile/mobile-nitro last). Whole-cell waivers still use `status: "waived"` + `waiver: "<id>"`.

`browser-tests.json` dispositions: `pending`, `ported` (semantic behavior ported against the Blood UI
driver; `replacement` names the Blood test id), `logic-moved` (pure logic moved to a Blood unit test),
`acceptance` (rewritten as a Blood web/desktop acceptance test), `waived` (DOM-implementation-specific;
needs `reason`, `replacement`, and a `browser-test` waiver in `waivers.json`).

## Android out of parity (waived surface)

Per CREW.md / Thanh (2027-01-02): **Android is removed from the feature/build parity requirement**; future Android support is to be delivered by **native/pure Blood**. In `parity/ui/`:

- `waivers.json` holds two approved surface-scoped waivers: `waiver-android-mobile` (`surface: "mobile"`) and `waiver-android-mobile-nitro` (`surface: "mobile-nitro"`), owner `Thanh`, reason `Android out of feature/build parity requirement; future native/pure Blood`, reviewDate `2028-01-02`.
- Every applicable `mobile` and `mobile-nitro` cell (83 each, 166 total) references its surface waiver in `waivers[]`; no cell status changes and **iOS is not waived** — iOS remains in scope for the mobile phase (mobile/mobile-nitro last). `F-SETTINGS-05` stays `stripped` (telemetry hard rule unchanged).
- `features.json#androidWaiver` records the note/waiver ids and `summary.androidWaivedCells` counts the 166 references. The L1–L5 ledger (`parity/ledger.json#waivers`) records the matching `waiver-android-2027-01-02` and marks Android-only tests/build steps/source areas waived.

## Validator (CI job `ui-parity-ledger`)

```sh
node parity/ui/scripts/validate-ui-ledgers.mjs
```

Checks (currently 12,862 checks):

- `features.json`: 103 features in TCOD-3 order, exact 5-surface cells, status/waiver rules,
  applicability vs upstream surfaces, stripped features (`F-SETTINGS-05` from `parity/ledger.json`),
  `ported`/`partial` evidence, optional cell `waivers[]` references (id exists, surface/feature match,
  approved surface waivers cover every applicable cell of that surface), `androidWaiver` block and
  `summary.androidWaivedCells` counts, summary counts.
- `browser-tests.json`: exactly the 241 `*.browser.test.{ts,tsx}` files on disk under `apps/web/src`,
  sorted/unique, disposition rules, waiver references, summary counts.
- `waivers.json`: schema, unique ids, valid scopes/surfaces/features, non-empty reason/owner,
  `YYYY-MM-DD` review date, approved-but-expired failure, cross-references from cells/tests, every
  approved surface/cell/feature waiver referenced by at least one cell.
- `goldens/web/manifest.json`: files exist and sha256 checksums match the committed golden.

## Golden harness (CI job `ui-goldens`)

Build the web host first (Blood 0.0.28; `BLOOD_WASM_LD` required on Mikasa):

```sh
blood/apps/web/scripts/build.sh
node parity/ui/scripts/capture-goldens.mjs          # capture web/home + web/ui-kit into parity/ui/goldens/web/
node parity/ui/scripts/capture-goldens.mjs --check  # re-capture + compare a11y trees (exact) and PNG sha256
```

Ad-hoc renders / a11y snapshots (start `blood/target/webhost-server` automatically unless `--base` is passed):

```sh
node parity/ui/scripts/render-web.mjs --url /settings/general --out /tmp/settings.png --a11y /tmp/settings.a11y.json
node parity/ui/scripts/a11y-snapshot.mjs --url / --out /tmp/home.a11y.json
```

`playwright-core` is resolved from `PLAYWRIGHT_CORE`, `node_modules`, or the Mikasa cache path
`/Users/bangedorrunt/workspace/hachiko/terminal/node_modules/playwright-core` (1.65.2 +
`chromium_headless_shell-1255`). The page is settled deterministically (hydration marker
`data-bw-hydrated="1"`, SSE `hello` frame `connected`, animations/transitions disabled, fixed
1280×900 viewport, `en-US`, `UTC`, `reducedMotion: reduce`).

The demo goldens are a skeleton for the L6.3 pipeline: `web/home` covers the initial shell and
`web/ui-kit` covers the `/ui-kit` design-token + primitive demo route (theme/locale/controls state).
A11y trees compare exact; screenshots compare by sha256 on the same environment (a thresholded
pixel-diff tool is a follow-up). Native `pkg/ui`
goldens (desktop/mobile) will use `--headless-render` / `present_offscreen` in C2/C3 and add
`goldens/native/` with the same manifest/checksum shape.

## Flipping entries

1. Implement/port the screen or test; add its ids to the cell's `screens`/`components`/`tests`/`goldens`.
2. Set the cell `status` to `partial`/`ported`/`deferred` (or `waived` with a waiver id; keep the `waivers[]` Android portion references intact on `mobile`/`mobile-nitro` cells).
3. For browser tests, set `disposition` + `category` + `replacement` (and `reason` for `waived`).
4. Re-run `node parity/ui/scripts/validate-ui-ledgers.mjs` and commit with the implementation PR.
