#!/usr/bin/env node
// Captures the C1 shell + timeline goldens (appearance page, settings index, thread view,
// diagnostics, timeline light/dark/code/tool states) into parity/ui/goldens/web/ and merges them
// into manifest.json alongside the C0 home/ui-kit goldens.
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
  {
    id: "web/timeline-light",
    route: "/threads/local/thread-showcase",
    state: "hydrated · live-subscription connected · timeline showcase (light) · markdown, math, mermaid, attachments, activity rows",
    screenshot: "timeline-light.png",
    a11y: "timeline-light.a11y.json",
    wait: showcaseWait,
    prepare: async (page) => {
      await page.emulateMedia({ colorScheme: "light" });
      await page.waitForFunction(() => !document.querySelector(".app-shell")?.classList.contains("dark"), null, { timeout: 5000 });
      await page.evaluate(() => window.scrollTo(0, 0));
    },
  },
  {
    id: "web/timeline-dark",
    route: "/threads/local/thread-showcase",
    state: "hydrated · live-subscription connected · timeline showcase (dark) · markdown, math, mermaid, attachments, activity rows",
    screenshot: "timeline-dark.png",
    a11y: "timeline-dark.a11y.json",
    wait: showcaseWait,
    prepare: async (page) => {
      await page.evaluate(() => window.scrollTo(0, 0));
    },
  },
  {
    id: "web/timeline-code",
    route: "/threads/local/thread-showcase",
    state: "hydrated · live-subscription connected · timeline showcase · highlighted Blood code, table, display math, mermaid diagram",
    screenshot: "timeline-code.png",
    a11y: "timeline-code.a11y.json",
    viewport: { width: 1280, height: 1500 },
    wait: showcaseWait,
    prepare: async (page) => {
      await page.evaluate(() => {
        const el = document.querySelector(".msg--assistant");
        if (el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 72));
      });
      await page.waitForFunction(() => document.querySelectorAll(".md-mermaid svg").length === 1, null, { timeout: 5000 });
    },
  },
  {
    id: "web/composer-empty",
    route: "/threads/local/thread-welcome",
    state: "hydrated · live-subscription connected · empty composer with markdown toolbar, pickers and disabled send",
    screenshot: "composer-empty.png",
    a11y: "composer-empty.a11y.json",
    wait: composerWait,
    prepare: async (page) => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    },
  },
  {
    id: "web/composer-light",
    route: "/threads/local/thread-welcome",
    state: "hydrated · live-subscription connected · light composer with typed markdown draft and live preview",
    screenshot: "composer-light.png",
    a11y: "composer-light.a11y.json",
    wait: composerWait,
    prepare: async (page) => {
      await page.emulateMedia({ colorScheme: "light" });
      await page.waitForFunction(() => !document.querySelector(".app-shell")?.classList.contains("dark"), null, { timeout: 5000 });
      await page.locator('textarea[name="message"]').fill("## Release plan\n\n**Ship** the composer with `markdown` preview.\n\n- mentions\n- slash commands\n\n> Ready for review");
      await page.locator('button[aria-label="Show rendered markdown"]').click();
      await page.waitForSelector("[data-composer-preview]", { timeout: 5000 });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    },
  },
  {
    id: "web/composer-mention",
    route: "/threads/local/thread-welcome",
    state: "hydrated · live-subscription connected · composer @-mention context menu over file results",
    screenshot: "composer-mention.png",
    a11y: "composer-mention.a11y.json",
    wait: composerWait,
    prepare: async (page) => {
      const ta = page.locator('textarea[name="message"]');
      await ta.fill("");
      await ta.pressSequentially("@comp");
      await page.waitForSelector(".composer-menu", { timeout: 5000 });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    },
  },
  {
    id: "web/composer-attachments",
    route: "/threads/local/thread-welcome",
    state: "hydrated · live-subscription connected · composer attachment chips with image thumbnail and file badge",
    screenshot: "composer-attachments.png",
    a11y: "composer-attachments.a11y.json",
    wait: composerWait,
    prepare: async (page) => {
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAPElEQVR42mPw7/r+HxnLWXWhYELyDJRoBokxUKIZbgC5msEGUKIZwwByApSBEs1wAyiJSobRdDCaDoAYAK9fWB9yq5EXAAAAAElFTkSuQmCC", "base64");
      await page.locator("#composer-file-input").setInputFiles([
        { name: "composer-spec.md", mimeType: "text/markdown", buffer: Buffer.from("# Composer spec\n") },
        { name: "preview-tile.png", mimeType: "image/png", buffer: png },
      ]);
      await page.waitForFunction(
        () => document.querySelectorAll(".composer-attachment").length === 2 &&
          (document.querySelector(".composer-attachment-thumb")?.getAttribute("src") || "").startsWith("data:image/png"),
        null,
        { timeout: 8000 },
      );
      await page.locator('textarea[name="message"]').fill("Review these before I send");
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    },
  },
  {
    id: "web/composer-model-picker",
    route: "/threads/local/thread-welcome",
    state: "hydrated · live-subscription connected · composer model picker popover with search and provider groups",
    screenshot: "composer-model-picker.png",
    a11y: "composer-model-picker.a11y.json",
    wait: composerWait,
    prepare: async (page) => {
      await page.locator('button[aria-label^="Model:"]').click();
      await page.waitForSelector('[data-composer-popover="model"]', { timeout: 5000 });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    },
  },
  {
    id: "web/composer-mode-picker",
    route: "/threads/local/thread-welcome",
    state: "hydrated · live-subscription connected · composer permission + interaction-mode picker popover",
    screenshot: "composer-mode-picker.png",
    a11y: "composer-mode-picker.a11y.json",
    wait: composerWait,
    prepare: async (page) => {
      await page.locator('button[aria-label^="Permissions:"]').click();
      await page.waitForSelector('[data-composer-popover="mode"]', { timeout: 5000 });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    },
  },
  {
    id: "web/composer-streaming",
    route: "/threads/local/thread-showcase",
    state: "hydrated · live-subscription connected · running showcase thread with Stop button and disabled empty Send",
    screenshot: "composer-streaming.png",
    a11y: "composer-streaming.a11y.json",
    wait: showcaseWait,
    prepare: async (page) => {
      await page.waitForSelector('button[aria-label="Stop"]', { timeout: 5000 });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    },
  },
  {
    id: "web/timeline-tools",
    route: "/threads/local/thread-showcase",
    state: "hydrated · live-subscription connected · timeline showcase · expanded command, diff, search, subagent and tool activity rows",
    screenshot: "timeline-tools.png",
    a11y: "timeline-tools.a11y.json",
    viewport: { width: 1280, height: 1200 },
    wait: showcaseWait,
    prepare: async (page) => {
      const fileChange = page.locator(".activity--file_change").first();
      if ((await fileChange.getAttribute("open")) === null) await fileChange.locator("summary").click();
      await page.locator(".activity--command").first().scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollBy(0, -80));
    },
  },
  {
    id: "web/approval-pending",
    route: "/threads/local/thread-showcase",
    state: "hydrated · live-subscription connected · pending approval row with approve, session allow, and decline buttons",
    screenshot: "approval-pending.png",
    a11y: "approval-pending.a11y.json",
    wait: showcaseWait,
    prepare: async (page) => {
      await page.waitForSelector(".activity--approval .approval-actions", { timeout: 5000 });
      await page.locator(".activity--approval").scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollBy(0, -120));
    },
  },
  {
    id: "web/streaming-deltas",
    route: "/threads/local/thread-appearance",
    state: "hydrated · live-subscription connected · live turn-item deltas streaming reasoning and command rows into the timeline",
    screenshot: "streaming-deltas.png",
    a11y: "streaming-deltas.a11y.json",
    wait: async (page) => {
      await page.waitForFunction(
        () => document.querySelector(".thread-title")?.textContent === "Theme and locale settings" &&
          document.querySelectorAll(".msg").length === 2 &&
          !!document.querySelector(".composer-tools"),
        null,
        { timeout: 10000 },
      );
    },
    prepare: async (page) => {
      await page.locator('textarea[name="message"]').fill("stream the live deltas");
      await page.locator('button[aria-label="Send message"]').click();
      await page.waitForFunction(
        () => {
          const r = document.querySelector(".activity--reasoning .activity-text")?.textContent || "";
          const c = document.querySelector(".activity--command .activity-code")?.textContent || "";
          return r.includes("Inspecting the request") && r.includes("Drafting the changes.") && c.includes("running 8 tests");
        },
        null,
        { timeout: 10000 },
      );
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    },
  },
  {
    id: "web/stop-state",
    route: "/threads/local/thread-routes",
    state: "hydrated · live-subscription connected · unresponsive run banner with Force stop after Stop on a waiting approval run",
    screenshot: "stop-state.png",
    a11y: "stop-state.a11y.json",
    wait: async (page) => {
      await page.waitForFunction(
        () => document.querySelector(".thread-title")?.textContent === "Porting the 49-route table" &&
          document.querySelectorAll(".msg").length === 2 &&
          !!document.querySelector(".composer-tools"),
        null,
        { timeout: 10000 },
      );
    },
    prepare: async (page) => {
      await page.locator('textarea[name="message"]').fill("please get stuck");
      await page.locator('button[aria-label="Send message"]').click();
      await page.waitForFunction(() => !!document.querySelector('.activity--approval .approval-actions button[data-decision="accept"]'), null, { timeout: 10000 });
      await page.locator('button[aria-label="Stop"]').click();
      await page.waitForFunction(() => document.querySelector('.run-stop[data-run-stop="unresponsive"]') !== null, null, { timeout: 10000 });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    },
  },
];

