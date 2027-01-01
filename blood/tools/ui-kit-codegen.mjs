#!/usr/bin/env node
// ui-kit codegen (C0 slice 2): t3code design tokens + icon set -> generated Blood data + fixtures.
//
// Sources:
//   packages/shared/src/themePalettes.ts   5 built-in themes x light/dark x 61 color roles (--app-theme-*)
//   apps/web/src/index.css                 structural tokens (:root/@theme) + semantic var aliases
//   blood/packages/ui-kit/icons/*.svg      Lucide icon SVGs (ISC, see icons/LICENSE)
//
// Outputs:
//   blood/packages/ui-kit/src/tokens_data.blood   theme colors, structural tokens, role tables
//   blood/packages/ui-kit/src/icons_data.blood    icon viewBoxes + inner SVG markup
//   blood/packages/ui-kit/fixtures/ui_kit_vectors.json  parity vectors for Blood tests
//
// Usage: node blood/tools/ui-kit-codegen.mjs [--check]
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../..");
const bloodDir = path.join(repoRoot, "blood");
const kitDir = path.join(bloodDir, "packages/ui-kit");
const checkMode = process.argv.includes("--check");

const palettes = await import(pathToFileURL(path.join(repoRoot, "packages/shared/src/themePalettes.ts")).href);
const THEME_COLOR_ROLES = palettes.THEME_COLOR_ROLES;
const APP_THEME_VARIABLES = palettes.APP_THEME_VARIABLES;
const BUILT_IN_THEMES = palettes.BUILT_IN_THEMES;

function snake(name) {
  return name.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
}
function escapeBloodString(s) {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
}

// ── index.css parsing (structural tokens + semantic aliases) ─────────────────
const cssSource = fs.readFileSync(path.join(repoRoot, "apps/web/src/index.css"), "utf8");
function stripComments(css) {
  let out = "";
  let i = 0;
  while (i < css.length) {
    if (css[i] === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end < 0 ? css.length : end + 2;
      continue;
    }
    out += css[i];
    i += 1;
  }
  return out;
}
function parseBlocks(css) {
  let i = 0;
  function parseBlock(prelude) {
    const decls = [];
    const children = [];
    let buf = "";
    while (i < css.length) {
      const ch = css[i];
      if (ch === "{") {
        i += 1;
        children.push(parseBlock(buf.trim()));
        buf = "";
      } else if (ch === "}") {
        i += 1;
        if (buf.trim()) decls.push(buf.trim());
        return { prelude, decls, children };
      } else if (ch === ";") {
        i += 1;
        if (buf.trim()) decls.push(buf.trim());
        buf = "";
      } else {
        buf += ch;
        i += 1;
      }
    }
    if (buf.trim()) decls.push(buf.trim());
    return { prelude, decls, children };
  }
  return parseBlock("ROOT");
}
function declMap(decls) {
  const map = new Map();
  for (const d of decls) {
    if (!d.startsWith("--")) continue;
    const idx = d.indexOf(":");
    if (idx < 0) continue;
    const name = d.slice(0, idx).trim();
    const value = d.slice(idx + 1).replace(/\s+/g, " ").trim();
    map.set(name, value);
  }
  return map;
}
function walkBlocks(block, fn) {
  fn(block);
  for (const child of block.children) walkBlocks(child, fn);
}
const cssTree = parseBlocks(stripComments(cssSource));

const rootLight = new Map();
const rootDark = new Map();
let themeAliasBlock = null;
let themeDecls = new Map();
let themeInlineDecls = new Map();
walkBlocks(cssTree, (block) => {
  if (block.prelude === ":root") {
    for (const [k, v] of declMap(block.decls)) if (!rootLight.has(k)) rootLight.set(k, v);
    for (const child of block.children) {
      if (child.prelude === "@variant dark") {
        for (const [k, v] of declMap(child.decls)) rootDark.set(k, v);
      }
    }
  }
  if (block.prelude === "@theme") {
    themeDecls = declMap(block.decls);
  }
  if (block.prelude === "@theme inline") {
    themeInlineDecls = declMap(block.decls);
  }
  if (block.prelude.replace(/\s+/g, " ") === 'html[data-theme-id]:not([data-theme-id=""])') {
    themeAliasBlock = declMap(block.decls);
  }
});

