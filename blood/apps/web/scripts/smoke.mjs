#!/usr/bin/env node
// End-to-end smoke test for the C0 web-host foundation in headless Chromium:
// SSR (per route, with and without JS), hydration, single-root shell + scoped stores
// across client-side route navigation, typed JSON + Wire RPC, and the SSE live subscription.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const bloodDir = resolve(scriptDir, "../../..");
const targetDir = join(bloodDir, "target");
const portFile = join(targetDir, "smoke.port");
const serverBin = join(targetDir, "webhost-server");
const wasmPath = join(targetDir, "app.wasm");

async function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_CORE,
    "playwright-core",
    "/Users/bangedorrunt/workspace/hachiko/terminal/node_modules/playwright-core",
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (candidate.startsWith("/")) {
        if (!existsSync(join(candidate, "index.mjs"))) continue;
        const mod = await import(pathToFileURL(join(candidate, "index.mjs")).href);
        return mod.chromium ?? mod.default?.chromium;
      }
      const mod = await import(candidate);
      return mod.chromium ?? mod.default?.chromium;
    } catch {
      // try next candidate
    }
  }
  throw new Error("playwright-core not found; set PLAYWRIGHT_CORE to its package directory");
}

const results = [];
const ok = (name, cond, extra = "") => {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`);
};

async function waitForPort() {
  for (let i = 0; i < 600; i += 1) {
    try {
      const text = readFileSync(portFile, "utf8").trim();
      const port = Number(text);
      if (port > 0) {
        const res = await fetch(`http://127.0.0.1:${port}/__health`);
        if (res.ok) return port;
      }
    } catch {
      // keep waiting
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("server did not become healthy");
}

if (!existsSync(serverBin) || !existsSync(wasmPath)) {
  console.error("Missing target/webhost-server or target/app.wasm; run apps/web/scripts/build.sh first.");
  process.exit(2);
}

