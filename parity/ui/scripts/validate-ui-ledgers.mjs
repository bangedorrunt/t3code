#!/usr/bin/env node
// Validates the L6 UI parity ledgers under parity/ui/ (additive to parity/):
//   parity/ui/features.json       (L6.1 feature x surface matrix, 103 features)
//   parity/ui/browser-tests.json  (L6.4 disposition ledger, 241 browser test files)
//   parity/ui/waivers.json        (L6.5 explicit waivers)
//   parity/ui/goldens/web/manifest.json (L6.3 demo golden checksums)
// No dependencies; run with `node parity/ui/scripts/validate-ui-ledgers.mjs`.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../../..");
const uiDir = path.join(repoRoot, "parity/ui");

const failures = [];
let checks = 0;
function check(cond, message) {
  checks += 1;
  if (!cond) failures.push(message);
}
function eq(actual, expected, message) {
  check(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}
function readJson(rel) {
  const full = path.join(repoRoot, rel);
  if (!fs.existsSync(full)) {
    failures.push(`missing ${rel}`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(full, "utf8"));
  } catch (error) {
    failures.push(`invalid JSON in ${rel}: ${error.message}`);
    return null;
  }
}
function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
function isStringArray(v) {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

const SURFACES = ["web", "desktop", "mobile", "mobile-nitro", "cli"];
const CELL_FIELDS = ["status", "screens", "components", "tests", "goldens", "waiver", "note"];
const BROWSER_DISPOSITIONS = ["pending", "ported", "logic-moved", "acceptance", "waived"];
const BROWSER_CATEGORIES = ["semantic", "pure-logic", "dom-only", "acceptance", "mixed"];
const WAIVER_STATUSES = ["proposed", "approved", "expired", "revoked"];
const WAIVER_SCOPES = ["cell", "feature", "surface", "golden", "browser-test"];

// ── Inputs: parity/ledger.json + TCOD-3 features + actual browser test files ──
const ledger = readJson("parity/ledger.json");
const upstreamFeaturesDoc = readJson("parity/inputs/TCOD-3-features.json");
const upstreamFeatures = upstreamFeaturesDoc?.features ?? [];
const upstreamById = new Map(upstreamFeatures.map((f) => [f.id, f]));
const strippedFeatureIds = new Set(ledger?.telemetryStripping?.strippedFeatureIds ?? ["F-SETTINGS-05"]);

// ── features.json ────────────────────────────────────────────────────────────
const featuresDoc = readJson("parity/ui/features.json");
const waiverIds = new Set();
const cellWaiverRefs = [];
const cellsWithWaivers = {};
if (featuresDoc) {
  eq(featuresDoc.schemaVersion, 1, "features.json schemaVersion");
  eq(JSON.stringify(featuresDoc.surfaces), JSON.stringify(SURFACES), "features.json surfaces");
  const features = featuresDoc.features ?? [];
  eq(features.length, 103, "features.json feature count");
  eq(upstreamFeatures.length, 103, "TCOD-3 features count");

  const ids = features.map((f) => f.id);
  eq(new Set(ids).size, ids.length, "features.json unique feature IDs");
  eq(JSON.stringify(ids), JSON.stringify(upstreamFeatures.map((f) => f.id)), "features.json feature order matches TCOD-3");

  const byStatus = {};
  const bySurface = Object.fromEntries(SURFACES.map((s) => [s, 0]));
  const byPriority = {};
  const byDomain = {};
  let applicableCells = 0;

  for (const f of features) {
    const up = upstreamById.get(f.id);
    if (!up) {
      failures.push(`feature ${f.id} not found in TCOD-3 features`);
      continue;
    }
    check(typeof f.name === "string" && f.name.length > 0, `feature ${f.id} name`);
    check(typeof f.domain === "string" && f.domain.length > 0, `feature ${f.id} domain`);
    check(typeof f.priority === "string" && f.priority.length > 0, `feature ${f.id} priority`);
    check(isStringArray(f.surfaces), `feature ${f.id} surfaces array`);
    eq(JSON.stringify(f.surfaces), JSON.stringify(up.surfaces), `feature ${f.id} surfaces match TCOD-3`);
    eq(f.priority, up.portPriority, `feature ${f.id} priority matches TCOD-3`);
    eq(f.name, up.name, `feature ${f.id} name matches TCOD-3`);

    const cells = f.cells ?? {};
    eq(JSON.stringify(Object.keys(cells).sort()), JSON.stringify([...SURFACES].sort()), `feature ${f.id} has exactly the 5 surface cells`);
    const strippedFeature = strippedFeatureIds.has(f.id);
    for (const s of SURFACES) {
      const cell = cells[s];
      if (!cell) {
        failures.push(`feature ${f.id} missing cell ${s}`);
        continue;
      }
      for (const field of CELL_FIELDS) {
        check(Object.prototype.hasOwnProperty.call(cell, field), `feature ${f.id} cell ${s} missing field ${field}`);
      }
      check(isStringArray(cell.screens), `feature ${f.id} cell ${s} screens array`);
      check(isStringArray(cell.components), `feature ${f.id} cell ${s} components array`);
      check(isStringArray(cell.tests), `feature ${f.id} cell ${s} tests array`);
      check(isStringArray(cell.goldens), `feature ${f.id} cell ${s} goldens array`);
      check(cell.waiver === null || typeof cell.waiver === "string", `feature ${f.id} cell ${s} waiver null|string`);
      check(typeof cell.note === "string", `feature ${f.id} cell ${s} note string`);
      check(Object.prototype.hasOwnProperty.call(featuresDoc.statusValues ?? {}, cell.status), `feature ${f.id} cell ${s} status ${cell.status} in statusValues`);
      byStatus[cell.status] = (byStatus[cell.status] ?? 0) + 1;
      bySurface[s] += 1;
      const applicable = up.surfaces.includes(s);
      if (applicable) applicableCells += 1;
      if (strippedFeature) {
        eq(cell.status, "stripped", `stripped feature ${f.id} cell ${s} status`);
        eq(cell.tests.length + cell.goldens.length, 0, `stripped feature ${f.id} cell ${s} has no tests/goldens`);
      } else if (applicable) {
        check(cell.status !== "not-applicable", `feature ${f.id} applicable cell ${s} is not not-applicable`);
        check(cell.status !== "stripped", `feature ${f.id} non-stripped cell ${s} is not stripped`);
      } else {
        eq(cell.status, "not-applicable", `feature ${f.id} inapplicable cell ${s} status`);
      }
      if (cell.status === "waived") {
        check(typeof cell.waiver === "string" && cell.waiver.length > 0, `feature ${f.id} cell ${s} waived requires waiver id`);
        if (typeof cell.waiver === "string") waiverIds.add(cell.waiver);
      } else {
        eq(cell.waiver, null, `feature ${f.id} cell ${s} non-waived cell has null waiver`);
      }
      if (Object.prototype.hasOwnProperty.call(cell, "waivers")) {
        check(isStringArray(cell.waivers), `feature ${f.id} cell ${s} waivers array`);
        const refs = Array.isArray(cell.waivers) ? cell.waivers : [];
        check(new Set(refs).size === refs.length, `feature ${f.id} cell ${s} waivers unique`);
        if (refs.length > 0) cellsWithWaivers[s] = (cellsWithWaivers[s] ?? 0) + 1;
        for (const id of refs) {
          check(typeof id === "string" && id.length > 0, `feature ${f.id} cell ${s} waiver ref non-empty string`);
          cellWaiverRefs.push({ featureId: f.id, surface: s, waiverId: id });
        }
      }
      if (cell.status === "ported" || cell.status === "partial") {
        const evidence = cell.screens.length + cell.components.length + cell.tests.length + cell.goldens.length;
        check(evidence > 0, `feature ${f.id} cell ${s} ${cell.status} requires at least one screen/component/test/golden`);
      }
    }
    byPriority[f.priority] = (byPriority[f.priority] ?? 0) + 1;
    byDomain[f.domain] = (byDomain[f.domain] ?? 0) + 1;
  }

  const summary = featuresDoc.summary ?? {};
  eq(summary.features, features.length, "features.json summary.features");
  eq(summary.surfaces, SURFACES.length, "features.json summary.surfaces");
  eq(summary.cells, features.length * SURFACES.length, "features.json summary.cells");
  eq(summary.applicableCells, applicableCells, "features.json summary.applicableCells");
  let statusSum = 0;
  for (const [k, v] of Object.entries(summary.byStatus ?? {})) {
    check(Object.prototype.hasOwnProperty.call(featuresDoc.statusValues ?? {}, k), `features.json summary.byStatus key ${k} in statusValues`);
    eq(v, byStatus[k] ?? 0, `features.json summary.byStatus.${k}`);
    statusSum += v;
  }
  eq(statusSum, features.length * SURFACES.length, "features.json summary.byStatus sums to cells");
  for (const s of SURFACES) {
    eq(summary.bySurface?.[s], bySurface[s], `features.json summary.bySurface.${s}`);
  }
  eq(summary.strippedFeatures, [...strippedFeatureIds].filter((id) => ids.includes(id)).length, "features.json summary.strippedFeatures");
  for (const id of strippedFeatureIds) {
    check(ids.includes(id), `stripped feature ${id} present in features.json`);
  }
}

// ── waivers.json ─────────────────────────────────────────────────────────────
const waiversDoc = readJson("parity/ui/waivers.json");
const waiversById = new Map();
if (waiversDoc) {
  eq(waiversDoc.schemaVersion, 1, "waivers.json schemaVersion");
  check(Array.isArray(waiversDoc.waivers), "waivers.json waivers array");
  check(Array.isArray(waiversDoc.requiredFields), "waivers.json requiredFields");
  for (const field of ["id", "scope", "feature", "surface", "reason", "owner", "reviewDate", "status"]) {
    check(waiversDoc.requiredFields?.includes(field), `waivers.json requiredFields includes ${field}`);
  }
  const today = new Date().toISOString().slice(0, 10);
  for (const w of waiversDoc.waivers ?? []) {
    check(typeof w.id === "string" && w.id.length > 0, "waiver id non-empty");
    check(!waiversById.has(w.id), `waiver id ${w.id} unique`);
    waiversById.set(w.id, w);
    check(WAIVER_SCOPES.includes(w.scope), `waiver ${w.id} scope valid`);
    check(w.feature === null || upstreamById.has(w.feature), `waiver ${w.id} feature valid or null`);
    check(w.surface === "all" || SURFACES.includes(w.surface), `waiver ${w.id} surface valid or all`);
    check(typeof w.reason === "string" && w.reason.trim().length >= 8, `waiver ${w.id} reason non-empty`);
    check(typeof w.owner === "string" && w.owner.trim().length > 0, `waiver ${w.id} owner non-empty`);
    check(typeof w.reviewDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(w.reviewDate), `waiver ${w.id} reviewDate YYYY-MM-DD`);
    check(WAIVER_STATUSES.includes(w.status), `waiver ${w.id} status valid`);
    if (w.status === "approved" && /^\d{4}-\d{2}-\d{2}$/.test(w.reviewDate)) {
      check(w.reviewDate >= today, `waiver ${w.id} approved but reviewDate ${w.reviewDate} is before today ${today}`);
    }
    if (w.scope === "browser-test") {
      check(typeof w.browserTest === "string" && w.browserTest.length > 0, `waiver ${w.id} browser-test scope requires browserTest`);
    }
  }
}
for (const id of waiverIds) {
  check(waiversById.has(id), `features.json references waiver ${id} present in waivers.json`);
}
for (const ref of cellWaiverRefs) {
  check(waiversById.has(ref.waiverId), `features.json ${ref.featureId} ${ref.surface} references waiver ${ref.waiverId} present in waivers.json`);
  if (waiversById.has(ref.waiverId)) {
    const w = waiversById.get(ref.waiverId);
    check(w.surface === "all" || w.surface === ref.surface, `waiver ${ref.waiverId} surface ${w.surface} matches cell surface ${ref.surface}`);
    check(w.feature === null || w.feature === ref.featureId, `waiver ${ref.waiverId} feature ${w.feature} matches cell feature ${ref.featureId}`);
    check(w.scope !== "browser-test", `cell waiver ${ref.waiverId} scope must not be browser-test`);
  }
}
if (waiversDoc && featuresDoc) {
  for (const w of waiversDoc.waivers ?? []) {
    if (w.status === "approved" && w.scope === "surface" && SURFACES.includes(w.surface)) {
      for (const f of featuresDoc.features ?? []) {
        const up = upstreamById.get(f.id);
        if (!up || strippedFeatureIds.has(f.id) || !up.surfaces.includes(w.surface)) continue;
        const refs = Array.isArray(f.cells?.[w.surface]?.waivers) ? f.cells[w.surface].waivers : [];
        check(refs.includes(w.id), `feature ${f.id} cell ${w.surface} must reference surface waiver ${w.id}`);
      }
    }
    if (w.status === "approved" && ["surface", "cell", "feature"].includes(w.scope)) {
      check(
        cellWaiverRefs.some((r) => r.waiverId === w.id) || waiverIds.has(w.id),
        `approved waiver ${w.id} is referenced by at least one cell`,
      );
    }
    if (typeof w.createdAt !== "undefined") {
      check(typeof w.createdAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(w.createdAt), `waiver ${w.id} createdAt YYYY-MM-DD`);
    }
  }
  if (featuresDoc.androidWaiver) {
    const aw = featuresDoc.androidWaiver;
    check(typeof aw.note === "string" && aw.note.length > 0, "features.json androidWaiver note");
    check(isStringArray(aw.waivers), "features.json androidWaiver waivers array");
    check(isStringArray(aw.surfaces), "features.json androidWaiver surfaces array");
    for (const id of aw.waivers ?? []) check(waiversById.has(id), `features.json androidWaiver references waiver ${id} present in waivers.json`);
    for (const s of Object.keys(cellsWithWaivers)) {
      check((aw.surfaces ?? []).includes(s), `features.json androidWaiver surfaces includes cell surface with waivers ${s}`);
    }
    const summaryAw = featuresDoc.summary?.androidWaivedCells;
    eq(summaryAw?.mobile, cellsWithWaivers.mobile ?? 0, "features.json summary.androidWaivedCells.mobile");
    eq(summaryAw?.["mobile-nitro"], cellsWithWaivers["mobile-nitro"] ?? 0, "features.json summary.androidWaivedCells.mobile-nitro");
    eq(summaryAw?.total, (cellsWithWaivers.mobile ?? 0) + (cellsWithWaivers["mobile-nitro"] ?? 0), "features.json summary.androidWaivedCells.total");
  }
}

// ── browser-tests.json ───────────────────────────────────────────────────────
const browserDoc = readJson("parity/ui/browser-tests.json");
if (browserDoc) {
  eq(browserDoc.schemaVersion, 1, "browser-tests.json schemaVersion");
  const entries = browserDoc.files ?? [];
  eq(entries.length, 241, "browser-tests.json file count");
  const files = entries.map((e) => e.file);
  eq(new Set(files).size, files.length, "browser-tests.json unique files");
  eq(JSON.stringify(files), JSON.stringify([...files].sort()), "browser-tests.json files sorted");

  // Compare against the browser test files actually present in the repo.
  const actual = [];
  const webSrc = path.join(repoRoot, "apps/web/src");
  if (fs.existsSync(webSrc)) {
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        const stat = fs.statSync(full);
        if (stat.isDirectory()) walk(full);
        else if (/\.browser\.test\.(ts|tsx)$/.test(name)) actual.push(path.relative(repoRoot, full).split(path.sep).join("/"));
      }
    };
    walk(webSrc);
    actual.sort();
    eq(actual.length, 241, "apps/web browser test file count on disk");
    eq(JSON.stringify(actual), JSON.stringify(files), "browser-tests.json matches apps/web/src/**/*.browser.test.{ts,tsx}");
  }

  const byDisposition = {};
  let blocks = 0;
  for (const e of entries) {
    check(/^apps\/web\/src\/.+\.browser\.test\.(ts|tsx)$/.test(e.file), `browser test ${e.file} path shape`);
    check(BROWSER_DISPOSITIONS.includes(e.disposition), `browser test ${e.file} disposition valid (${e.disposition})`);
    byDisposition[e.disposition] = (byDisposition[e.disposition] ?? 0) + 1;
    check(e.category === null || BROWSER_CATEGORIES.includes(e.category), `browser test ${e.file} category valid or null`);
    check(e.replacement === null || (typeof e.replacement === "string" && e.replacement.length > 0), `browser test ${e.file} replacement null|string`);
    check(e.reason === null || typeof e.reason === "string", `browser test ${e.file} reason null|string`);
    check(e.waiver === null || typeof e.waiver === "string", `browser test ${e.file} waiver null|string`);
    check(Number.isInteger(e.testBlocksApprox) && e.testBlocksApprox >= 0, `browser test ${e.file} testBlocksApprox integer`);
    blocks += e.testBlocksApprox ?? 0;
    if (e.disposition === "ported" || e.disposition === "logic-moved" || e.disposition === "acceptance") {
      check(typeof e.replacement === "string" && e.replacement.length > 0, `browser test ${e.file} ${e.disposition} requires replacement`);
    }
    if (e.disposition === "waived") {
      check(typeof e.reason === "string" && e.reason.trim().length >= 8, `browser test ${e.file} waived requires reason`);
      check(typeof e.waiver === "string" && waiversById.has(e.waiver), `browser test ${e.file} waived references existing waiver`);
      if (typeof e.waiver === "string" && waiversById.has(e.waiver)) {
        const w = waiversById.get(e.waiver);
        eq(w.scope, "browser-test", `waiver ${w.id} for ${e.file} has browser-test scope`);
        if (typeof w.browserTest === "string") eq(w.browserTest, e.file, `waiver ${w.id} browserTest matches ${e.file}`);
      }
    } else {
      eq(e.waiver, null, `browser test ${e.file} non-waived entry has null waiver`);
    }
  }
  const summary = browserDoc.summary ?? {};
  eq(summary.total, entries.length, "browser-tests.json summary.total");
  eq(summary.testBlocksApprox, blocks, "browser-tests.json summary.testBlocksApprox");
  for (const [k, v] of Object.entries(summary.byDisposition ?? {})) {
    eq(v, byDisposition[k] ?? 0, `browser-tests.json summary.byDisposition.${k}`);
  }
}