// Semantic aliases: --background: var(--app-theme-canvas); from html[data-theme-id] block.
const semanticAliases = [];
if (themeAliasBlock) {
  for (const [name, value] of themeAliasBlock) {
    const m = /^var\((--app-theme-[a-z-]+)\)$/.exec(value);
    if (m) semanticAliases.push([name, m[1]]);
  }
}
if (semanticAliases.length === 0) {
  console.error("ui-kit-codegen: failed to extract semantic aliases from index.css");
  process.exit(1);
}

const STRUCTURAL_TOKENS = [
  ["radius", "--radius", "root"],
  ["control_radius", "--control-radius", "root"],
  ["font_sans", "--font-sans", "theme"],
  ["font_mono", "--font-mono", "theme"],
  ["text_2xs", "--text-2xs", "themeInline"],
  ["text_3xs", "--text-3xs", "themeInline"],
  ["text_4xs", "--text-4xs", "themeInline"],
  ["text_5xs", "--text-5xs", "themeInline"],
  ["ease_drawer", "--ease-drawer", "themeInline"],
  ["app_scrollbar_width", "--app-scrollbar-width", "root"],
  ["app_scrollbar_thumb", "--app-scrollbar-thumb", "root", "dark"],
  ["app_scrollbar_thumb_hover", "--app-scrollbar-thumb-hover", "root", "dark"],
  ["sidebar_content_inset", "--sidebar-content-inset", "root"],
  ["sidebar_control_gap", "--sidebar-control-gap", "root"],
  ["sidebar_row_content_inset", "--sidebar-row-content-inset", "root"],
  ["command_shell_inset", "--command-shell-inset", "root"],
  ["command_content_inset", "--command-content-inset", "root"],
  ["floating_content_inset", "--floating-content-inset", "root"],
  ["z_sheet", "--z-sheet", "root"],
  ["z_navigation_sheet", "--z-navigation-sheet", "root"],
  ["glass_blur", "--glass-blur", "root", "dark"],
  ["glass_opacity", "--glass-opacity", "root"],
  ["glass_saturation", "--glass-saturation", "root", "dark"],
  ["workspace_topbar_height", "--workspace-topbar-height", "root"],
  ["workspace_gutter", "--workspace-gutter", "root"],
  ["workspace_titlebar_control_size", "--workspace-titlebar-control-size", "root"],
  ["workspace_titlebar_control_gap", "--workspace-titlebar-control-gap", "root"],
  ["workspace_titlebar_scroll_fade_height", "--workspace-titlebar-scroll-fade-height", "root"],
  ["chat_content_max_width", "--chat-content-max-width", "root"],
  ["thread_details_panel_width", "--thread-details-panel-width", "root"],
];
const structuralLight = {};
const structuralDark = {};
for (const [field, cssVar, source, darkOverride] of STRUCTURAL_TOKENS) {
  const lightMap = source === "root" ? rootLight : source === "theme" ? themeDecls : themeInlineDecls;
  const lightValue = lightMap.get(cssVar);
  if (lightValue === undefined) {
    console.error(`ui-kit-codegen: missing ${cssVar} in index.css (${source})`);
    process.exit(1);
  }
  structuralLight[field] = lightValue;
  if (darkOverride === "dark") {
    const darkValue = rootDark.get(cssVar);
    if (darkValue === undefined) {
      console.error(`ui-kit-codegen: missing dark ${cssVar} in index.css`);
      process.exit(1);
    }
    structuralDark[field] = darkValue;
  } else {
    structuralDark[field] = lightValue;
  }
}

