#!/usr/bin/env node
// End-to-end smoke test for the C1 web slice in headless Chromium:
// SSR for shell/thread/settings routes (with and without JS), hydration, single-root shell +
// scoped stores across client-side route navigation, thread list + thread view + composer driven
// by the client-runtime stores against the local backend, Settings -> Appearance (theme, mode,
// locale, persistence, reset), diagnostics RPC + SSE, and the /ui-kit demo.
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
const countOccurrences = (text, needle) => text.split(needle).length - 1;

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
  ok(
    "SSR / renders shell (sidebar + topbar + main) and island",
    homeHtml.includes('data-bw-island="web-app"') &&
      homeHtml.includes('class="app-shell"') &&
      homeHtml.includes('class="sidebar"') &&
      homeHtml.includes('class="topbar"') &&
      homeHtml.includes('topbar-title">Threads<') &&
      homeHtml.includes('route-id">home<'),
  );
  const appearanceHtml = await (await fetch(`${base}/settings/appearance`)).text();
  ok(
    "SSR /settings/appearance renders appearance page",
    appearanceHtml.includes('data-appearance-page="1"') &&
      appearanceHtml.includes('topbar-title">Appearance<') &&
      appearanceHtml.includes('route-id">settings.appearance<') &&
      appearanceHtml.includes('id="language-select"') &&
      countOccurrences(appearanceHtml, 'data-theme-option="') === 5 &&
      countOccurrences(appearanceHtml, 'class="settings-link') === 29,
  );
  const generalHtml = await (await fetch(`${base}/settings/general`)).text();
  ok(
    "SSR /settings/general renders placeholder deep route",
    generalHtml.includes('data-placeholder-route="settings.general"') &&
      generalHtml.includes("Settings section general ships in a later C1 slice.") &&
      generalHtml.includes('topbar-title">General<') &&
      generalHtml.includes('route-id">settings.general<'),
  );
  const threadHtml = await (await fetch(`${base}/threads/local/thread-welcome`)).text();
  ok(
    "SSR /threads/local/thread-welcome renders thread route shell",
    threadHtml.includes("path: /threads/local/thread-welcome") &&
      threadHtml.includes("thread-loading") &&
      threadHtml.includes('route-id">thread<') &&
      threadHtml.includes('class="composer"'),
  );
  const health = await (await fetch(`${base}/__health`)).text();
  ok("health endpoint", health === "ok");

  const chromium = await loadPlaywright();
  browser = await chromium.launch({ headless: true });

  // 2. No-JS context: SSR content is fully readable without hydration.
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 900 } });
  const noJs = await noJsCtx.newPage();
  await noJs.goto(`${base}/settings/appearance`, { waitUntil: "domcontentloaded" });
  ok("no-JS SSR topbar title", (await noJs.locator(".topbar-title").textContent()) === "Appearance");
  ok("no-JS SSR route id", (await noJs.locator(".route-id").textContent()) === "settings.appearance");
  ok("no-JS SSR appearance theme cards", (await noJs.locator("[data-theme-option]").count()) === 5);
  ok("no-JS SSR settings navigation", (await noJs.locator("a.settings-link").count()) === 29);
  ok("no-JS SSR language selector", (await noJs.locator("#language-select option").count()) === 11);
  await noJs.goto(`${base}/settings/general`, { waitUntil: "domcontentloaded" });
  ok("no-JS SSR placeholder route title", (await noJs.locator(".topbar-title").textContent()) === "General");
  ok("no-JS SSR placeholder route note", (await noJs.locator(".settings-placeholder .page-desc").textContent()) === "Settings section general ships in a later C1 slice.");
  ok("no-JS SSR placeholder marker", (await noJs.locator('[data-placeholder-route="settings.general"]').count()) === 1);
  await noJsCtx.close();

  // 3. Hydrated app.
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  const failed = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("requestfailed", (r) => {
    const reason = r.failure()?.errorText || "";
    if (r.url().endsWith("/live") && reason.includes("ERR_ABORTED")) return;
    failed.push(`${r.url()} ${reason}`);
  });

  await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
  ok("pre-hydration SSR topbar title", (await page.locator(".topbar-title").textContent()) === "Threads");
  await page.waitForSelector('[data-bw-hydrated="1"]', { timeout: 15000 });
  ok("island hydrated", true);
  await page.evaluate(() => { window.__marker = "alive"; });

  // Shell loads threads + projects through orchestration.subscribeShell and renders the sidebar.
  await page.waitForFunction(() => document.querySelectorAll(".thread-row").length === 4, null, { timeout: 10000 });
  const rowTitles = await page.locator(".thread-row-title").allTextContents();
  ok(
    "sidebar renders 4 threads sorted by latest user message",
    JSON.stringify(rowTitles) === JSON.stringify(["Porting the 49-route table", "Timeline rendering showcase", "Theme and locale settings", "Welcome to t3code"]),
    JSON.stringify(rowTitles),
  );
  ok("sidebar groups threads under project", (await page.locator(".sidebar-project-name").textContent()) === "t3code");
  ok("sidebar shows archived count", (await page.locator(".sidebar-archived").textContent()) === "Archived 1");
  ok("sidebar shows appearance meta", (await page.locator(".sidebar-theme-meta").textContent()) === "T3 Chat · System");
  await page.waitForFunction(() => document.querySelector(".conn-pill")?.textContent === "Connected", null, { timeout: 10000 });
  ok("live SSE connects and topbar shows Connected", true);
  ok("home renders thread cards", (await page.locator(".thread-card").count()) === 4);

  // Client-side route navigation to a thread; no reload, shell state preserved.
  await page.locator('.thread-row[data-thread-id="thread-welcome"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".msg").length === 2, null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector(".thread-title")?.textContent === "Welcome to t3code", null, { timeout: 10000 });
  ok("thread route navigation without reload", (await page.evaluate(() => window.__marker)) === "alive" && page.url().endsWith("/threads/local/thread-welcome"), `url=${page.url()}`);
  ok("thread route id in topbar", (await page.locator(".route-id").textContent()) === "thread");
  ok("thread route path in main pane", (await page.locator(".route-path").textContent()) === "path: /threads/local/thread-welcome");
  ok("active thread row marked aria-current", (await page.locator('.thread-row[data-thread-id="thread-welcome"]').getAttribute("aria-current")) === "page");
  ok("thread timeline renders 2 messages", (await page.locator(".msg").count()) === 2);
  const roles = await page.locator(".msg-role").allTextContents();
  const texts = await page.locator(".msg-text").allTextContents();
  ok("thread roles are localized", JSON.stringify(roles) === JSON.stringify(["You", "Assistant"]), JSON.stringify(roles));
  ok(
    "thread messages render snapshot text",
    texts[0] === "How does the Blood web client work?" &&
      texts[1] === "It hydrates one zero-import island, then streams shell and thread snapshots from the local backend.",
  );

  // Rich timeline: markdown, code, math, mermaid, attachments, tool rows, streaming, stick-to-bottom.
  await page.locator('.thread-row[data-thread-id="thread-showcase"]').click();
  await page.waitForFunction(() => document.querySelector(".thread-title")?.textContent === "Timeline rendering showcase" && document.querySelectorAll(".msg").length === 2, null, { timeout: 10000 });
  ok("showcase thread renders two messages", (await page.locator(".msg").count()) === 2);
  ok("showcase thread header keeps running status from shell snapshot", (await page.locator(".thread-status").textContent()) === "Running", await page.locator(".thread-status").textContent());
  ok("markdown renders headings, emphasis, tables and task lists", (await page.locator(".md-body h2").first().textContent()) === "Timeline rendering" && (await page.locator(".md-body strong").first().textContent()) === "markdown" && (await page.locator(".md-body table").count()) === 1 && (await page.locator('.md-body input[type="checkbox"]').count()) === 2);
  ok("markdown renders highlighted code blocks", (await page.locator('.msg--assistant .md-code[data-lang="blood"] .tok-keyword').count()) >= 1 && (await page.locator('.msg--assistant .md-code[data-lang="python"] .tok-keyword').count()) >= 1 && (await page.locator(".msg--assistant .md-code-lang").count()) === 2);
  ok("markdown renders inline and display math SVG", (await page.locator(".md-math--inline svg").count()) >= 1 && (await page.locator(".md-math--display svg").count()) === 1);
  ok("markdown renders mermaid SVG", (await page.locator(".md-mermaid svg").count()) === 1 && (await page.locator(".md-mermaid svg text").count()) >= 2);
  const previewLoaded = await page.locator('img[src="/assets/timeline-preview.svg"]').evaluate((img) => img.complete && img.naturalWidth > 0);
  ok("markdown renders inline image from local asset", previewLoaded);
  ok("message attachments render image and file chips", (await page.locator(".attachment--image").count()) === 1 && (await page.locator(".attachment--file").count()) === 1 && (await page.locator(".attachment-name").allTextContents()).join(",").includes("timeline-sketch.png"));
  ok("tool and activity rows render as collapsible details", (await page.locator("details.activity").count()) === 15 && (await page.locator("details.activity[open]").count()) >= 5);
  ok("activity rows cover command, diff, search, subagent, tool, notice, error, approval, plan, todo, checkpoint, compaction", (await page.locator(".activity--command").count()) === 1 && (await page.locator(".activity--file_change").count()) === 1 && (await page.locator(".activity--file_search").count()) === 1 && (await page.locator(".activity--web_search").count()) === 1 && (await page.locator(".activity--subagent").count()) === 1 && (await page.locator(".activity--dynamic_tool").count()) === 1 && (await page.locator(".activity--notice").count()) === 1 && (await page.locator(".activity--error").count()) === 1 && (await page.locator(".activity--approval").count()) === 1 && (await page.locator(".activity--plan").count()) === 1 && (await page.locator(".activity--todo_list").count()) === 1 && (await page.locator(".activity--checkpoint").count()) === 1 && (await page.locator(".activity--compaction").count()) === 1 && (await page.locator(".activity--other").count()) === 1);
  ok("command row shows command line and output", (await page.locator(".activity--command .activity-cmdline").textContent()).includes("blood test 't3web.ui' --engine native") && (await page.locator(".activity--command .activity-code .md-code").count()) === 1);
  ok("file change row highlights diff additions and deletions", (await page.locator(".activity--file_change .tok-addition").count()) >= 1 && (await page.locator(".activity--file_change .tok-deletion").count()) >= 1 && (await page.locator(".activity--file_change .activity-diffstat").textContent()).includes("+142"));
  ok("streaming indicator shown for streaming assistant message", (await page.locator(".msg--assistant.msg--streaming").count()) === 1 && (await page.locator(".msg-streaming").textContent()).includes("Working") && (await page.locator(".timeline-streaming").count()) === 1);
  ok("timeline shows timestamps", (await page.locator(".msg-time").count()) === 2 && (await page.locator(".activity-time").count()) === 15);
  const reasoning = page.locator(".activity--reasoning").first();
  ok("completed activity row starts collapsed", (await reasoning.getAttribute("open")) === null);
  await reasoning.locator("summary").click();
  ok("activity row expands on summary click", (await reasoning.getAttribute("open")) !== null && (await reasoning.locator(".activity-text").textContent()).includes("draft the timeline renderer"));
  const scrollInfo = await page.evaluate(() => ({ scrollH: document.documentElement.scrollHeight, clientH: document.documentElement.clientHeight }));
  ok("showcase timeline is taller than the viewport", scrollInfo.scrollH > scrollInfo.clientH + 100, JSON.stringify(scrollInfo));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForSelector(".timeline-jump", { timeout: 5000 });
  ok("scrolling away from bottom shows jump-to-latest", (await page.locator(".timeline-jump button").count()) === 1);
  await page.locator(".timeline-jump button").click();
  await page.waitForFunction(() => !document.querySelector(".timeline-jump"), null, { timeout: 5000 });
  ok("jump-to-latest returns to the bottom and hides the button", true);

  await page.locator('.thread-row[data-thread-id="thread-welcome"]').click();
  await page.waitForFunction(() => document.querySelector(".thread-title")?.textContent === "Welcome to t3code" && document.querySelectorAll(".msg").length === 2, null, { timeout: 10000 });

  // Draft survives client-side navigation away and back (scoped threads store inside the island).
  await page.locator('textarea[name="message"]').fill("draft survives");
  await page.locator(".sidebar-foot-link", { hasText: "Appearance" }).click();
  await page.waitForFunction(() => document.querySelector(".topbar-title")?.textContent === "Appearance", null, { timeout: 5000 });
  await page.locator('.thread-row[data-thread-id="thread-welcome"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".msg").length === 2, null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector(".thread-title")?.textContent === "Welcome to t3code", null, { timeout: 10000 });
  ok("thread draft restored after route round-trip", (await page.locator('textarea[name="message"]').inputValue()) === "draft survives");
  ok("route round-trip kept marker alive", (await page.evaluate(() => window.__marker)) === "alive");

  // Send through the composer: optimistic pending message -> dispatchCommand -> thread + shell SSE update.
  await page.locator('textarea[name="message"]').fill("Hello from smoke");
  await page.locator('button[aria-label="Send message"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".msg").length === 3, null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll(".msg--pending").length === 0, null, { timeout: 10000 });
  const sentTexts = await page.locator(".msg-text").allTextContents();
  ok("composer send appends dispatched message", sentTexts.length === 3 && sentTexts[2] === "Hello from smoke", JSON.stringify(sentTexts));
  ok("composer clears after send", (await page.locator('textarea[name="message"]').inputValue()) === "");
  await page.waitForFunction(() => document.querySelector(".thread-row")?.getAttribute("data-thread-id") === "thread-welcome", null, { timeout: 10000 });
  ok("shell update reorders sidebar after send", true);

  // Sidebar search filters rows through the selector layer.
  await page.locator('input[name="search"]').fill("route");
  await page.waitForFunction(() => document.querySelectorAll(".thread-row").length === 1, null, { timeout: 5000 });
  ok("sidebar search filters thread rows", (await page.locator(".thread-row-title").textContent()) === "Porting the 49-route table");
  await page.locator('input[name="search"]').fill("");
  await page.waitForFunction(() => document.querySelectorAll(".thread-row").length === 4, null, { timeout: 5000 });

  // Sidebar toggle.
  await page.locator('.topbar button[aria-label="Toggle main sidebar"]').click();
  await page.waitForFunction(() => document.querySelector(".app-shell")?.className.includes("sidebar-closed"), null, { timeout: 5000 });
  ok("sidebar toggle collapses shell", true);
  await page.locator('.topbar button[aria-label="Toggle main sidebar"]').click();
  await page.waitForFunction(() => !document.querySelector(".app-shell")?.className.includes("sidebar-closed"), null, { timeout: 5000 });

  // New thread: thread.create dispatchCommand then navigate to the created thread.
  await page.locator("a.sidebar-new").click();
  await page.waitForFunction(() => document.querySelector(".topbar-title")?.textContent === "New thread", null, { timeout: 5000 });
  ok("new thread route", (await page.locator(".route-id").textContent()) === "new" && page.url().endsWith("/new"));
  await page.locator('input[name="title"]').fill("Smoke thread");
  await page.locator('button[aria-label="Create"]').click();
  await page.waitForFunction(() => window.location.pathname === "/threads/local/thread-local-1", null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector(".thread-title")?.textContent === "Smoke thread", null, { timeout: 10000 });
  ok("thread.create navigates to created thread", (await page.locator(".route-id").textContent()) === "thread");
  ok("created thread renders empty state", (await page.locator(".empty-thread").textContent()) === "Send a message to start the conversation.");
  await page.waitForFunction(() => document.querySelectorAll(".thread-row").length === 5, null, { timeout: 10000 });
  ok("created thread appears in sidebar", (await page.locator('.thread-row[data-thread-id="thread-local-1"] .thread-row-title').textContent()) === "Smoke thread");

  // Settings index + 29-route settings layout.
  await page.locator(".sidebar-foot-link", { hasText: "Settings" }).click();
  await page.waitForFunction(() => document.querySelector(".topbar-title")?.textContent === "Settings", null, { timeout: 5000 });
  ok("settings index route", (await page.locator(".route-id").textContent()) === "settings" && page.url().endsWith("/settings"));
  ok("settings index lists 28 section tiles", (await page.locator(".settings-tile").count()) === 28);
  ok("settings nav lists 29 routes", (await page.locator("a.settings-link").count()) === 29);

  // Settings -> Appearance.
  await page.locator("a.settings-link", { hasText: "Appearance" }).click();
  await page.waitForFunction(() => document.querySelector(".topbar-title")?.textContent === "Appearance", null, { timeout: 5000 });
  ok("appearance route without reload", (await page.evaluate(() => window.__marker)) === "alive" && page.url().endsWith("/settings/appearance"));
  ok("appearance route id", (await page.locator(".route-id").textContent()) === "settings.appearance");
  ok("appearance page renders 5 ui-kit themes", (await page.locator("[data-theme-option]").count()) === 5);
  ok("appearance page renders 11 locales", (await page.locator("#language-select option").count()) === 11);
  const canvasBefore = await page.locator(".app-shell").evaluate((el) => getComputedStyle(el).getPropertyValue("--app-theme-canvas"));

  await page.locator('button[aria-label="Theme: Grove"]').click();
  await page.waitForFunction(() => document.querySelector(".app-shell")?.getAttribute("data-theme-id") === "grove", null, { timeout: 5000 });
  const canvasAfter = await page.locator(".app-shell").evaluate((el) => getComputedStyle(el).getPropertyValue("--app-theme-canvas"));
  ok("theme selection updates root theme + tokens", canvasBefore !== canvasAfter, `${canvasBefore} -> ${canvasAfter}`);
  ok("theme selection updates active card", (await page.locator('[data-theme-option="grove"] .ui-badge').textContent()) === "Active");
  ok("theme selection updates sidebar meta", (await page.locator(".sidebar-theme-meta").textContent()) === "Grove · System");
  ok("theme selection persists to localStorage", (await page.evaluate(() => localStorage.getItem("t3code:theme"))) === "grove");

  await page.locator('button[aria-label="Appearance mode: Dark"]').click();
  await page.waitForFunction(() => document.querySelector(".app-shell")?.classList.contains("dark"), null, { timeout: 5000 });
  ok("dark mode applies dark class + document class", await page.evaluate(() => document.documentElement.classList.contains("dark")));
  ok("dark mode persists to localStorage", (await page.evaluate(() => localStorage.getItem("t3code:theme-appearance-mode"))) === "dark");
  ok("dark mode updates sidebar meta", (await page.locator(".sidebar-theme-meta").textContent()) === "Grove · Dark");
  await page.locator('button[aria-label="Appearance mode: Light"]').click();
  await page.waitForFunction(() => !document.querySelector(".app-shell")?.classList.contains("dark"), null, { timeout: 5000 });
  ok("light mode clears dark class", (await page.locator(".sidebar-theme-meta").textContent()) === "Grove · Light");
  await page.locator('button[aria-label="Appearance mode: System"]').click();
  await page.waitForFunction(() => document.querySelector('[data-mode="system"] button')?.classList.contains("ui-btn--primary"), null, { timeout: 5000 });
  ok("system mode persists follow-system flag", (await page.evaluate(() => localStorage.getItem("t3code:theme-follow-system"))) === "true");

  await page.selectOption("#language-select", "de");
  await page.waitForFunction(() => document.documentElement.lang === "de", null, { timeout: 5000 });
  const germanTitle = await page.locator(".topbar-title").textContent();
  ok("locale selection switches shell strings", germanTitle !== "Appearance" && germanTitle.length > 0, `title=${germanTitle}`);
  ok("locale selection persists to localStorage", (await page.evaluate(() => localStorage.getItem("t3code:language"))) === "de");

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-bw-hydrated="1"]', { timeout: 15000 });
  await page.waitForFunction((expected) => document.querySelector(".topbar-title")?.textContent === expected, germanTitle, { timeout: 10000 });
  ok(
    "appearance + locale survive reload",
    (await page.locator(".app-shell").getAttribute("data-theme-id")) === "grove" &&
      (await page.locator("#language-select").inputValue()) === "de" &&
      (await page.evaluate(() => document.documentElement.lang)) === "de",
  );

  await page.locator(".settings-actions button").click();
  await page.waitForFunction(() => document.querySelector(".app-shell")?.getAttribute("data-theme-id") === "t3-chat", null, { timeout: 5000 });
  await page.waitForFunction(() => document.documentElement.lang === "en", null, { timeout: 5000 });
  ok(
    "reset appearance restores defaults",
    (await page.locator(".topbar-title").textContent()) === "Appearance" &&
      (await page.locator(".sidebar-theme-meta").textContent()) === "T3 Chat · System" &&
      (await page.evaluate(() => localStorage.getItem("t3code:theme"))) === "t3-chat" &&
      (await page.evaluate(() => localStorage.getItem("t3code:language"))) === "en",
  );

  // Settings placeholder route + diagnostics page.
  await page.locator("a.settings-link", { hasText: "General" }).click();
  await page.waitForFunction(() => document.querySelector(".route-id")?.textContent === "settings.general", null, { timeout: 5000 });
  ok(
    "settings placeholder route keeps layout",
    (await page.locator(".topbar-title").textContent()) === "General" &&
      (await page.locator(".settings-placeholder .page-desc").textContent()) === "Settings section general ships in a later C1 slice." &&
      (await page.locator('[data-placeholder-route="settings.general"]').count()) === 1 &&
      (await page.locator("a.settings-link").count()) === 29,
  );

  await page.locator("a.settings-link", { hasText: "Diagnostics" }).click();
  await page.waitForFunction(() => document.querySelector(".route-id")?.textContent === "settings.diagnostics", null, { timeout: 5000 });
  await page.waitForFunction(() => /^live: live · seq \d+$/.test(document.querySelector(".live-pill")?.textContent || ""), null, { timeout: 10000 });
  ok("diagnostics live subscription connected", (await page.locator(".live-message").textContent()) === "connected" && (await page.locator(".live-kind").textContent()) === "hello");
  const seqBefore = Number((await page.locator(".live-pill").textContent()).match(/seq (\d+)/)[1]);

  await page.locator('input[name="name"]').fill("Ada");
  await page.locator('button[aria-label="Say hi (JSON)"]').click();
  await page.waitForFunction(() => document.querySelector(".result-json")?.textContent === "ok: hello Ada", null, { timeout: 8000 });
  ok("typed JSON RPC success", true);
  await page.waitForFunction(() => document.querySelector(".live-message")?.textContent === "hello Ada", null, { timeout: 8000 });
  ok("live subscription receives JSON RPC update", (await page.locator(".live-kind").textContent()) === "echo" && Number((await page.locator(".live-pill").textContent()).match(/seq (\d+)/)[1]) === seqBefore + 1);

  await page.locator('button[aria-label="Say hi (Wire)"]').click();
  await page.waitForFunction(() => document.querySelector(".result-wire")?.textContent === "ok: hello Ada", null, { timeout: 8000 });
  ok("typed Wire RPC success", true);
  await page.waitForFunction((expected) => document.querySelector(".live-pill")?.textContent === expected, `live: live · seq ${seqBefore + 2}`, { timeout: 8000 });
  ok("live subscription seq advances on Wire RPC", true);

  await page.locator('input[name="name"]').fill("");
  await page.locator('button[aria-label="Say hi (JSON)"]').click();
  await page.waitForFunction(() => document.querySelector(".result-json")?.textContent === "error 422: empty_name", null, { timeout: 8000 });
  ok("JSON RPC domain error decoded", true);
  await page.locator('button[aria-label="Say hi (Wire)"]').click();
  await page.waitForFunction(() => document.querySelector(".result-wire")?.textContent === "error 422: empty_name", null, { timeout: 8000 });
  ok("Wire RPC domain error decoded", true);
  ok("domain errors do not advance live seq", (await page.locator(".live-pill").textContent()) === `live: live · seq ${seqBefore + 2}`);

  // Second tab receives live updates published by the first tab's RPC.
  const page2 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page2.goto(`${base}/settings/diagnostics`, { waitUntil: "domcontentloaded" });
  await page2.waitForSelector('[data-bw-hydrated="1"]', { timeout: 15000 });
  await page2.waitForFunction(() => document.querySelector(".live-message")?.textContent === "connected", null, { timeout: 10000 });
  await page2.locator('input[name="name"]').fill("Grace");
  await page2.locator('button[aria-label="Say hi (JSON)"]').click();
  await page2.waitForFunction(() => document.querySelector(".result-json")?.textContent === "ok: hello Grace", null, { timeout: 8000 });
  await page.waitForFunction(() => document.querySelector(".live-message")?.textContent === "hello Grace", null, { timeout: 8000 });
  ok("second tab receives live update from server", true);
  await page2.close();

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
