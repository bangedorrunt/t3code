# `blood/packages/i18n` — t3code i18n runtime + generated catalogs (C0 slice 2)

Pure Blood package (`caps: []`, usable native + wasm32) implementing the t3code client i18n
runtime over General Translation (GT) compiled catalogs for all 11 supported locales:
`en`, `de`, `es`, `fr`, `ja`, `ko`, `pl`, `pt-BR`, `ru`, `sv`, `zh`.

## Data

`blood/tools/i18n-codegen.mjs` reads `apps/web/src/i18n/translations/*.json` + `gt.config.json` and
generates:

- `src/catalog_data.blood` (~8.3 MB raw string data): sorted 16-char hashed keys, per-locale
  6-hex-char byte-offset tables, and one encoded message line per key/locale (`s<text>` for plain
  strings, `j<JSON>` for GT compiled templates), plus FNV-1a64 fingerprints and manifest constants
  (`KEY_COUNT = 12052`, 11 locales, `DEFAULT_LOCALE = "en"`).
- `fixtures/i18n_vectors.json`: manifest/fingerprints, GT oracle render vectors (1,342), CLDR
  plural vectors (704), locale-resolution oracle vectors (1,348), web-locale selection vectors (16),
  language names (11), and key samples.

Run `node blood/tools/i18n-codegen.mjs` to regenerate; `--check` verifies generated files are
current.

## Modules

| File | Contents |
| --- | --- |
| `src/locale.blood` | BCP 47 normalization, supported-locale matching, `resolve_locale_selection`, `resolve_locale`, `resolve_web_locale_selection`, `native_language_name`, `english_language_name`, `language_search_terms`, `is_rtl`, `direction`, `resolve_catalog_locale`. Port of `packages/client-runtime/src/locales.ts` + `apps/web/src/i18n/locales.ts`. |
| `src/plural.blood` | `PluralCategory` (Zero/One/Two/Few/Many/Other) and `plural_category(locale, n, ordinal)` with CLDR rules for the 11 locales (ordinals for en/fr/sv). |
| `src/message.blood` | GT compiled-message renderer: named variables (`[name]`), `[name,"plural"\|"selectordinal"\|"select", branches]` with exact `=<n>` matches, `{i,v}` slots, `{t,i,c}` elements (flattened to child text), and `{t,i,d:{b,t}}` plural/select components. |
| `src/catalog.blood` | `KeyId`, `Catalog` (`load`, `default`, `len`, `key_at`, `index_of` binary search, `has_key`, `pre_resolve`, `message_at`, `t_at`, `render_key`, `t`), plus `fnv1a64`/`fnv1a64_hex`. |
| `src/i18n_tests.blood` | 8 tests: fingerprints/key table/pre-resolution for all 12,052 keys, GT render vectors, plural vectors, locale resolution + web locale vectors, language names/RTL, and runtime edge cases. |

## Usage

```blood
let cat = i18n.Catalog.load("de")
let text = i18n.Catalog.t(cat, "6e7fa052106bdfa7", i18n.Vars.new())   // "Speichern"
let id = i18n.Catalog.pre_resolve(cat, "6e7fa052106bdfa7")            // Option<KeyId>
let label = i18n.native_language_name("pt-BR")                        // "Português (Brasil)"
let locale = i18n.resolve_locale("system", ["de-AT", "en"], i18n.catalog_data.locales(), "en")
```

`Catalog.load` is cheap (three raw-string slices); hold a `Catalog` for repeated lookups. Unknown
keys render as the key itself; unknown locales fall back to `en`.

## Tests

```sh
cd blood && export PATH="$HOME/.blood/toolchains/v0.0.30:$PATH"
blood test --engine native   # includes the 8 i18n tests
```

## Notes / gaps

- The 8.3 MB catalog data is embedded in the wasm island when `t3web.ui` depends on `i18n`
  (app.wasm ~8.6 MB); per-locale splitting or lazy loading is a C1 follow-up.
- Key count at current `blood` head is 12,052 (TCOD-10's export note said 12,043).
- Server-side strings remain English; the demo locale switcher operates on the client island.