// ── Theme colors ─────────────────────────────────────────────────────────────
const themes = BUILT_IN_THEMES.map((t) => {
  const light = {};
  const dark = {};
  for (const role of THEME_COLOR_ROLES) {
    if (!(role in t.colors)) {
      console.error(`ui-kit-codegen: theme ${t.id} light missing role ${role}`);
      process.exit(1);
    }
    light[role] = t.colors[role];
    const darkColors = t.variants?.dark;
    if (!darkColors || !(role in darkColors)) {
      console.error(`ui-kit-codegen: theme ${t.id} dark missing role ${role}`);
      process.exit(1);
    }
    dark[role] = darkColors[role];
  }
  return { id: t.id, label: t.label, light, dark };
});
const themeIds = themes.map((t) => t.id);
const roleVariables = THEME_COLOR_ROLES.map((role) => [role, APP_THEME_VARIABLES[role]]);

// ── Icons ────────────────────────────────────────────────────────────────────
const iconsDir = path.join(kitDir, "icons");
const iconFiles = fs.readdirSync(iconsDir).filter((f) => f.endsWith(".svg")).sort();
const icons = iconFiles.map((file) => {
  const raw = fs.readFileSync(path.join(iconsDir, file), "utf8");
  const m = /<svg[^>]*>([\s\S]*?)<\/svg>/.exec(raw);
  if (!m) {
    console.error(`ui-kit-codegen: invalid svg ${file}`);
    process.exit(1);
  }
  const vb = /viewBox="([^"]+)"/.exec(raw);
  const body = m[1].replace(/\s*\n\s*/g, " ").replace(/\s{2,}/g, " ").trim();
  return { name: file.replace(/\.svg$/, ""), view_box: vb ? vb[1] : "0 0 24 24", body };
});

