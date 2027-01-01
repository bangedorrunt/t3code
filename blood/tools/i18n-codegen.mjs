#!/usr/bin/env node
// i18n codegen (C0 slice 2): GT catalogs -> generated Blood catalog data + parity fixtures.
//
// Reads apps/web/gt.config.json + apps/web/src/i18n/translations/<locale>.json (the same inputs as
// blood/tools/i18n-export.mjs) and writes:
//   blood/packages/i18n/src/catalog_data.blood     embedded Blood data (keys, offsets, messages x 11 locales)
//   blood/packages/i18n/fixtures/i18n_vectors.json manifest/fingerprints + render, plural and locale vectors
//
// The fixture vectors are produced by a JS oracle that mirrors GT's compiled-message runtime
// (renderTranslatedChildren / getPluralBranch / selectBranchKey) and Node's Intl.PluralRules; the
// Blood runtime is tested against them (blood/packages/i18n/src/*_tests.blood).
//
// Usage: node blood/tools/i18n-codegen.mjs [--check]
//   --check  fail if the generated files differ from what is on disk (CI / drift check)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../..");
const bloodDir = path.join(repoRoot, "blood");
const srcDir = path.join(repoRoot, "apps/web");
const outBlood = path.join(bloodDir, "packages/i18n/src/catalog_data.blood");
const outFixture = path.join(bloodDir, "packages/i18n/fixtures/i18n_vectors.json");
const checkMode = process.argv.includes("--check");

// ── Catalog loading (same rules as i18n-export.mjs) ──────────────────────────
const cfg = JSON.parse(fs.readFileSync(path.join(srcDir, "gt.config.json"), "utf8"));
const defaultLocale = cfg.defaultLocale;
const locales = [defaultLocale, ...cfg.locales];
const translationsDir = path.join(srcDir, "src/i18n/translations");
const catalogs = new Map();
for (const locale of locales) {
  const p = path.join(translationsDir, `${locale}.json`);
  if (!fs.existsSync(p)) {
    console.error(`i18n-codegen: missing catalog ${p}`);
    process.exit(1);
  }
  catalogs.set(locale, JSON.parse(fs.readFileSync(p, "utf8")));
}
const base = catalogs.get(defaultLocale);
const keys = Object.keys(base).sort();
const keySet = new Set(keys);
for (const [locale, cat] of catalogs) {
  const missing = keys.filter((k) => !(k in cat));
  const extra = Object.keys(cat).filter((k) => !keySet.has(k));
  if (missing.length > 0 || extra.length > 0) {
    console.error(`i18n-codegen: ${locale} key set differs from ${defaultLocale}: missing=${missing.length} extra=${extra.length}`);
    process.exit(1);
  }
}
if (!keys.every((k) => k.length === 16 && /^[0-9a-f]{16}$/.test(k))) {
  console.error("i18n-codegen: expected 16-char lowercase hex hashed keys");
  process.exit(1);
}