async function composerWait(page) {
  await page.waitForFunction(
    () => document.querySelectorAll(".msg").length === 2 &&
      document.querySelector('button[aria-label^="Model:"]')?.textContent?.includes("Codex · GPT-5 Codex") &&
      !!document.querySelector(".composer-tools"),
    null,
    { timeout: 10000 },
  );
}

async function showcaseWait(page) {
  await page.waitForFunction(
    () => document.querySelector(".thread-title")?.textContent === "Timeline rendering showcase" &&
      document.querySelectorAll(".msg").length === 2 &&
      document.querySelectorAll("details.activity").length === 15 &&
      document.querySelectorAll(".md-mermaid svg").length === 1 &&
      document.querySelectorAll(".md-math svg").length >= 2,
    null,
    { timeout: 10000 },
  );
}

const viewport = { width: 1280, height: 900 };
const checkMode = process.argv.includes("--check");
const manifestPath = join(goldenDir, "manifest.json");
let host = null;

async function capture(browser, golden) {
  const { context, page } = await openSettledPage(browser, host.base, golden.route, golden.viewport ?? viewport);
  try {
    if (golden.wait) await golden.wait(page);
    await page.waitForFunction(() => document.querySelector(".conn-pill")?.textContent === "Connected", null, { timeout: 10000 });
    if (golden.prepare) await golden.prepare(page);
    await page.evaluate(async () => {
      const images = Array.from(document.images);
      await Promise.all(images.map((img) => (img.complete ? Promise.resolve() : new Promise((resolve) => { img.onload = resolve; img.onerror = resolve; }))));
      if (document.fonts?.ready) await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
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