// ── Emit tokens_data.blood ───────────────────────────────────────────────────
const roleFields = THEME_COLOR_ROLES.map(snake);
const structuralFields = STRUCTURAL_TOKENS.map(([f]) => f);
const lines = [];
lines.push("/// GENERATED by blood/tools/ui-kit-codegen.mjs — do not edit by hand.");
lines.push("///");
lines.push("/// t3code design tokens: 5 built-in themes x light/dark x 61 color roles (--app-theme-*),");
lines.push("/// structural tokens from apps/web/src/index.css, and semantic CSS variable aliases.");
lines.push("namespace ui_kit");
lines.push("");
lines.push(`pub const DEFAULT_THEME_ID: str = "${themeIds[0]}"`);
lines.push(`pub const ROLE_COUNT: u64 = ${THEME_COLOR_ROLES.length}u64`);
lines.push("");
lines.push("pub fn data_theme_ids() -> Vec<str> {");
lines.push(`    [${themeIds.map((id) => `"${id}"`).join(", ")}]`);
lines.push("}");
lines.push("");
lines.push("pub fn data_theme_labels() -> Vec<(str, str)> {");
lines.push(`    [${themes.map((t) => `("${t.id}", "${escapeBloodString(t.label)}")`).join(", ")}]`);
lines.push("}");
lines.push("");
lines.push("pub fn data_role_names() -> Vec<str> {");
lines.push(`    [${THEME_COLOR_ROLES.map((r) => `"${r}"`).join(", ")}]`);
lines.push("}");
lines.push("");
lines.push("pub fn data_role_variables() -> Vec<(str, str)> {");
lines.push(`    [${roleVariables.map(([r, v]) => `("${r}", "${v}")`).join(", ")}]`);
lines.push("}");
lines.push("");
lines.push("pub fn data_semantic_aliases() -> Vec<(str, str)> {");
lines.push(`    [${semanticAliases.map(([a, b]) => `("${a}", "${b}")`).join(", ")}]`);
lines.push("}");
lines.push("");
lines.push("pub fn data_structural_variables() -> Vec<(str, str)> {");
lines.push(`    [${STRUCTURAL_TOKENS.map(([f, v]) => `("${f}", "${v}")`).join(", ")}]`);
lines.push("}");
lines.push("");
function emitColorsStruct(obj, indent) {
  const parts = [];
  for (let i = 0; i < THEME_COLOR_ROLES.length; i += 1) {
    const role = THEME_COLOR_ROLES[i];
    const field = roleFields[i];
    parts.push(`${indent}    ${field}: "${escapeBloodString(obj[role])}",`);
  }
  return `ThemeColors {\n${parts.join("\n")}\n${indent}}`;
}
lines.push("pub fn data_colors(theme_id: str, dark: bool) -> ThemeColors {");
lines.push("    match theme_id {");
for (const t of themes) {
  lines.push(`        "${t.id}" => if dark {`);
  lines.push(`${emitColorsStruct(t.dark, "        ")}`);
  lines.push("        } else {");
  lines.push(`${emitColorsStruct(t.light, "        ")}`);
  lines.push("        },");
}
const first = themes[0];
lines.push("        _ => if dark {");
lines.push(`${emitColorsStruct(first.dark, "        ")}`);
lines.push("        } else {");
lines.push(`${emitColorsStruct(first.light, "        ")}`);
lines.push("        },");
lines.push("    }");
lines.push("}");
lines.push("");
lines.push("pub fn data_role_value(c: ThemeColors, role: str) -> str {");
lines.push("    match role {");
for (let i = 0; i < THEME_COLOR_ROLES.length; i += 1) {
  lines.push(`        "${THEME_COLOR_ROLES[i]}" => c.${roleFields[i]}.clone(),`);
}
lines.push('        _ => "",');
lines.push("    }");
lines.push("}");
lines.push("");
function emitStructural(obj, indent) {
  const parts = structuralFields.map((f) => `${indent}    ${f}: "${escapeBloodString(obj[f])}",`);
  return `StructuralTokens {\n${parts.join("\n")}\n${indent}}`;
}
lines.push("pub fn data_structural(dark: bool) -> StructuralTokens {");
lines.push("    if dark {");
lines.push(emitStructural(structuralDark, "        "));
lines.push("    } else {");
lines.push(emitStructural(structuralLight, "        "));
lines.push("    }");
lines.push("}");
lines.push("pub fn data_structural_value(s: StructuralTokens, field: str) -> str {");
lines.push("    match field {");
for (const f of structuralFields) {
  lines.push(`        "${f}" => s.${f}.clone(),`);
}
lines.push('        _ => "",');
lines.push("    }");
lines.push("}");
lines.push("");
const tokensBlood = lines.join("\n");

// ── Emit icons_data.blood ────────────────────────────────────────────────────
const iconLines = [];
iconLines.push("/// GENERATED by blood/tools/ui-kit-codegen.mjs — do not edit by hand.");
iconLines.push("/// Lucide icon set (ISC, see icons/LICENSE), 24x24 stroke grid.");
iconLines.push("namespace ui_kit");
iconLines.push("");
iconLines.push("pub fn raw_icons() -> Vec<IconSpec> {");
iconLines.push("    [");
for (const icon of icons) {
  iconLines.push(`        IconSpec { name: "${icon.name}", view_box: "${icon.view_box}", body: "${escapeBloodString(icon.body)}" },`);
}
iconLines.push("    ]");
iconLines.push("}");
iconLines.push("");
iconLines.push("/// Data-URI SVG for an icon (used as a CSS mask so icon buttons stay single-text-node).");
iconLines.push("pub fn icon_mask_uri(name: str) -> str {");
iconLines.push("    match name {");
for (const icon of icons) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${icon.view_box}" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icon.body}</svg>`;
  const uri = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  iconLines.push(`        "${icon.name}" => "${escapeBloodString(uri)}",`);
}
iconLines.push('        _ => "",');
iconLines.push("    }");
iconLines.push("}");
iconLines.push("");
iconLines.push("/// CSS rules for `.ui-btn--icon-<name>::before` masks (generated per icon).");
iconLines.push("pub fn icon_mask_css() -> str {");
iconLines.push("    let out: str = \"\"");
iconLines.push("    let all = raw_icons()");
iconLines.push("    for i in 0..all.len() {");
iconLines.push("        let name = all[i].name.clone()");
iconLines.push("        let uri = icon_mask_uri(name)");
iconLines.push("        std.text.push(mut out, \".ui-btn--icon-${name}::before { -webkit-mask-image: url(\\\"${uri}\\\"); mask-image: url(\\\"${uri}\\\"); }\\n\")");
iconLines.push("    }");
iconLines.push("    out");
iconLines.push("}");
iconLines.push("");
const iconsBlood = iconLines.join("\n");