rmSync(portFile, { force: true });
const server = spawn(serverBin, ["--port", "0", "--port-file", portFile, "--root", ".", "--wasm", "target/app.wasm"], {
  cwd: bloodDir,
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => { serverLog += d; });
server.stderr.on("data", (d) => { serverLog += d; });

let browser;
try {
  const port = await waitForPort();
  const base = `http://127.0.0.1:${port}`;
  console.log(`webhost-server listening on ${base}`);

  // 1. Raw SSR HTML before any JS runs.
  const homeHtml = await (await fetch(`${base}/`)).text();
  ok("SSR / renders shell title and island", homeHtml.includes("route-title") && homeHtml.includes(">Threads<") && homeHtml.includes('data-bw-island="web-app"'));
  ok("SSR / includes server greeting and initial live state", homeHtml.includes("hello from SSR") && homeHtml.includes("live: connecting · seq 0"));
  const settingsHtml = await (await fetch(`${base}/settings/general`)).text();
  ok("SSR /settings/general renders deep route", settingsHtml.includes("Settings section: General") && settingsHtml.includes("path: /settings/general") && settingsHtml.includes(">General<"));
  const health = await (await fetch(`${base}/__health`)).text();
  ok("health endpoint", health === "ok");

  const chromium = await loadPlaywright();
  browser = await chromium.launch({ headless: true });

  // 2. No-JS context: SSR content is fully readable without hydration.
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 900 } });
  const noJs = await noJsCtx.newPage();
  await noJs.goto(`${base}/settings/general`, { waitUntil: "domcontentloaded" });
  ok("no-JS SSR route title", (await noJs.locator(".route-title").textContent()) === "General");
  ok("no-JS SSR route path", (await noJs.locator(".route-path").textContent()) === "path: /settings/general");
  ok("no-JS SSR server greeting", (await noJs.locator(".server-greeting").textContent()) === "server: hello from SSR");
  await noJsCtx.close();

  // 3. Hydrated app.
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  const failed = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("requestfailed", (r) => failed.push(`${r.url()} ${r.failure()?.errorText || ""}`));

  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  ok("pre-hydration SSR title", (await page.locator(".route-title").textContent()) === "Threads");
  await page.waitForSelector('[data-bw-hydrated="1"]', { timeout: 15000 });
  ok("island hydrated", true);
  await page.evaluate(() => { window.__marker = "alive"; });

  // Shell counter + scoped store.
  await page.locator("button", { hasText: "Count: 0" }).click();
  await page.waitForFunction(() => document.querySelector(".count-label")?.textContent === "count: 1", null, { timeout: 5000 });
  ok("counter increments (shell store)", true);

  // Live SSE subscription connects and receives the initial hello frame.
  await page.waitForFunction(() => (document.querySelector(".live-pill")?.textContent || "").startsWith("live: live"), null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector(".live-message")?.textContent === "connected", null, { timeout: 10000 });
  ok("live subscription opens and receives hello", (await page.locator(".live-pill").textContent()) === "live: live · seq 0");

  // Client-side route navigation (no reload, shell state preserved).
  await page.locator("a.nav-link", { hasText: "Settings" }).click();
  await page.waitForFunction(() => document.querySelector(".route-title")?.textContent === "General", null, { timeout: 5000 });
  ok("route nav /settings/general without reload", (await page.evaluate(() => window.__marker)) === "alive" && page.url().endsWith("/settings/general"), `url=${page.url()}`);
  ok("route id updates in shell", (await page.locator(".route-id").textContent()) === "settings.general");
  ok("shell state preserved across route nav", (await page.locator(".count-label").textContent()) === "count: 1");
  ok("settings page shows section links", (await page.locator("a.settings-link").count()) >= 28);

  // Scoped threads store: draft survives navigating away and back.
  await page.locator("a.nav-link", { hasText: "Demo thread" }).click();
  await page.waitForFunction(() => document.querySelector(".route-title")?.textContent === "Thread", null, { timeout: 5000 });
  await page.locator('input[name="draft"]').fill("draft one");
  await page.waitForFunction(() => document.querySelector(".draft-saved")?.textContent === "saved draft: draft one", null, { timeout: 5000 });
  ok("thread draft saved in Keyed store", (await page.locator(".draft-count").textContent()).includes("cached drafts: 1 (demo)"));
  await page.locator("a.nav-link", { hasText: "Threads" }).click();
  await page.waitForFunction(() => document.querySelector(".route-title")?.textContent === "Threads", null, { timeout: 5000 });
  await page.locator("a.nav-link", { hasText: "Demo thread" }).click();
  await page.waitForFunction(() => document.querySelector(".draft-saved")?.textContent === "saved draft: draft one", null, { timeout: 5000 });
  ok("thread draft restored after route round-trip", (await page.locator('input[name="draft"]').inputValue()) === "draft one");
  ok("route round-trip kept marker alive", (await page.evaluate(() => window.__marker)) === "alive");

  // Theme + sidebar toggles (shell store).
  await page.locator("button", { hasText: "Toggle theme" }).click();
  await page.waitForFunction(() => document.querySelector(".theme-label")?.textContent === "theme: light", null, { timeout: 5000 });
  ok("theme toggle updates shell", true);
  await page.locator("button", { hasText: "Toggle sidebar" }).click();
  await page.waitForFunction(() => document.querySelector(".app-shell")?.className.includes("sidebar-closed"), null, { timeout: 5000 });
  ok("sidebar toggle collapses shell", true);
  await page.locator("button", { hasText: "Toggle sidebar" }).click();
  await page.waitForFunction(() => !document.querySelector(".app-shell")?.className.includes("sidebar-closed"), null, { timeout: 5000 });

  // Typed JSON RPC mutation + live update pushed to the SSE subscription.
  await page.locator('input[name="name"]').fill("Ada");
  await page.locator("button", { hasText: "Say hi (JSON)" }).click();
  await page.waitForFunction(() => document.querySelector(".result-json")?.textContent === "ok: hello Ada", null, { timeout: 8000 });
  ok("typed JSON RPC success", true);
  await page.waitForFunction(() => document.querySelector(".live-message")?.textContent === "hello Ada", null, { timeout: 8000 });
  ok("live subscription receives RPC update", (await page.locator(".live-pill").textContent()) === "live: live · seq 1" && (await page.locator(".live-kind").textContent()) === "echo", `pill=${await page.locator(".live-pill").textContent()}`);

  // Typed Wire RPC mutation.
  await page.locator("button", { hasText: "Say hi (Wire)" }).click();
  await page.waitForFunction(() => document.querySelector(".result-wire")?.textContent === "ok: hello Ada", null, { timeout: 8000 });
  ok("typed Wire RPC success", true);
  await page.waitForFunction(() => document.querySelector(".live-pill")?.textContent === "live: live · seq 2", null, { timeout: 8000 });
  ok("live subscription seq advances on Wire RPC", true);

  // Domain errors (422) decoded for both codecs.
  await page.locator('input[name="name"]').fill("");
  await page.locator("button", { hasText: "Say hi (JSON)" }).click();
  await page.waitForFunction(() => document.querySelector(".result-json")?.textContent === "error 422: empty_name", null, { timeout: 8000 });
  ok("JSON RPC domain error decoded", true);
  await page.locator("button", { hasText: "Say hi (Wire)" }).click();
  await page.waitForFunction(() => document.querySelector(".result-wire")?.textContent === "error 422: empty_name", null, { timeout: 8000 });
  ok("Wire RPC domain error decoded", true);

  // Second tab receives live updates published by the first tab's RPC.
  const page2 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page2.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  await page2.waitForSelector('[data-bw-hydrated="1"]', { timeout: 15000 });
  await page2.waitForFunction(() => document.querySelector(".live-message")?.textContent === "connected", null, { timeout: 10000 });
  await page2.locator('input[name="name"]').fill("Grace");
  await page2.locator("button", { hasText: "Say hi (JSON)" }).click();
  await page2.waitForFunction(() => document.querySelector(".result-json")?.textContent === "ok: hello Grace", null, { timeout: 8000 });
  await page.waitForFunction(() => document.querySelector(".live-message")?.textContent === "hello Grace", null, { timeout: 8000 });
  ok("second tab receives live update from server", true);

  // /ui-kit demo route: SSR + generated ui-kit assets + theme/locale/dialog interaction.
  const kitHtml = await (await fetch(`${base}/ui-kit`)).text();
  ok("SSR /ui-kit renders demo route", kitHtml.includes('class="ui-demo dark"') && kitHtml.includes('data-theme-id="t3-chat"') && kitHtml.includes(">UI kit<"));
  const kitCssRes = await fetch(`${base}/assets/ui-kit.css`);
  const kitCss = await kitCssRes.text();
  ok("ui-kit stylesheet served", kitCssRes.status === 200 && kitCss.includes("--app-theme-canvas") && kitCss.includes(".ui-btn--primary") && kitCss.includes(".ui-btn--icon-x::before"));
  const fontsJsRes = await fetch(`${base}/assets/ui-fonts.js`);
  const fontsJs = await fontsJsRes.text();
  ok("ui-fonts script served", fontsJsRes.status === 200 && fontsJs.includes("new FontFace") && fontsJs.includes("/assets/fonts/inter.woff2"));
  const interRes = await fetch(`${base}/assets/fonts/inter.woff2`);
  const mesloRes = await fetch(`${base}/assets/fonts/meslo.woff2`);
  ok("font files served", interRes.status === 200 && mesloRes.status === 200 && (await interRes.arrayBuffer()).byteLength > 10000 && (await mesloRes.arrayBuffer()).byteLength > 5000);

  const kitPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const kitErrors = [];
  const kitFailed = [];
  kitPage.on("pageerror", (e) => kitErrors.push(String(e)));
  kitPage.on("requestfailed", (r) => kitFailed.push(`${r.url()} ${r.failure()?.errorText || ""}`));
  await kitPage.goto(`${base}/ui-kit`, { waitUntil: "domcontentloaded" });
  await kitPage.waitForSelector('[data-bw-hydrated="1"]', { timeout: 15000 });
  const kitFonts = await kitPage.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.check("16px 'Inter Variable'") && document.fonts.check("16px 'MesloLGS NF'");
  });
  ok("ui-kit fonts registered", kitFonts);
  const bgBefore = await kitPage.locator(".ui-demo").evaluate((el) => getComputedStyle(el).backgroundColor);
  await kitPage.locator("button", { hasText: "grove" }).click();
  await kitPage.waitForFunction(() => document.querySelector(".ui-demo")?.getAttribute("data-theme-id") === "grove", null, { timeout: 5000 });
  const bgAfter = await kitPage.locator(".ui-demo").evaluate((el) => getComputedStyle(el).backgroundColor);
  ok("theme switcher updates data-theme-id + tokens", bgBefore !== bgAfter, `${bgBefore} -> ${bgAfter}`);
  await kitPage.locator('[role="tab"]', { hasText: "Deutsch" }).click();
  await kitPage.waitForFunction(() => document.querySelector(".ui-demo-sample")?.textContent?.includes("Speichern"), null, { timeout: 5000 });
  ok("locale switcher renders German catalog strings", (await kitPage.locator(".ui-demo-sample").first().textContent()).includes("Abbrechen"));
  await kitPage.locator("button", { hasText: "Open dialog" }).click();
  await kitPage.waitForSelector('[role="dialog"]', { timeout: 5000 });
  ok("dialog opens with role=dialog", (await kitPage.locator(".ui-dialog-title").textContent()) === "Löschen");
  await kitPage.locator(".ui-dialog-close").click();
  await kitPage.waitForFunction(() => document.querySelector(".ui-dialog") === null, null, { timeout: 5000 });
  ok("dialog closes via close button", true);
  ok("ui-kit page has no errors", kitErrors.length === 0 && kitFailed.length === 0, JSON.stringify([...kitErrors, ...kitFailed]));
  await kitPage.close();

  await page.screenshot({ path: join(targetDir, "smoke.png") });
  ok("no page errors", errors.length === 0, JSON.stringify(errors));
  ok("no failed requests", failed.length === 0, JSON.stringify(failed));

  const failedCount = results.filter((r) => !r.pass).length;
  mkdirSync(targetDir, { recursive: true });
  writeFileSync(join(targetDir, "smoke-results.json"), JSON.stringify({ results, failed: failedCount, errors, failed }, null, 2));
  console.log(`\nSUMMARY ${results.length - failedCount}/${results.length} passed`);
  process.exitCode = failedCount ? 1 : 0;
} catch (error) {
  console.error("smoke failed:", error);
  console.error("server log:\n" + serverLog.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  server.kill("SIGTERM");
}
