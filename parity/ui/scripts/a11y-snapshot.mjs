#!/usr/bin/env node
// L6.3 a11y-tree snapshot helper.
// Usage: node parity/ui/scripts/a11y-snapshot.mjs [--url /] [--base http://127.0.0.1:PORT] [--out file.json]
//        [--width 1280] [--height 900]
// Without --base it starts blood/target/webhost-server (run blood/apps/web/scripts/build.sh first).
import { writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { mkdirSync } from "node:fs";
import { captureA11yTree, loadPlaywright, openSettledPage, startWebHost } from "./lib/web-golden.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

const route = arg("--url", "/");
const out = arg("--out", "");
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
    const tree = await captureA11yTree(page);
    const json = `${JSON.stringify(tree, null, 2)}\n`;
    if (out) {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, json);
      console.log(`a11y snapshot: ${out} (${tree.nodes.length} top-level nodes)`);
    } else {
      process.stdout.write(json);
    }
    await context.close();
  } finally {
    await browser.close();
  }
} finally {
  host?.stop();
}