// ── Fixtures ─────────────────────────────────────────────────────────────────
const fixture = {
  schemaVersion: 1,
  description:
    "ui-kit token + icon parity vectors generated by blood/tools/ui-kit-codegen.mjs from packages/shared/src/themePalettes.ts, apps/web/src/index.css and blood/packages/ui-kit/icons/*.svg.",
  source: {
    themePalettes: "packages/shared/src/themePalettes.ts",
    indexCss: "apps/web/src/index.css",
    iconsDir: "blood/packages/ui-kit/icons",
    lucideVersion: "lucide-static v1.98.0 (ISC)",
  },
  defaultTheme: themeIds[0],
  themeIds,
  themes: Object.fromEntries(themes.map((t) => [t.id, { label: t.label, light: t.light, dark: t.dark }])),
  roles: THEME_COLOR_ROLES,
  roleFields: roleFields,
  roleVariables: Object.fromEntries(roleVariables),
  semanticAliases: Object.fromEntries(semanticAliases),
  structural: {
    variables: Object.fromEntries(STRUCTURAL_TOKENS.map(([f, v]) => [f, v])),
    light: structuralLight,
    dark: structuralDark,
  },
  icons: icons.map((icon) => ({
    name: icon.name,
    viewBox: icon.view_box,
    body: icon.body,
    sha256: crypto.createHash("sha256").update(icon.body, "utf8").digest("hex"),
  })),
};
const fixtureOut = `${JSON.stringify(fixture, null, 2)}\n`;

const outTokens = path.join(kitDir, "src/tokens_data.blood");
const outIcons = path.join(kitDir, "src/icons_data.blood");
const outFixture = path.join(kitDir, "fixtures/ui_kit_vectors.json");

if (checkMode) {
  const problems = [];
  for (const [file, content] of [
    [outTokens, tokensBlood],
    [outIcons, iconsBlood],
    [outFixture, fixtureOut],
  ]) {
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (current !== content) problems.push(path.relative(repoRoot, file));
  }
  if (problems.length > 0) {
    console.error(`ui-kit-codegen --check: stale generated files:\n - ${problems.join("\n - ")}`);
    process.exit(1);
  }
  console.log(`ui-kit-codegen --check: up to date (${themes.length} themes x 2 x ${THEME_COLOR_ROLES.length} roles, ${STRUCTURAL_TOKENS.length} structural tokens, ${icons.length} icons)`);
  process.exit(0);
}

fs.mkdirSync(path.dirname(outTokens), { recursive: true });
fs.mkdirSync(path.dirname(outFixture), { recursive: true });
fs.writeFileSync(outTokens, tokensBlood);
fs.writeFileSync(outIcons, iconsBlood);
fs.writeFileSync(outFixture, fixtureOut);
console.log(
  `ui-kit-codegen: themes=${themes.length} roles=${THEME_COLOR_ROLES.length} structural=${STRUCTURAL_TOKENS.length} ` +
  `aliases=${semanticAliases.length} icons=${icons.length}`,
);
console.log(`wrote ${path.relative(repoRoot, outTokens)}`);
console.log(`wrote ${path.relative(repoRoot, outIcons)}`);
console.log(`wrote ${path.relative(repoRoot, outFixture)}`);
