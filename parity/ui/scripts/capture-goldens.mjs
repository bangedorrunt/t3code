#!/usr/bin/env node
// L6.3 golden capture/check for the demo web golden ("web/home").
//   node parity/ui/scripts/capture-goldens.mjs          capture into parity/ui/goldens/web/
//   node parity/ui/scripts/capture-goldens.mjs --check  re-capture and compare to the committed golden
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

const GOLDEN = {
  id: "web/home",
  surface: "web",
  route: "/",
  state: "hydrated · live-subscription connected · initial shell",
  viewport: { width: 1280, height: 900 },
  screenshot: "home.png",
  a11y: "home.a11y.json",
};

const checkMode = process.argv.includes("--check");
let host = null;

async function capture() {
  const chromium = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  try {
    const { context, page } = await openSettledPage(browser, host.base, GOLDEN.route, GOLDEN.viewport);
    const png = await page.screenshot();
    const tree = await captureA11yTree(page);
    await context.close();
    return { png, tree };
  } finally {
    await browser.close();
  }
}

try {
  host = await startWebHost();
  const { png, tree } = await capture();
  const a11yJson = `${JSON.stringify(tree, null, 2)}\n`;

  if (!checkMode) {
    mkdirSync(goldenDir, { recursive: true });
    writeFileSync(join(goldenDir, GOLDEN.screenshot), png);
    writeFileSync(join(goldenDir, GOLDEN.a11y), a11yJson);
    const manifest = {
      schemaVersion: 1,
      description: "L6.3 demo web golden produced by parity/ui/scripts/capture-goldens.mjs. Verify with --check or validate-ui-ledgers.mjs (checksums).",
      provenance: { bloodWebPin: BLOOD_WEB_PIN, bloodToolchain: BLOOD_TOOLCHAIN, renderer: "headless Chromium (playwright-core)" },
      goldens: [
        {
          id: GOLDEN.id,
          surface: GOLDEN.surface,
          route: GOLDEN.route,
          state: GOLDEN.state,
          viewport: GOLDEN.viewport,
          screenshot: GOLDEN.screenshot,
          a11y: GOLDEN.a11y,
          sha256: { screenshot: sha256(png), a11y: sha256(a11yJson) },
        },
      ],
    };
    writeFileSync(join(goldenDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`captured ${GOLDEN.id}: ${join(goldenDir, GOLDEN.screenshot)} (${png.length} B), ${join(goldenDir, GOLDEN.a11y)} (${tree.nodes.length} top-level nodes)`);
  } else {
    const manifestPath = join(goldenDir, "manifest.json");
    if (!existsSync(manifestPath)) {
      console.error(`missing ${manifestPath}; run capture-goldens.mjs first`);
      process.exit(1);
    }
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const entry = manifest.goldens?.find((g) => g.id === GOLDEN.id);
    const failures = [];
    if (!entry) failures.push(`manifest missing golden ${GOLDEN.id}`);
    const committedA11y = existsSync(join(goldenDir, GOLDEN.a11y)) ? readFileSync(join(goldenDir, GOLDEN.a11y), "utf8") : "";
    const committedPng = existsSync(join(goldenDir, GOLDEN.screenshot)) ? readFileSync(join(goldenDir, GOLDEN.screenshot)) : Buffer.alloc(0);
    if (committedA11y !== a11yJson) failures.push(`a11y tree differs for ${GOLDEN.id}`);
    if (entry?.sha256?.a11y && entry.sha256.a11y !== sha256(a11yJson)) failures.push(`a11y sha256 differs from manifest for ${GOLDEN.id}`);
    if (entry?.sha256?.screenshot && entry.sha256.screenshot !== sha256(committedPng)) failures.push(`committed screenshot sha256 differs from manifest for ${GOLDEN.id}`);
    if (entry?.sha256?.screenshot && entry.sha256.screenshot !== sha256(png)) failures.push(`screenshot bytes differ for ${GOLDEN.id} (pixel diff is a later harness addition; re-capture if the change is intended)`);
    if (failures.length > 0) {
      console.error(`golden check FAILED (${failures.length}):`);
      for (const f of failures) console.error(` - ${f}`);
      process.exit(1);
    }
    console.log(`golden check OK: ${GOLDEN.id} (a11y exact match, screenshot sha256 match, ${tree.nodes.length} top-level nodes)`);
  }
} catch (error) {
  console.error("capture-goldens failed:", error.message ?? error);
  process.exit(1);
} finally {
  host?.stop();
}
