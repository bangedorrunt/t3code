#!/usr/bin/env node
// Captures the C1 shell goldens (appearance page, settings index, thread view, diagnostics) into
// parity/ui/goldens/web/ and merges them into manifest.json alongside the C0 home/ui-kit goldens.
// Run parity/ui/scripts/capture-goldens.mjs first when home/ui-kit change, then this script.
//   node apps/web/scripts/capture-shell-goldens.mjs          capture + merge manifest entries
//   node apps/web/scripts/capture-shell-goldens.mjs --check  re-capture and compare to manifest
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  captureA11yTree,
  goldenDir,
  loadPlaywright,
  openSettledPage,
  sha256,
  startWebHost,
} from "../../../../parity/ui/scripts/lib/web-golden.mjs";

const GOLDENS = [
  {
    id: "web/settings-appearance",
    route: "/settings/appearance",
    state: "hydrated · live-subscription connected · appearance page (System dark, locale en)",
    screenshot: "settings-appearance.png",
    a11y: "settings-appearance.a11y.json",
    wait: async (page) => {
      await page.waitForSelector('[data-appearance-page="1"]', { timeout: 10000 });
    },
  },
  {
    id: "web/settings-index",
    route: "/settings",
    state: "hydrated · live-subscription connected · settings layout with 29 sections",
    screenshot: "settings-index.png",
    a11y: "settings-index.a11y.json",
    wait: async (page) => {
      await page.waitForFunction(() => document.querySelectorAll(".settings-tile").length === 28, null, { timeout: 10000 });
    },
  },
  {
    id: "web/thread",
    route: "/threads/local/thread-welcome",
    state: "hydrated · live-subscription connected · thread-welcome snapshot (2 messages)",
    screenshot: "thread.png",
    a11y: "thread.a11y.json",
    wait: async (page) => {
      await page.waitForFunction(() => document.querySelectorAll(".msg").length === 2, null, { timeout: 10000 });
    },
  },
  {
    id: "web/settings-diagnostics",
    route: "/settings/diagnostics",
    state: "hydrated · live-subscription connected · RPC + SSE diagnostics (seq 0)",
    screenshot: "settings-diagnostics.png",
    a11y: "settings-diagnostics.a11y.json",
    wait: async (page) => {
      await page.waitForFunction(() => document.querySelector(".live-message")?.textContent === "connected", null, { timeout: 10000 });
    },
  },
];

const viewport = { width: 1280, height: 900 };
const checkMode = process.argv.includes("--check");
const manifestPath = join(goldenDir, "manifest.json");
let host = null;

async function capture(browser, golden) {
  const { context, page } = await openSettledPage(browser, host.base, golden.route, viewport);
  try {
    if (golden.wait) await golden.wait(page);
    await page.waitForFunction(() => document.querySelector(".conn-pill")?.textContent === "Connected", null, { timeout: 10000 });
    const png = await page.screenshot();
    const tree = await captureA11yTree(page);
    return { png, tree, a11yJson: `${JSON.stringify(tree, null, 2)}\n` };
  } finally {
    await context.close();
  }
}

try {
  if (checkMode && !existsSync(manifestPath)) {
    console.error(`missing ${manifestPath}; run capture-shell-goldens.mjs first`);
    process.exit(1);
  }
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
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const entries = (manifest.goldens ?? []).filter((g) => !GOLDENS.some((x) => x.id === g.id));
    for (const { golden, png, tree, a11yJson } of captured) {
      writeFileSync(join(goldenDir, golden.screenshot), png);
      writeFileSync(join(goldenDir, golden.a11y), a11yJson);
      entries.push({
        id: golden.id,
        surface: "web",
        route: golden.route,
        state: golden.state,
        viewport,
        screenshot: golden.screenshot,
        a11y: golden.a11y,
        sha256: { screenshot: sha256(png), a11y: sha256(a11yJson) },
      });
      console.log(`captured ${golden.id}: ${join(goldenDir, golden.screenshot)} (${png.length} B), ${join(goldenDir, golden.a11y)} (${tree.nodes.length} top-level nodes)`);
    }
    manifest.goldens = entries;
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  } else {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const failures = [];
    for (const { golden, png, a11yJson } of captured) {
      const entry = manifest.goldens?.find((g) => g.id === golden.id);
      if (!entry) failures.push(`manifest missing golden ${golden.id}`);
      const committedA11y = existsSync(join(goldenDir, golden.a11y)) ? readFileSync(join(goldenDir, golden.a11y), "utf8") : "";
      if (committedA11y !== a11yJson) failures.push(`a11y tree differs for ${golden.id}`);
      if (entry?.sha256?.a11y && entry.sha256.a11y !== sha256(a11yJson)) failures.push(`a11y sha256 differs from manifest for ${golden.id}`);
      if (entry?.sha256?.screenshot && entry.sha256.screenshot !== sha256(png)) failures.push(`screenshot bytes differ for ${golden.id}`);
      if (failures.length === 0) console.log(`shell golden check OK: ${golden.id}`);
    }
    if (failures.length > 0) {
      console.error(`shell golden check FAILED (${failures.length}):`);
      for (const f of failures) console.error(` - ${f}`);
      process.exit(1);
    }
  }
} catch (error) {
  console.error("capture-shell-goldens failed:", error.message ?? error);
  process.exit(1);
} finally {
  host?.stop();
}