// ── Encoding ─────────────────────────────────────────────────────────────────
// Line-per-message encoding aligned to the sorted key table:
//   "s" + text   plain string message; "\\" -> "\\\\", "\n" -> "\\n"
//   "j" + JSON   template message (compact JSON of the GT compiled value)
// Every encoded message is one line (no literal newlines), so offsets index line starts.
const OFFSET_WIDTH = 6; // hex digits; 16^6 = 16 MiB max locale payload
function encodeValue(value) {
  if (typeof value === "string") {
    let out = "";
    for (let i = 0; i < value.length; i += 1) {
      const ch = value[i];
      if (ch === "\\") out += "\\\\";
      else if (ch === "\n") out += "\\n";
      else if (ch === "\r") out += "\\r";
      else if (ch === "\t") out += "\\t";
      else if (ch.charCodeAt(0) < 0x20) out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`;
      else out += ch;
    }
    return `s${out}`;
  }
  const json = JSON.stringify(value);
  if (json.includes("\n")) throw new Error("template JSON must not contain raw newlines");
  return `j${json}`;
}
function encodeLocale(cat) {
  const lines = [];
  for (const key of keys) lines.push(encodeValue(cat[key]));
  const data = lines.join("\n");
  const buf = Buffer.from(data, "utf8");
  const offsets = [];
  let pos = 0;
  for (const line of lines) {
    offsets.push(pos);
    pos += Buffer.byteLength(line, "utf8") + 1; // + newline separator
  }
  offsets.push(pos - 1); // end of last line (exclusive of trailing separator math: pos-1 is end of data)
  // pos = data bytes + 1 (the newline after the last line); last line ends at buf.length.
  offsets[offsets.length - 1] = buf.length;
  const offsetHex = offsets.map((o) => o.toString(16).padStart(OFFSET_WIDTH, "0")).join("");
  if (Buffer.byteLength(data, "utf8") >= 16 ** OFFSET_WIDTH) {
    throw new Error("locale payload exceeds OFFSET_WIDTH range");
  }
  return { data, offsets, offsetHex, bytes: buf.length };
}

const encoded = new Map();
for (const locale of locales) encoded.set(locale, encodeLocale(catalogs.get(locale)));
const keysRaw = keys.join("");

function fnv1a64(text) {
  const bytes = Buffer.from(text, "utf8");
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const b of bytes) {
    h ^= BigInt(b);
    h = (h * prime) & mask;
  }
  return h.toString(16).padStart(16, "0");
}
function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}
function rawLiteral(text) {
  let hashes = 1;
  while (text.includes(`"${"#".repeat(hashes)}`)) hashes += 1;
  const marks = "#".repeat(hashes);
  return `r${marks}"${text}"${marks}`;
}

// ── GT compiled-message oracle ───────────────────────────────────────────────
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const pluralRulesCache = new Map();
function pluralCategory(locale, n, ordinal) {
  const cacheKey = `${locale}:${ordinal ? "ordinal" : "cardinal"}`;
  let rules = pluralRulesCache.get(cacheKey);
  if (!rules) {
    rules = new Intl.PluralRules(locale, { type: ordinal ? "ordinal" : "cardinal" });
    pluralRulesCache.set(cacheKey, rules);
  }
  return rules.select(n);
}
function jsNumberText(n) {
  return String(n);
}
function isObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function hasOwn(o, k) {
  return Object.prototype.hasOwnProperty.call(o, k);
}
function varText(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "number") return jsNumberText(value);
  return String(value);
}
function selectPluralKey(locale, n, branches, ordinal) {
  const forms = Object.keys(branches);
  if (typeof n === "number" && Number.isFinite(n)) {
    const exact = `=${jsNumberText(n)}`;
    if (forms.includes(exact)) return exact;
  }
  const categories = forms.filter((f) => f !== "other" && !f.startsWith("="));
  if (categories.length > 0 && typeof n === "number" && Number.isFinite(n)) {
    const cat = pluralCategory(locale, n, ordinal);
    if (categories.includes(cat)) return cat;
  }
  return forms.includes("other") ? "other" : "";
}
function selectBranchKey(value, branches) {
  const s = value === undefined || value === null ? "" : String(value);
  if (hasOwn(branches, s)) return s;
  return hasOwn(branches, "other") ? "other" : "";
}
function renderNode(value, vars, locale, count) {
  if (typeof value === "string") return value;
  if (typeof value === "number") return jsNumberText(value);
  if (Array.isArray(value)) {
    if (value.length === 1 && typeof value[0] === "string" && IDENT.test(value[0])) {
      return varText(vars[value[0]]);
    }
    if (value.length === 3 && typeof value[0] === "string" && typeof value[1] === "string" && isObject(value[2])) {
      const name = value[0];
      const kind = value[1];
      const branches = value[2];
      if (kind === "plural" || kind === "selectordinal") {
        const n = vars[name];
        const key = selectPluralKey(locale, typeof n === "number" ? n : undefined, branches, kind === "selectordinal");
        if (!key) return "";
        return renderNode(branches[key], vars, locale, typeof n === "number" ? n : count);
      }
      if (kind === "select") {
        const key = selectBranchKey(vars[name], branches);
        if (!key) return "";
        return renderNode(branches[key], vars, locale, count);
      }
    }
    let out = "";
    for (const part of value) out += renderNode(part, vars, locale, count);
    return out;
  }
  if (isObject(value)) {
    if (typeof value.v === "string") {
      if (value.v === "#") return count === undefined ? "" : jsNumberText(count);
      const slot = `$${value.i}`;
      return varText(vars[slot]);
    }
    if (isObject(value.d) && isObject(value.d.b)) {
      const branches = value.d.b;
      const slot = `$${value.i}`;
      const raw = vars[slot];
      const kind = value.d.t === "p" || value.t === "Plural" ? "plural" : value.d.t === "o" || value.t === "Ordinal" ? "ordinal" : "select";
      let key;
      if (kind === "select") key = selectBranchKey(raw, branches);
      else key = selectPluralKey(locale, typeof raw === "number" ? raw : undefined, branches, kind === "ordinal");
      if (!key) return "";
      return renderNode(branches[key], vars, locale, typeof raw === "number" ? raw : count);
    }
    if (typeof value.t === "string" && "c" in value) {
      return renderNode(value.c, vars, locale, count);
    }
    return "";
  }
  return "";
}
function renderCompiled(value, vars, locale) {
  return renderNode(value, vars, locale, undefined);
}

// ── Vector generation ────────────────────────────────────────────────────────
// Collect structural facts about a message so fixtures can supply variables.
function collectFacts(value, facts) {
  if (Array.isArray(value)) {
    if (value.length === 1 && typeof value[0] === "string" && IDENT.test(value[0])) {
      facts.named.add(value[0]);
      return;
    }
    if (value.length === 3 && typeof value[0] === "string" && typeof value[1] === "string" && isObject(value[2])) {
      if (value[1] === "plural" || value[1] === "selectordinal") facts.plurals.add(value[0]);
      else if (value[1] === "select") facts.selects.set(value[0], Object.keys(value[2]));
      if (value[1] === "plural" || value[1] === "selectordinal" || value[1] === "select") {
        facts.named.add(value[0]);
        for (const branch of Object.values(value[2])) collectFacts(branch, facts);
        return;
      }
    }
    for (const part of value) collectFacts(part, facts);
    return;
  }
  if (isObject(value)) {
    if (typeof value.v === "string") {
      if (value.v !== "#") facts.slots.add(value.i);
      return;
    }
    if (isObject(value.d) && isObject(value.d.b)) {
      facts.slots.add(value.i);
      const isSelect = value.d.t === "s" || value.t === "Select";
      if (isSelect) facts.selects.set(`$${value.i}`, Object.keys(value.d.b));
      else facts.plurals.add(`$${value.i}`);
      for (const branch of Object.values(value.d.b)) collectFacts(branch, facts);
      return;
    }
    if ("c" in value) collectFacts(value.c, facts);
  }
}
function factsFor(value) {
  const facts = { named: new Set(), slots: new Set(), plurals: new Set(), selects: new Map() };
  collectFacts(value, facts);
  return facts;
}
function sampleVars(facts, count) {
  const vars = {};
  for (const name of facts.named) {
    if (facts.plurals.has(name)) vars[name] = count;
    else if (facts.selects.has(name)) {
      const branches = facts.selects.get(name).filter((b) => b !== "other");
      vars[name] = branches.length > 0 ? branches[0] : "other";
    } else vars[name] = "Ada";
  }
  for (const slot of facts.slots) {
    if (facts.plurals.has(`$${slot}`)) vars[`$${slot}`] = count;
    else if (facts.selects.has(`$${slot}`)) {
      const branches = facts.selects.get(`$${slot}`).filter((b) => b !== "other");
      vars[`$${slot}`] = branches.length > 0 ? branches[0] : "other";
    } else vars[`$${slot}`] = "Ada";
  }
  return vars;
}

const renderCases = [];
function pushRender(name, locale, key, vars) {
  const compiled = catalogs.get(locale)[key];
  const expected = renderCompiled(compiled, vars, locale);
  renderCases.push({ name, locale, key, vars, expected });
}

// 1. Plain-text messages: deterministic sample across all locales.
const textKeys = keys.filter((k) => typeof base[k] === "string");
const textStep = Math.max(1, Math.floor(textKeys.length / 12));
const sampledText = [];
for (let i = 0; i < textKeys.length && sampledText.length < 12; i += textStep) sampledText.push(textKeys[i]);
for (const key of sampledText) {
  for (const locale of locales) {
    renderCases.push({
      name: `text:${locale}:${key.slice(0, 6)}`,
      locale,
      key,
      vars: {},
      expected: catalogs.get(locale)[key],
    });
  }
}

// 2. Template messages: group by kind and test every locale.
const templateKeys = keys.filter((k) => typeof base[k] !== "string");
const groups = { named: [], plural: [], select: [], ordinal: [], elements: [], slots: [] };
for (const key of templateKeys) {
  const facts = factsFor(base[key]);
  const json = JSON.stringify(base[key]);
  if (json.includes('"selectordinal"')) groups.ordinal.push(key);
  else if (json.includes('"plural"') || json.includes('"t":"Plural"')) groups.plural.push(key);
  else if (json.includes('"select"') || json.includes('"t":"Select"')) groups.select.push(key);
  else if (facts.slots.size > 0 || json.includes('"t":"')) groups.elements.push(key);
  else groups.named.push(key);
}
const takeEven = (arr, n) => {
  const out = [];
  if (arr.length === 0) return out;
  const step = Math.max(1, Math.floor(arr.length / n));
  for (let i = 0; i < arr.length && out.length < n; i += step) out.push(arr[i]);
  return out;
};

for (const key of takeEven(groups.named, 8)) {
  const facts = factsFor(base[key]);
  for (const locale of locales) pushRender(`named:${locale}:${key.slice(0, 6)}`, locale, key, sampleVars(facts, 3));
}
const PLURAL_COUNTS = [0, 1, 2, 3, 5, 11, 21, 101];
for (const key of takeEven(groups.plural, 8)) {
  const facts = factsFor(base[key]);
  for (const locale of locales) {
    for (const count of PLURAL_COUNTS) {
      pushRender(`plural:${locale}:${key.slice(0, 6)}:${count}`, locale, key, sampleVars(facts, count));
    }
  }
}
for (const key of takeEven(groups.select, 6)) {
  const facts = factsFor(base[key]);
  for (const locale of locales) {
    const selectVars = [];
    for (const [name, branches] of facts.selects) {
      const vals = branches.filter((b) => b !== "other").slice(0, 2);
      if (!vals.includes("__unknown__")) vals.push("__unknown__");
      selectVars.push([name, vals]);
    }
    for (const [name, vals] of selectVars) {
      for (const value of vals) {
        const vars = sampleVars(facts, 2);
        vars[name] = value;
        pushRender(`select:${locale}:${key.slice(0, 6)}:${name}:${value}`, locale, key, vars);
      }
    }
  }
}
for (const key of takeEven(groups.ordinal, 4)) {
  const facts = factsFor(base[key]);
  for (const locale of locales) {
    for (const count of [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111]) {
      pushRender(`ordinal:${locale}:${key.slice(0, 6)}:${count}`, locale, key, sampleVars(facts, count));
    }
  }
}
for (const key of takeEven(groups.elements, 8)) {
  const facts = factsFor(base[key]);
  for (const locale of locales) pushRender(`element:${locale}:${key.slice(0, 6)}`, locale, key, sampleVars(facts, 2));
}
for (const key of takeEven(groups.slots, 4)) {
  const facts = factsFor(base[key]);
  for (const locale of locales) pushRender(`slot:${locale}:${key.slice(0, 6)}`, locale, key, sampleVars(facts, 2));
}

// 3. Plural categories from Node ICU across every supported locale.
const PLURAL_NUMBERS = [
  0, 1, 2, 3, 4, 5, 6, 10, 11, 12, 13, 14, 15, 20, 21, 22, 23, 24, 25, 100, 101, 102, 103, 111, 112, 113,
  1000, 1000000, 1.5, 2.5, 0.5, 10.5,
];
const pluralCases = [];
for (const locale of locales) {
  for (const ordinal of [false, true]) {
    for (const n of PLURAL_NUMBERS) {
      pluralCases.push({ locale, ordinal, n, category: pluralCategory(locale, n, ordinal) });
    }
  }
}

// 4. Locale resolution vectors from the real TS oracle (packages/client-runtime/src/locales.ts).
const tsLocales = await import(pathToFileURL(path.join(repoRoot, "packages/client-runtime/src/locales.ts")).href);
const localeCases = [];
const LOCALE_TAGS = [
  "en", "en-US", "en-GB", "EN_us", "de", "de-AT", "es-419", "fr-CA", "ja-JP", "ko", "pl-PL", "pt-BR", "pt-PT",
  "pt", "ru-RU", "sv-SE", "zh", "zh-CN", "zh-Hans", "zh-TW", "zh-Hant", "zh-HK", "zh-Hans-u-nu-latn", "ar",
  "ar-EG", "he", "fa-IR", "unknown", "", "  fr-FR  ", "de-u-co-phonebk", "zh-x-private",
];
const LANGUAGES = ["system", "en", "de", "es", "fr", "ja", "ko", "pl", "pt-BR", "ru", "sv", "zh", "ar", "zz"];
for (const language of LANGUAGES) {
  for (const tag of LOCALE_TAGS) {
    for (const supported of [locales, ["en", "de"], ["en", "zh"]]) {
      const expected = tsLocales.resolveLocaleSelection(language, [tag], supported, "en");
      localeCases.push({
        language,
        systemLocales: [tag],
        supported,
        expected: { catalogLocale: expected.catalogLocale, formattingLocale: expected.formattingLocale },
      });
    }
  }
}
// system follows a list of host locales; fallback when nothing matches.
localeCases.push({
  language: "system",
  systemLocales: ["zh-TW", "en-GB"],
  supported: locales,
  expected: (() => {
    const r = tsLocales.resolveLocaleSelection("system", ["zh-TW", "en-GB"], locales, "en");
    return { catalogLocale: r.catalogLocale, formattingLocale: r.formattingLocale };
  })(),
});
localeCases.push({
  language: "system",
  systemLocales: ["fr-FR", "fr"],
  supported: locales,
  expected: (() => {
    const r = tsLocales.resolveLocaleSelection("system", ["fr-FR", "fr"], locales, "en");
    return { catalogLocale: r.catalogLocale, formattingLocale: r.formattingLocale };
  })(),
});
localeCases.push({
  language: "system",
  systemLocales: [],
  supported: locales,
  expected: (() => {
    const r = tsLocales.resolveLocaleSelection("system", [], locales, "en");
    return { catalogLocale: r.catalogLocale, formattingLocale: r.formattingLocale };
  })(),
});
localeCases.push({
  language: "de",
  systemLocales: ["en-US"],
  supported: locales,
  expected: (() => {
    const r = tsLocales.resolveLocaleSelection("de", ["en-US"], locales, "en");
    return { catalogLocale: r.catalogLocale, formattingLocale: r.formattingLocale };
  })(),
});

// Web selection mirrors apps/web/src/i18n/locales.ts#resolveWebLocaleSelection.
function resolveWebLocaleSelection(language, browserLocales, systemLocales = []) {
  const catalogLocale = tsLocales.resolveLocale(language, systemLocales.length > 0 ? systemLocales : browserLocales, locales, defaultLocale);
  const keepEnglishRegion = language === defaultLocale && /^en(?:-|$)/i.test(browserLocales[0] ?? "");
  const formattingLocale = language === catalogLocale && !keepEnglishRegion ? language : null;
  return { catalogLocale, formattingLocale };
}
const webLocaleCases = [];
for (const [language, browserLocales, systemLocales] of [
  ["system", ["zh-TW", "en-GB"], []],
  ["de", ["en-US"], []],
  ["system", ["en-US", "fr-FR", "fr"], ["fr-FR", "fr"]],
  ["system", ["en-US", "fr-FR", "fr"], []],
  ["de", ["en-US", "fr-FR", "fr"], ["fr-FR"]],
  ["en", ["en-US"], []],
  ["en", ["en-GB"], []],
  ["en", ["fr-FR"], []],
  ["system", ["pt-PT"], []],
  ["system", ["pt-BR"], []],
  ["system", ["zh-Hant"], []],
  ["system", ["zh-Hans"], []],
  ["system", ["ar-EG"], []],
  ["system", ["ja-JP", "en"], []],
  ["system", [], []],
  ["zz", ["sv-SE"], []],
]) {
  webLocaleCases.push({
    language,
    browserLocales,
    systemLocales,
    expected: resolveWebLocaleSelection(language, browserLocales, systemLocales),
  });
}
const languageNameCases = locales.map((locale) => ({
  locale,
  native: tsLocales.nativeLanguageName(locale),
  searchTerms: tsLocales.languageSearchTerms([locale]),
}));

// ── Emit catalog_data.blood ──────────────────────────────────────────────────
const stats = {
  text: 0,
  templates: 0,
  withPlaceholders: 0,
  pluralMessages: 0,
  selectMessages: 0,
  ordinalMessages: 0,
};
for (const key of keys) {
  const v = base[key];
  if (typeof v === "string") {
    stats.text += 1;
    continue;
  }
  stats.templates += 1;
  const json = JSON.stringify(v);
  if (json.includes('"plural"') || json.includes('"t":"Plural"')) stats.pluralMessages += 1;
  if (json.includes('"select"') || json.includes('"t":"Select"')) stats.selectMessages += 1;
  if (json.includes('"selectordinal"')) stats.ordinalMessages += 1;
  const facts = factsFor(v);
  if (facts.named.size > 0 || facts.slots.size > 0) stats.withPlaceholders += 1;
}

const fingerprint = {
  keys: fnv1a64(keysRaw),
  offsets: {},
  messages: {},
  sha256: { keys: sha256(keysRaw), offsets: {}, messages: {} },
};
for (const locale of locales) {
  const enc = encoded.get(locale);
  fingerprint.offsets[locale] = fnv1a64(enc.offsetHex);
  fingerprint.messages[locale] = fnv1a64(enc.data);
  fingerprint.sha256.offsets[locale] = sha256(enc.offsetHex);
  fingerprint.sha256.messages[locale] = sha256(enc.data);
}

const bloodLines = [];
bloodLines.push("/// GENERATED by blood/tools/i18n-codegen.mjs — do not edit by hand.");
bloodLines.push("///");
bloodLines.push(`/// GT catalog export for ${locales.length} locales (${keys.length} hashed keys each).`);
bloodLines.push("/// Keys: concatenated 16-char hashed keys, sorted ascending (binary-searchable).");
bloodLines.push(`/// Offsets: ${OFFSET_WIDTH} hex chars per message (KEY_COUNT + 1 entries), byte offsets into messages().`);
bloodLines.push("/// Messages: one line per key — `s<text>` (escaped \\\\ \\n \\r \\t) or `j<JSON>` (GT compiled template).");
bloodLines.push("namespace i18n.catalog_data");
bloodLines.push("");
bloodLines.push(`pub const KEY_COUNT: u64 = ${keys.length}u64`);
bloodLines.push(`pub const KEY_WIDTH: u64 = 16u64`);
bloodLines.push(`pub const OFFSET_WIDTH: u64 = ${OFFSET_WIDTH}u64`);
bloodLines.push(`pub const DEFAULT_LOCALE: str = "${defaultLocale}"`);
bloodLines.push("");
bloodLines.push("pub fn locales() -> Vec<str> {");
bloodLines.push(`    [${locales.map((l) => `"${l}"`).join(", ")}]`);
bloodLines.push("}");
bloodLines.push("");
bloodLines.push("pub fn keys() -> str {");
bloodLines.push(`    ${rawLiteral(keysRaw)}`);
bloodLines.push("}");
bloodLines.push("");
bloodLines.push("pub fn offsets(locale: str) -> str {");
bloodLines.push("    match locale {");
for (const locale of locales) {
  bloodLines.push(`        "${locale}" => ${rawLiteral(encoded.get(locale).offsetHex)},`);
}
bloodLines.push('        _ => "",');
bloodLines.push("    }");
bloodLines.push("}");
bloodLines.push("");
bloodLines.push("pub fn messages(locale: str) -> str {");
bloodLines.push("    match locale {");
for (const locale of locales) {
  bloodLines.push(`        "${locale}" => ${rawLiteral(encoded.get(locale).data)},`);
}
bloodLines.push('        _ => "",');
bloodLines.push("    }");
bloodLines.push("}");
bloodLines.push("");
const bloodOut = `${bloodLines.join("\n")}`;

// ── Emit fixtures ────────────────────────────────────────────────────────────
const fixture = {
  schemaVersion: 1,
  description:
    "i18n parity vectors generated by blood/tools/i18n-codegen.mjs from the real GT catalogs. render vectors come from a JS oracle mirroring GT's compiled-message runtime; plural vectors come from Node Intl.PluralRules; locale vectors come from packages/client-runtime/src/locales.ts.",
  source: {
    gtConfig: "apps/web/gt.config.json",
    translationsDir: "apps/web/src/i18n/translations",
    defaultLocale,
    locales,
  },
  manifest: {
    keyCount: keys.length,
    keyWidth: 16,
    offsetWidth: OFFSET_WIDTH,
    stats,
    fingerprints: fingerprint,
    keySamples: [keys[0], keys[1], keys[Math.floor(keys.length / 2)], keys[keys.length - 2], keys[keys.length - 1]],
  },
  plural: pluralCases,
  localeResolution: localeCases,
  webLocale: webLocaleCases,
  languageNames: languageNameCases,
  render: renderCases,
};
const fixtureOut = `${JSON.stringify(fixture, null, 2)}\n`;

if (checkMode) {
  const problems = [];
  for (const [file, content] of [
    [outBlood, bloodOut],
    [outFixture, fixtureOut],
  ]) {
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (current !== content) problems.push(path.relative(repoRoot, file));
  }
  if (problems.length > 0) {
    console.error(`i18n-codegen --check: stale generated files:\n - ${problems.join("\n - ")}`);
    process.exit(1);
  }
  console.log(`i18n-codegen --check: up to date (${locales.length} locales, ${keys.length} keys, ${renderCases.length} render / ${pluralCases.length} plural / ${localeCases.length} locale vectors)`);
  process.exit(0);
}

fs.mkdirSync(path.dirname(outBlood), { recursive: true });
fs.mkdirSync(path.dirname(outFixture), { recursive: true });
fs.writeFileSync(outBlood, bloodOut);
fs.writeFileSync(outFixture, fixtureOut);
console.log(
  `i18n-codegen: locales=${locales.length} keys=${keys.length} ` +
  `blood=${(Buffer.byteLength(bloodOut) / 1024 / 1024).toFixed(2)} MiB ` +
  `fixture=${(Buffer.byteLength(fixtureOut) / 1024).toFixed(0)} KiB ` +
  `vectors: render=${renderCases.length} plural=${pluralCases.length} locale=${localeCases.length} webLocale=${webLocaleCases.length}`,
);
console.log(`wrote ${path.relative(repoRoot, outBlood)}`);
console.log(`wrote ${path.relative(repoRoot, outFixture)}`);
