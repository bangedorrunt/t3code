# `blood/packages/ui-kit` — t3code design tokens, fonts, icons, and blood-web primitives (C0 slice 2)

Design system package for Blood clients. Token/icon data is generated from the upstream t3code
sources; component CSS is scoped to `.ui-*` and `[data-theme-id]` so it never restyles existing app
chrome. Depends on `web` (`anomalyco/blood-web` pinned at `902671ab`).

## Tokens & generation

`blood/tools/ui-kit-codegen.mjs` generates `src/tokens_data.blood`, `src/icons_data.blood` and
`fixtures/ui_kit_vectors.json` from:

- `packages/shared/src/themePalettes.ts`: 5 built-in themes (`t3-chat`, `grove`, `ocean`, `ember`,
  `iris`) × light/dark × 61 color roles (`--app-theme-*`), labels, role variable names.
- `apps/web/src/index.css`: 30 structural tokens (`--radius`, `--control-radius`, `--font-sans`,
  `--font-mono`, type scale, insets, z-index, glass, workspace geometry; dark overrides for
  scrollbar/glass) and 56 semantic aliases (`--background: var(--app-theme-canvas)`, etc.).
- `icons/*.svg`: 22 Lucide icons (ISC, `icons/LICENSE`, lucide-static v1.98.0) as inline SVG specs
  plus per-icon CSS mask data URIs for `.ui-btn--icon-<name>::before`.

Run `node blood/tools/ui-kit-codegen.mjs` to regenerate; `--check` verifies generated files.

| File | Contents |
| --- | --- |
| `src/tokens.blood` | `ThemeColors`, `StructuralTokens`, `ThemeDef`, `builtin_themes`, `theme`, `colors_for`, `role_variable`, `css_variables` (61 + 56), `structural_css_vars`, `css_selector`, `css_block`, `tokens_css` (structural vars on `[data-theme-id]`/`.dark` + 5 themes × light/dark; prepends bundled `"MesloLGS NF"` to `--font-mono`). |
| `src/css.blood` | `components_css()` and `all_css()` = tokens + icon masks + component rules. Served at `/assets/ui-kit.css`. |
| `src/fonts.blood` | `FontFaceSpec`, `font_faces()` (`/assets/fonts/inter.woff2` Inter Variable 100–900, `/assets/fonts/meslo.woff2` MesloLGS NF 400), `font_sans_stack`, `font_mono_stack`, `fontface_script()` (FontFace API registration). |
| `src/icons.blood` | `IconSpec`, `icons()`, `icon_names()`, `icon_spec()`, `has_icon()`, `icon_svg()` (inline `<svg aria-hidden="true">`), `icon_html()` (`web.Html.trusted`). |
| `src/button.blood` | `button` — 5 variants (primary/secondary/outline/ghost/destructive) × 4 sizes (md/sm/lg/icon), optional icon via CSS mask class, loading spinner + `aria-busy`, disabled, accessible name via label/aria_label. |
| `src/field.blood` | `text_field` — label + input + hint/error note, optional leading icon, all `web.FieldKind`s, `aria-invalid` on error, `M: std.Storable`. |
| `src/switch.blood` | `switch_row` (`role="switch"`, `aria-checked`, visible label) and `checkbox` (`role="checkbox"`, `aria-checked`) — state-driven toggle messages. |
| `src/tabs.blood` | `tabs` — `role="tablist"`/`tab`/`tabpanel`, `aria-selected`, `aria-controls`/`aria-labelledby` ids, per-item messages, caller panel closure. |
| `src/dialog.blood` | `dialog` — backdrop + `role="dialog"` `aria-modal="true"`, `aria-labelledby`/`aria-describedby`, close button, content slot (caller renders body + `.ui-dialog-actions`). |
| `src/popover.blood` | `popover` — trigger with `aria-haspopup`/`aria-expanded`/`aria-controls`, non-modal `role="dialog"` panel, state-driven via `PopoverProps.open`. |
| `src/toast.blood` | `toast_region` — `role="region"` + `role="status"` stack, tone classes, `aria-live` polite/assertive, per-toast dismiss button. |
| `src/badge.blood` | `badge` — 5 tone pill. |
| `src/ui_kit_tests.blood` | 5 tests: token parity vs fixture (610 color checks + structural/aliases), CSS output + fonts, icons + mask CSS, primitive markup/dispatch via `web.TestApp` (button/field/switch/checkbox/badge; tabs/dialog/popover/toast). |

## Usage

```blood
v.div(class: "ui-demo") { v =>
    v.attr("data-theme-id", "grove")
    ui_kit.button(mut v, "save", "Save", .Save, ui_kit.ButtonProps { variant: .Primary, icon: "check" })
    ui_kit.text_field(mut v, "name", s.name.clone(), props, { move text => .Name(move text) })
    ui_kit.switch_row(mut v, "notify", ui_kit.SwitchProps { label: "Notifications", on: s.on }, .ToggleNotify)
}
```

Apply theme tokens by setting `data-theme-id="<id>"` (and `class="dark"` for dark) on a root
element; serve `ui_kit.all_css()` at `/assets/ui-kit.css` and register fonts with
`ui_kit.fontface_script()`. See `blood/apps/web/ui/app.blood` (`draw_uikit_demo`) for the `/ui-kit`
demo route (theme/appearance + locale switchers, all primitives, icons, fonts, swatches).

## Blood web closure constraints (why the API is shaped this way)

blood-web 0.0.28 closures passed to `v.el`/`v.div` may capture read params, Copy values and
`M: std.Clone + std.Storable` messages via `.clone()`, but not locals/closure params; `v.on_click`
must be the last call in its closure; `v.field`'s `send` closure must be passed at top level (no
wrapper closure). Primitives therefore take message values (`msg: M`), props structs, and `move`
state-driven flags instead of callbacks. Props struct literals passed to `text_field` inside a
View closure must be bound to a local first.

## Tests

```sh
cd blood && export PATH="$HOME/.blood/toolchains/v0.0.30:$PATH"
blood test --engine native   # includes the 5 ui-kit tests
node ../tools/ui-kit-codegen.mjs --check
```

## Notes / gaps

- 8 interactive/data primitives (button, text_field, switch, checkbox, tabs, dialog, popover,
  toast) + presentational `badge`; no tooltip/select/menu primitives yet (C1).
- No dark-mode media query or system-theme auto-switch in tokens_css (caller picks `dark`);
  custom themes/theme import-export and custom CSS sandboxing are C1.
- Icons are a 22-glyph subset of Lucide; extend `icons/*.svg` + rerun codegen as needed.
- Fonts are bundled subsets (Inter variable woff2 from the launch-video asset; MesloLGS NF
  subset via pyftsubset); no font-face fallback metrics tuning yet.