// ── goldens/web/manifest.json ────────────────────────────────────────────────
const manifest = readJson("parity/ui/goldens/web/manifest.json");
if (manifest) {
  eq(manifest.schemaVersion, 1, "goldens/web/manifest.json schemaVersion");
  check(Array.isArray(manifest.goldens) && manifest.goldens.length > 0, "goldens/web/manifest.json has at least one golden");
  const goldenDir = path.join(uiDir, "goldens/web");
  for (const g of manifest.goldens ?? []) {
    check(typeof g.id === "string" && g.id.length > 0, "golden id");
    eq(g.surface, "web", `golden ${g.id} surface`);
    check(typeof g.route === "string" && g.route.startsWith("/"), `golden ${g.id} route`);
    for (const kind of ["screenshot", "a11y"]) {
      const rel = g[kind];
      check(typeof rel === "string" && rel.length > 0, `golden ${g.id} ${kind} path`);
      if (typeof rel === "string") {
        const full = path.join(goldenDir, rel);
        check(fs.existsSync(full), `golden ${g.id} ${kind} file exists (${rel})`);
        if (fs.existsSync(full) && g.sha256?.[kind]) {
          eq(sha256(full), g.sha256[kind], `golden ${g.id} ${kind} sha256`);
        }
      }
    }
    if (typeof g.a11y === "string" && fs.existsSync(path.join(goldenDir, g.a11y))) {
      const tree = JSON.parse(fs.readFileSync(path.join(goldenDir, g.a11y), "utf8"));
      check(Array.isArray(tree.nodes) && tree.nodes.length > 0, `golden ${g.id} a11y tree has nodes`);
      check(typeof tree.url === "string" && tree.url.startsWith("/"), `golden ${g.id} a11y tree url`);
    }
  }
}

if (failures.length > 0) {
  console.error(`UI parity ledger validation FAILED: ${failures.length} failure(s) across ${checks} checks`);
  for (const f of failures.slice(0, 100)) console.error(` - ${f}`);
  if (failures.length > 100) console.error(` ... and ${failures.length - 100} more`);
  process.exit(1);
}
console.log(`UI parity ledgers OK: ${checks} checks passed (103 features / 515 cells, 241 browser tests, ${waiversById.size} waiver(s), ${manifest?.goldens?.length ?? 0} golden(s))`);
