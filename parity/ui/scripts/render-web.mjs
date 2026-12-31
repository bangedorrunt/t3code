#!/usr/bin/env node
// L6.3 headless render helper (headless Chromium screenshot, optionally with a11y tree).
// Usage: node parity/ui/scripts/render-web.mjs --out shot.png [--url /] [--a11y tree.json]
//        [--base http://127.0.0.1:PORT] [--width 1280] [--height 900]
// Without --base it starts blood/target/webhost-server (run blood/apps/web/scripts/build.sh first).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { captureA11yTree, loadPlaywright, openSettledPage, startWebHost } from "./lib/web-golden.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

const out = arg("--out", "");
if (!out) {
  console.error("render-web: --out <file.png> is required");
  process.exit(2);
}
const route = arg("--url", "/");
const a11yOut = arg("--a11y", "");
const width = Number(arg("--width", "1280"));
const height = Number(arg("--height", "900"));
const givenBase = arg("--base", "");

let host = null;
try {
  const base = givenBase || (host = await startWebHost()).base;
  const chromium = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  try {
    const { context, page } = await openSettledPage(browser, base, route, { width, height });
    mkdirSync(dirname(out), { recursive: true });
    await page.screenshot({ path: out });
    console.log(`render: ${out} (${width}x${height}, ${route})`);
    if (a11yOut) {
      const tree = await captureA11yTree(page);
      mkdirSync(dirname(a11yOut), { recursive: true });
      writeFileSync(a11yOut, `${JSON.stringify(tree, null, 2)}\n`);
      console.log(`a11y snapshot: ${a11yOut} (${tree.nodes.length} top-level nodes)`);
    }
    await context.close();
  } finally {
    await browser.close();
  }
} finally {
  host?.stop();
}
