#!/usr/bin/env node
// i18n export (C0 slice 1, script only): GT catalogs -> Blood-friendly data.
// Reads apps/web/gt.config.json + apps/web/src/i18n/translations/<locale>.json and writes a
// deduplicated catalog (hashed keys interned once, per-locale message arrays) plus a manifest
// with placeholder/plural/select metadata. No runtime is generated in this slice.
//
// Usage:
//   node blood/tools/i18n-export.mjs [--src apps/web] [--out blood/target/i18n-export]
//        [--locales en,de] [--dry-run]
// Output (default blood/target/i18n-export/, gitignored):
//   manifest.json      schemaVersion, locales, keyCount, key table sha256, value kinds, stats
//   keys.json          sorted hashed keys (index = message id)
//   messages.<locale>.json  array aligned to keys.json (raw GT compiled value)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../..");

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}
const srcDir = path.resolve(repoRoot, arg("--src", "apps/web"));
const outDir = path.resolve(repoRoot, arg("--out", "blood/target/i18n-export"));
const dryRun = process.argv.includes("--dry-run");
const onlyLocales = arg("--locales", "").split(",").map((s) => s.trim()).filter(Boolean);

const cfgPath = path.join(srcDir, "gt.config.json");
const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
const defaultLocale = cfg.defaultLocale;
const allLocales = [defaultLocale, ...cfg.locales];
const locales = onlyLocales.length > 0 ? allLocales.filter((l) => onlyLocales.includes(l)) : allLocales;

const translationsDir = path.join(srcDir, "src/i18n/translations");
const catalogs = new Map();
for (const locale of locales) {
  const p = path.join(translationsDir, `${locale}.json`);
  if (!fs.existsSync(p)) {
    console.error(`i18n-export: missing catalog ${p}`);
    process.exit(1);
  }
  catalogs.set(locale, JSON.parse(fs.readFileSync(p, "utf8")));
}

const base = catalogs.get(defaultLocale);
const keys = Object.keys(base).sort();
const baseSet = new Set(keys);
for (const [locale, cat] of catalogs) {
  const missing = keys.filter((k) => !(k in cat));
  const extra = Object.keys(cat).filter((k) => !baseSet.has(k));
  if (missing.length > 0 || extra.length > 0) {
    console.error(`i18n-export: ${locale} key set differs from ${defaultLocale}: missing=${missing.length} extra=${extra.length}`);
    process.exit(1);
  }
}

// Heuristic AST metadata: placeholders, plural/select nodes, element tags.
// GT compiled values: string literal | array of parts | { i, v } variable | { t, i, c } element |
// { t: "Plural"|..., i, d: { b: {...} } } plural/select branches.
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
function analyze(value, meta) {
  if (typeof value === "string") return;
  if (Array.isArray(value)) {
    if (value.length >= 2 && typeof value[0] === "string" && IDENT.test(value[0]) && (value[1] === "plural" || value[1] === "select")) {
      meta.placeholders.add(value[0]);
      if (value[1] === "plural") meta.plurals += 1;
      else meta.selects += 1;
      if (value[2] && typeof value[2] === "object") {
        for (const branch of Object.values(value[2])) analyze(branch, meta);
      }
      return;
    }
    if (value.length === 1 && typeof value[0] === "string" && IDENT.test(value[0])) {
      meta.placeholders.add(value[0]);
      return;
    }
    for (const part of value) analyze(part, meta);
    return;
  }
  if (value && typeof value === "object") {
    if (typeof value.t === "string" && "c" in value) {
      meta.tags.add(value.t);
      analyze(value.c, meta);
      return;
    }
    if (typeof value.v === "string") {
      meta.placeholders.add(value.v);
      return;
    }
    if (value.d && typeof value.d === "object") {
      const branches = value.d.b ?? value.d;
      if (branches && typeof branches === "object") {
        for (const branch of Object.values(branches)) analyze(branch, meta);
      }
      return;
    }
    if (Array.isArray(value.c)) {
      for (const part of value.c) analyze(part, meta);
    }
  }
}

const metaByKey = new Map();
const stats = { text: 0, templates: 0, plurals: 0, selects: 0, withPlaceholders: 0, placeholderNames: new Set(), tags: new Set() };
for (const k of keys) {
  const meta = { placeholders: new Set(), plurals: 0, selects: 0, tags: new Set() };
  analyze(base[k], meta);
  const kind = typeof base[k] === "string" ? "text" : "template";
  if (kind === "text") stats.text += 1;
  else stats.templates += 1;
  if (meta.plurals > 0) stats.plurals += 1;
  if (meta.selects > 0) stats.selects += 1;
  if (meta.placeholders.size > 0) stats.withPlaceholders += 1;
  for (const p of meta.placeholders) stats.placeholderNames.add(p);
  for (const t of meta.tags) stats.tags.add(t);
  metaByKey.set(k, {
    kind,
    placeholders: [...meta.placeholders].sort(),
    plural: meta.plurals > 0,
    select: meta.selects > 0,
    tags: [...meta.tags].sort(),
  });
}

const keysJson = `${JSON.stringify(keys)}\n`;
const keySha = crypto.createHash("sha256").update(keysJson).digest("hex");
const localeHashes = {};
let totalBytes = 0;
for (const locale of locales) {
  const cat = catalogs.get(locale);
  const arr = keys.map((k) => cat[k]);
  const json = JSON.stringify(arr);
  totalBytes += Buffer.byteLength(json);
  localeHashes[locale] = crypto.createHash("sha256").update(json).digest("hex");
  if (!dryRun) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, `messages.${locale}.json`), json);
  }
}

const manifest = {
  schemaVersion: 1,
  description: "GT catalog export for the Blood i18n runtime (script: blood/tools/i18n-export.mjs). keys.json holds sorted GT hashed keys; messages.<locale>.json is an array aligned to keys.json with the raw GT compiled value (string or template AST).",
  source: { gtConfig: "apps/web/gt.config.json", translationsDir: "apps/web/src/i18n/translations", defaultLocale, locales: allLocales },
  keyCount: keys.length,
  exportedLocales: locales,
  keysSha256: keySha,
  localeMessageSha256: localeHashes,
  stats: {
    text: stats.text,
    templates: stats.templates,
    withPlaceholders: stats.withPlaceholders,
    pluralMessages: stats.plurals,
    selectMessages: stats.selects,
    distinctPlaceholders: stats.placeholderNames.size,
    distinctTags: stats.tags.size,
    tags: [...stats.tags].sort(),
  },
  nextSteps: [
    "blood/packages/i18n runtime: lookup(key, locale, vars), plural/select evaluation, locale resolution/RTL.",
    "Embed or load keys.json + messages.<locale>.json as Blood data (or build-time generated Blood module).",
    "Wire apps/web ui to i18n lookups; keep upstream i18n-check as a CI ledger check.",
  ],
};

if (!dryRun) {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "keys.json"), keysJson);
  fs.writeFileSync(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

console.log(
  `i18n-export ${dryRun ? "(dry-run) " : ""}locales=${locales.length} keys=${keys.length} ` +
  `text=${stats.text} templates=${stats.templates} placeholders=${stats.withPlaceholders} ` +
  `plural=${stats.plurals} select=${stats.selects} tags=${stats.tags.size} bytes=${totalBytes}`,
);
if (!dryRun) console.log(`wrote ${outDir}`);
