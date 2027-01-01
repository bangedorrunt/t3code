#!/usr/bin/env node
// L6.3 golden capture/check for the demo web goldens ("web/home" + "web/ui-kit").
//   node parity/ui/scripts/capture-goldens.mjs          capture into parity/ui/goldens/web/
//   node parity/ui/scripts/capture-goldens.mjs --check  re-capture and compare to the committed goldens
// Requires blood/target/webhost-server + blood/target/app.wasm (blood/apps/web/scripts/build.sh).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  BLOOD_TOOLCHAIN,
  BLOOD_WEB_PIN,
  captureA11yTree,
  goldenDir,
  loadPlaywright,
  openSettledPage,
  sha256,
  startWebHost,
} from "./lib/web-golden.mjs";

const GOLDENS = [
  {
    id: "web/home",
    surface: "web",
    route: "/",
    state: "hydrated · live-subscription connected · initial shell",
    viewport: { width: 1280, height: 900 },
    screenshot: "home.png",
    a11y: "home.a11y.json",
  },
  {
    id: "web/ui-kit",
    surface: "web",
    route: "/ui-kit",
    state: "hydrated · live-subscription connected · t3-chat dark · locale en · default demo state",
    viewport: { width: 1280, height: 900 },
    screenshot: "ui-kit.png",
    a11y: "ui-kit.a11y.json",
  },
];

const checkMode = process.argv.includes("--check");
let host = null;

async function capture(browser, golden) {
  const { context, page } = await openSettledPage(browser, host.base, golden.route, golden.viewport);
  const png = await page.screenshot();
  const tree = await captureA11yTree(page);
  await context.close();
  return { png, tree, a11yJson: `${JSON.stringify(tree, null, 2)}\n` };
}

try {
  host = await startWebHost();
  const chromium = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const captured = [];
  try {
    for (const golden of GOLDENS) {
      captured.push({ golden, ...(await capture(browser, golden)) });
    }
  } finally {
    await browser.close();
  }

  if (!checkMode) {
    mkdirSync(goldenDir, { recursive: true });
    const entries = [];
    for (const { golden, png, tree, a11yJson } of captured) {
      writeFileSync(join(goldenDir, golden.screenshot), png);
      writeFileSync(join(goldenDir, golden.a11y), a11yJson);
      entries.push({
        id: golden.id,
        surface: golden.surface,
        route: golden.route,
        state: golden.state,
        viewport: golden.viewport,
        screenshot: golden.screenshot,
        a11y: golden.a11y,
        sha256: { screenshot: sha256(png), a11y: sha256(a11yJson) },
      });
      console.log(`captured ${golden.id}: ${join(goldenDir, golden.screenshot)} (${png.length} B), ${join(goldenDir, golden.a11y)} (${tree.nodes.length} top-level nodes)`);
    }
    const manifest = {
      schemaVersion: 1,
      description: "L6.3 demo web goldens produced by parity/ui/scripts/capture-goldens.mjs. Verify with --check or validate-ui-ledgers.mjs (checksums).",
      provenance: { bloodWebPin: BLOOD_WEB_PIN, bloodToolchain: BLOOD_TOOLCHAIN, renderer: "headless Chromium (playwright-core)" },
      goldens: entries,
    };
    writeFileSync(join(goldenDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  } else {
    const manifestPath = join(goldenDir, "manifest.json");
    if (!existsSync(manifestPath)) {
      console.error(`missing ${manifestPath}; run capture-goldens.mjs first`);
      process.exit(1);
    }
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const failures = [];
    for (const { golden, png, tree, a11yJson } of captured) {
      const entry = manifest.goldens?.find((g) => g.id === golden.id);
      if (!entry) failures.push(`manifest missing golden ${golden.id}`);
      const committedA11y = existsSync(join(goldenDir, golden.a11y)) ? readFileSync(join(goldenDir, golden.a11y), "utf8") : "";
      const committedPng = existsSync(join(goldenDir, golden.screenshot)) ? readFileSync(join(goldenDir, golden.screenshot)) : Buffer.alloc(0);
      if (committedA11y !== a11yJson) failures.push(`a11y tree differs for ${golden.id}`);
      if (entry?.sha256?.a11y && entry.sha256.a11y !== sha256(a11yJson)) failures.push(`a11y sha256 differs from manifest for ${golden.id}`);
      if (entry?.sha256?.screenshot && entry.sha256.screenshot !== sha256(committedPng)) failures.push(`committed screenshot sha256 differs from manifest for ${golden.id}`);
      if (entry?.sha256?.screenshot && entry.sha256.screenshot !== sha256(png)) failures.push(`screenshot bytes differ for ${golden.id} (pixel diff is a later harness addition; re-capture if the change is intended)`);
      if (failures.length === 0) console.log(`golden check OK: ${golden.id} (a11y exact match, screenshot sha256 match, ${tree.nodes.length} top-level nodes)`);
    }
    if (failures.length > 0) {
      console.error(`golden check FAILED (${failures.length}):`);
      for (const f of failures) console.error(` - ${f}`);
      process.exit(1);
    }
  }
} catch (error) {
  console.error("capture-goldens failed:", error.message ?? error);
  process.exit(1);
} finally {
  host?.stop();
}
