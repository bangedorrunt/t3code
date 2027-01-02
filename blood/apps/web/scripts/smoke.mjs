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
  const rpcLog = [];
  page.on("request", (r) => {
    if (r.method() !== "POST" || !r.url().includes("/rpc/orchestration.dispatchCommand")) return;
    try { rpcLog.push(JSON.parse(r.postData() || "{}")); } catch { /* ignore */ }
  });
  const waitRpcIn = async (list, pred, ms = 5000) => {
    const start = Date.now();
    while (Date.now() - start < ms) {
      const hit = list.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 25));
    }
    return null;
  };
  const waitRpc = (pred, ms) => waitRpcIn(rpcLog, pred, ms);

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
  await page.waitForFunction(() => document.querySelectorAll(".msg").length === 4, null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll(".msg--pending").length === 0, null, { timeout: 10000 });
  const sentTexts = await page.locator(".msg-text").allTextContents();
  ok("composer send appends dispatched message and starts a streaming reply", sentTexts.length === 4 && sentTexts[2] === "Hello from smoke" && sentTexts[3] === "Working on: Hello from smoke", JSON.stringify(sentTexts));
  ok("composer clears after send", (await page.locator('textarea[name="message"]').inputValue()) === "");
  await page.waitForFunction(() => document.querySelector(".thread-row")?.getAttribute("data-thread-id") === "thread-welcome", null, { timeout: 10000 });
  ok("shell update reorders sidebar after send", true);
  const smokeReq = await waitRpc((b) => b.type === "message.dispatch" && b.text === "Hello from smoke");
  ok("send button click dispatches start_immediately with empty attachments", !!smokeReq && smokeReq.dispatchMode?.type === "start_immediately" && Array.isArray(smokeReq.attachments) && smokeReq.attachments.length === 0);

  // ── composer: toolbar, preview, mentions, slash/skills/PR, pickers, attachments, keyboard ──
  const composer = page.locator(".composer");
  const ta = page.locator('textarea[name="message"]');
  ok(
    "composer renders toolbar and pickers",
    (await composer.locator(".composer-tools .ui-btn").count()) >= 12 &&
      (await composer.locator('button[aria-label="Bold"]').count()) === 1 &&
      (await composer.locator('button[aria-label="Attach files"]').count()) === 1 &&
      (await composer.locator('button[aria-label="Show rendered markdown"]').count()) === 1 &&
      (await ta.getAttribute("placeholder")) === "Ask anything. @ files, $ skills, / commands",
  );
  const modelPicker = composer.locator('button[aria-label^="Model:"]');
  ok("composer model picker shows thread provider and model", (await modelPicker.textContent()).includes("Codex · GPT-5 Codex"), await modelPicker.textContent());
  const modePicker = composer.locator('button[aria-label^="Permissions:"]');
  ok("composer permission picker shows thread runtime mode", (await modePicker.textContent()).includes("Full access"), await modePicker.textContent());
  ok("composer interaction toggle shows default mode", (await composer.locator("button.composer-picker[aria-pressed]").textContent()).includes("Default"));
  const followupBtn = composer.locator(".composer-followup");
  ok(
    "composer follow-up toggle defaults to steer with click hint",
    (await followupBtn.getAttribute("data-followup")) === "steer" &&
      (await followupBtn.textContent()).includes("Steer") &&
      (await followupBtn.getAttribute("title")).includes("Click to steer"),
    await followupBtn.getAttribute("title"),
  );
  ok(
    "running thread shows Stop and disables empty Send",
    (await composer.locator('button[aria-label="Stop"]').count()) === 1 &&
      (await composer.locator('button[aria-label="Send message"]').isDisabled()),
  );
  ok("composer bridge script is active", await page.evaluate(() => document.documentElement.getAttribute("data-composer-bridge") === "1"));

  await ta.fill("**bold** and `code`\n\n## Heading");
  await composer.locator('button[aria-label="Show rendered markdown"]').click();
  await page.waitForSelector("[data-composer-preview]", { timeout: 5000 });
  ok(
    "composer preview renders markdown live",
    (await composer.locator("[data-composer-preview] strong").first().textContent()) === "bold" &&
      (await composer.locator("[data-composer-preview] h2").textContent()) === "Heading" &&
      (await composer.locator("[data-composer-preview] code").count()) === 1,
  );
  await composer.locator('button[aria-label="Show markdown source"]').click();
  await page.waitForFunction(() => !document.querySelector("[data-composer-preview]"), null, { timeout: 5000 });
  ok("composer preview toggles back to source", (await composer.locator("[data-composer-preview]").count()) === 0);

  await ta.fill("hello world");
  await composer.locator('button[aria-label="Bold"]').click();
  await page.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "**hello world**", null, { timeout: 5000 });
  ok("composer format toolbar wraps the draft as markdown", (await ta.inputValue()) === "**hello world**");

  await ta.fill("");
  await ta.pressSequentially("@comp");
  await page.waitForSelector(".composer-menu", { timeout: 5000 });
  const mentionLabels = await page.locator(".composer-menu-label").allTextContents();
  ok(
    "mention trigger opens context menu with matching files",
    (await page.locator(".composer-menu-head").textContent()) === "Context" &&
      mentionLabels.includes("composer.blood") &&
      mentionLabels.includes("composer.js") &&
      mentionLabels.length === 5,
    JSON.stringify(mentionLabels),
  );
  ok(
    "textarea exposes combobox aria state",
    (await ta.getAttribute("aria-expanded")) === "true" &&
      (await ta.getAttribute("aria-controls")) === "composer-menu" &&
      (await ta.getAttribute("aria-activedescendant")) === "composer-menu-item-0",
  );
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(() => document.querySelector('textarea[name="message"]')?.getAttribute("aria-activedescendant") === "composer-menu-item-1", null, { timeout: 5000 });
  const secondMention = mentionLabels[1];
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector(".composer-menu"), null, { timeout: 5000 });
  ok(
    "accepting a file mention inserts a markdown context link",
    (await ta.inputValue()).startsWith(`[${secondMention}](./`) && (await ta.inputValue()).endsWith(") "),
    await ta.inputValue(),
  );

  await ta.fill("");
  await ta.pressSequentially("/pl");
  await page.waitForSelector(".composer-menu", { timeout: 5000 });
  ok(
    "slash trigger opens command menu",
    (await page.locator(".composer-menu-head").textContent()) === "Commands" &&
      (await page.locator(".composer-menu-label").allTextContents()).includes("/plan"),
  );
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector(".composer-menu") && document.querySelector('textarea[name="message"]')?.value === "", null, { timeout: 5000 });
  await page.waitForFunction(() => document.querySelector("button.composer-picker[aria-pressed]")?.textContent?.includes("Plan"), null, { timeout: 8000 });
  const modeReq = await waitRpc((r) => r.type === "thread.interaction-mode.set" && r.interactionMode === "plan");
  ok(
    "/plan command dispatches interaction mode change and updates the toggle",
    !!modeReq && modeReq.threadId === "thread-welcome" &&
      (await composer.locator("button.composer-picker[aria-pressed]").getAttribute("aria-pressed")) === "true",
    JSON.stringify(modeReq),
  );
  await ta.fill("");
  await ta.pressSequentially("/def");
  await page.waitForSelector(".composer-menu", { timeout: 5000 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("button.composer-picker[aria-pressed]")?.textContent?.includes("Default"), null, { timeout: 8000 });
  const defaultReq = await waitRpc((r) => r.type === "thread.interaction-mode.set" && r.interactionMode === "default");
  ok("/default command restores default interaction mode", !!defaultReq && defaultReq.threadId === "thread-welcome", JSON.stringify(defaultReq));

  await ta.fill("");
  await ta.pressSequentially("$rel");
  await page.waitForSelector(".composer-menu", { timeout: 5000 });
  ok(
    "skill trigger opens skills menu",
    (await page.locator(".composer-menu-head").textContent()) === "Skills" &&
      (await page.locator(".composer-menu-label").allTextContents()).includes("$release-notes"),
    JSON.stringify(await page.locator(".composer-menu-label").allTextContents()),
  );
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "$release-notes ", null, { timeout: 5000 });
  ok("accepting a skill inserts the $skill token", (await ta.inputValue()) === "$release-notes ");
  await ta.fill("");
  await ta.pressSequentially("/ski");
  await page.waitForSelector(".composer-menu", { timeout: 5000 });
  const skillLabels = await page.locator(".composer-menu-label").allTextContents();
  ok(
    "slash menu lists enabled /skill: entries and filters disabled skills",
    skillLabels.includes("/skill:release-notes") && skillLabels.includes("/skill:code-review") && !skillLabels.some((l) => l.includes("retired-skill")),
    JSON.stringify(skillLabels),
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".composer-menu"), null, { timeout: 5000 });
  ok("Escape dismisses the trigger menu", (await ta.getAttribute("aria-expanded")) === "false");

  await ta.fill("");
  await ta.pressSequentially("#26");
  await page.waitForSelector(".composer-menu", { timeout: 5000 });
  ok(
    "PR trigger opens pull request menu",
    (await page.locator(".composer-menu-head").textContent()) === "Pull requests" &&
      (await page.locator(".composer-menu-label").allTextContents()).includes("#26"),
  );
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "#26 ", null, { timeout: 5000 });
  ok("accepting a PR mention inserts #number", (await ta.inputValue()) === "#26 ");
  await ta.fill("");

  await modelPicker.click();
  await page.waitForSelector('[data-composer-popover="model"]', { timeout: 5000 });
  const modelOptions = page.locator('[data-composer-popover="model"] .composer-option');
  ok(
    "model picker lists non-legacy models across providers",
    (await modelOptions.count()) === 8 && !(await page.locator('[data-composer-popover="model"]').textContent()).includes("legacy"),
    `${await modelOptions.count()}`,
  );
  await page.locator("#composer-model-query").fill("claude");
  await page.waitForFunction(() => document.querySelectorAll('[data-composer-popover="model"] .composer-option').length === 3, null, { timeout: 5000 });
  ok("model search filters provider models", (await modelOptions.count()) === 3);
  await page.locator('[data-composer-popover="model"] .composer-option[data-model="claude-sonnet-4-5"]').click();
  await page.waitForFunction(() => !document.querySelector('[data-composer-popover="model"]'), null, { timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('button[aria-label^="Model:"]')?.textContent?.includes("Claude Code · Claude Sonnet 4.5"), null, { timeout: 8000 });
  const modelReq = await waitRpc((r) => r.type === "thread.model-selection.set");
  ok(
    "selecting a model dispatches thread.model-selection.set and updates the picker",
    !!modelReq && modelReq.threadId === "thread-welcome" &&
      modelReq.modelSelection?.instanceId === "claude" && modelReq.modelSelection?.model === "claude-sonnet-4-5",
    JSON.stringify(modelReq),
  );

  await modePicker.click();
  await page.waitForSelector('[data-composer-popover="mode"]', { timeout: 5000 });
  ok(
    "mode picker lists runtime modes and interaction modes",
    (await page.locator('[data-composer-popover="mode"] [data-runtime-mode]').count()) === 4 &&
      (await page.locator('[data-composer-popover="mode"] [data-interaction-mode]').count()) === 2,
  );
  await page.locator('[data-runtime-mode="approval-required"]').click();
  await page.waitForFunction(() => !document.querySelector('[data-composer-popover="mode"]'), null, { timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('button[aria-label^="Permissions:"]')?.textContent?.includes("Supervised"), null, { timeout: 8000 });
  const runtimeReq = await waitRpc((r) => r.type === "thread.runtime-mode.set");
  ok(
    "selecting a permission mode dispatches thread.runtime-mode.set",
    !!runtimeReq && runtimeReq.threadId === "thread-welcome" && runtimeReq.runtimeMode === "approval-required" &&
      (await modePicker.textContent()).includes("Supervised"),
    JSON.stringify(runtimeReq),
  );

  await followupBtn.click();
  await page.waitForFunction(() => document.querySelector(".composer-followup")?.getAttribute("data-followup") === "queue", null, { timeout: 5000 });
  ok(
    "follow-up toggle switches to queue and persists prefs",
    (await followupBtn.textContent()).includes("Queue") &&
      (await page.evaluate(() => localStorage.getItem("t3code:composer-prefs") || "")).includes('"followup":"queue"'),
    await page.evaluate(() => localStorage.getItem("t3code:composer-prefs")),
  );
  await followupBtn.click();
  await page.waitForFunction(() => document.querySelector(".composer-followup")?.getAttribute("data-followup") === "steer", null, { timeout: 5000 });
  ok("follow-up toggle switches back to steer", (await followupBtn.textContent()).includes("Steer"));

  const pngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  await page.locator("#composer-file-input").setInputFiles([
    { name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("# notes\n") },
    { name: "shot.png", mimeType: "image/png", buffer: pngBytes },
  ]);
  await page.waitForFunction(() => document.querySelectorAll(".composer-attachment").length === 2, null, { timeout: 8000 });
  ok(
    "file input adds attachment chips with names and sizes",
    (await page.locator(".composer-attachment-name").allTextContents()).join(",") === "notes.md,shot.png" &&
      (await page.locator(".composer-attachment-meta").allTextContents()).every((t) => /B$/.test(t)) &&
      (await page.locator(".composer-file-badge").textContent()) === "md" &&
      (await page.locator('.composer-attachment button[aria-label="Discard a pending attachment"]').count()) === 2,
    JSON.stringify(await page.locator(".composer-attachment-meta").allTextContents()),
  );
  await page.waitForFunction(() => {
    const img = document.querySelector(".composer-attachment-thumb");
    return !!img && (img.getAttribute("src") || "").startsWith("data:image/png;base64,") && img.complete && img.naturalWidth > 0;
  }, null, { timeout: 5000 });
  const thumbPreview = await page.locator(".composer-attachment img.composer-attachment-thumb").getAttribute("data-preview");
  ok("image attachment renders a loaded data-url thumbnail", thumbPreview.startsWith("data:image/png;base64,"), thumbPreview.slice(0, 32));
  await page.locator('.composer-attachment[data-attachment-id="att-upload-0"] button[aria-label="Discard a pending attachment"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".composer-attachment").length === 1, null, { timeout: 5000 });
  ok("discarding an attachment removes its chip", (await page.locator(".composer-attachment-name").textContent()) === "shot.png");

  // Drag-and-drop text + dragover state through the composer bridge.
  await ta.fill("");
  const dragoverClass = await page.evaluate(() => {
    const box = document.querySelector("[data-composer]");
    box.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
    const has = box.classList.contains("composer--dragover");
    box.dispatchEvent(new DragEvent("dragleave", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
    return has && !box.classList.contains("composer--dragover");
  });
  ok("dragover highlights and clears the composer drop target", dragoverClass);
  await page.evaluate(() => {
    const box = document.querySelector("[data-composer]");
    const ta = document.querySelector('textarea[name="message"]');
    ta.focus();
    const dt = new DataTransfer();
    dt.setData("text/plain", "dropped text");
    box.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await page.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "dropped text", null, { timeout: 5000 });
  ok("dropping text inserts it into the draft", (await ta.inputValue()) === "dropped text");
  await ta.fill("");

  // Large paste becomes a pasted-text attachment through the bridge.
  const largePaste = await page.evaluate(() => {
    const ta = document.querySelector('textarea[name="message"]');
    ta.focus();
    const dt = new DataTransfer();
    dt.setData("text/plain", "p".repeat(40000));
    const ev = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
    ta.dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  await page.waitForFunction(() => document.querySelectorAll(".composer-attachment").length === 2, null, { timeout: 8000 });
  ok(
    "large paste attaches pasted-text.txt instead of inline text",
    largePaste && (await ta.inputValue()) === "" && (await page.locator(".composer-attachment-name").allTextContents()).includes("pasted-text.txt"),
    JSON.stringify(await page.locator(".composer-attachment-name").allTextContents()),
  );
  await page.locator('.composer-attachment button[aria-label="Discard a pending attachment"]').last().click();
  await page.waitForFunction(() => document.querySelectorAll(".composer-attachment").length === 1, null, { timeout: 5000 });

  // Enter sends with attachments while running -> steer_active against the active run.
  await ta.fill("Check this");
  await ta.press("Enter");
  await page.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "", null, { timeout: 5000 });
  await page.waitForFunction(() => document.querySelectorAll(".composer-attachment").length === 0, null, { timeout: 5000 });
  const steerReq = await waitRpc((r) => r.type === "message.dispatch" && r.text === "Check this");
  ok(
    "Enter sends with attachments and steers the active run",
    !!steerReq && steerReq.dispatchMode?.type === "steer_active" && steerReq.dispatchMode?.targetRunId === "run-thread-welcome-11" &&
      Array.isArray(steerReq.attachments) && steerReq.attachments.length === 1 && steerReq.attachments[0].type === "image" &&
      steerReq.attachments[0].name === "shot.png" && steerReq.attachments[0].mimeType === "image/png",
    JSON.stringify(steerReq && { mode: steerReq.dispatchMode, attachments: steerReq.attachments }),
  );
  await page.waitForFunction(() => document.querySelectorAll(".msg").length === 5, null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll(".msg--pending").length === 0, null, { timeout: 10000 });
  ok("steered message appears in the timeline", (await page.locator(".msg-text").allTextContents()).includes("Check this"));

  // Shift+Enter inserts a newline; Cmd/Ctrl+Enter sends with the alternate dispatch mode (queue).
  await ta.fill("");
  await ta.pressSequentially("line1");
  await ta.press("Shift+Enter");
  await ta.pressSequentially("line2");
  ok("Shift+Enter inserts a newline without sending", (await ta.inputValue()) === "line1\nline2" && rpcLog.filter((r) => r.type === "message.dispatch" && (r.text || "").includes("line")).length === 0);
  await ta.press("Control+Enter");
  await page.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "", null, { timeout: 5000 });
  const queueReq = await waitRpc((r) => r.type === "message.dispatch" && r.text === "line1\nline2");
  ok("Cmd/Ctrl+Enter sends with the alternate queue dispatch mode", !!queueReq && queueReq.dispatchMode?.type === "queue_after_active", JSON.stringify(queueReq && queueReq.dispatchMode));
  await page.waitForFunction(() => document.querySelectorAll(".msg").length === 6, null, { timeout: 10000 });

  // Stop clears streaming and returns the thread to idle; sending again starts a fresh run.
  await composer.locator('button[aria-label="Stop"]').click();
  await page.waitForFunction(() => !document.querySelector('button[aria-label="Stop"]'), null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll(".msg--streaming").length === 0, null, { timeout: 10000 });
  const stopReq = await waitRpc((r) => r.type === "thread.stop");
  ok("Stop dispatches thread.stop and clears streaming state", !!stopReq && stopReq.threadId === "thread-welcome" && (await page.locator(".thread-status").textContent()) === "Idle", JSON.stringify(stopReq));
  await ta.fill("after stop");
  await ta.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll(".msg--streaming").length === 1, null, { timeout: 10000 });
  const idleReq = await waitRpc((r) => r.type === "message.dispatch" && r.text === "after stop");
  ok("sending after stop starts immediately and streams a reply", !!idleReq && idleReq.dispatchMode?.type === "start_immediately" && (await composer.locator('button[aria-label="Stop"]').count()) === 1);

  // ── C1 slice 4: live turn-item deltas stream into the active timeline ──
  await page.locator('.thread-row[data-thread-id="thread-appearance"]').click();
  await page.waitForFunction(() => document.querySelector(".thread-title")?.textContent === "Theme and locale settings" && document.querySelectorAll(".msg").length === 2, null, { timeout: 10000 });
  const appearanceTa = page.locator('textarea[name="message"]');
  await appearanceTa.fill("stream the live deltas");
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
  ok(
    "live turn-item text deltas and command updates patch the timeline over SSE",
    (await page.locator(".msg--streaming").count()) === 1 &&
      (await page.locator(".activity--reasoning").count()) === 1 &&
      (await page.locator(".activity--command").count()) === 1,
  );

  // ── C1 slice 4: interactive approval, plan actions, todo progress, subagent child thread ──
  await page.locator('.thread-row[data-thread-id="thread-showcase"]').click();
  await page.waitForFunction(() => document.querySelector(".thread-title")?.textContent === "Timeline rendering showcase" && document.querySelectorAll("details.activity").length === 15, null, { timeout: 10000 });
  const approvalRow = page.locator(".activity--approval");
  ok(
    "showcase approval row offers approve, session allow, and decline actions",
    (await approvalRow.locator(".approval-actions").count()) === 1 &&
      (await approvalRow.locator('.approval-actions button[data-decision="accept"]').textContent()) === "Run tests" &&
      (await approvalRow.locator('.approval-actions button[data-decision="acceptForSession"]').textContent()) === "Always run in this session" &&
      (await approvalRow.locator('.approval-actions button[data-decision="decline"]').textContent()) === "Skip",
  );
  const planRow = page.locator(".activity--plan");
  ok(
    "plan row exposes copy, download, and disabled save actions",
    (await planRow.locator(".plan-actions").count()) === 1 &&
      (await planRow.locator('button[aria-label="Copy to clipboard"]').count()) === 1 &&
      (await planRow.locator('button[aria-label="Download as markdown"]').count()) === 1 &&
      (await planRow.locator('button[aria-label="Save to workspace"]').isDisabled()) &&
      (await planRow.locator('button[aria-label="Save to workspace"]').getAttribute("title")).includes("not available"),
  );
  ok(
    "todo row shows completed progress and marks the running step",
    (await page.locator(".activity--todo_list .todo-progress").textContent()) === "2/3 completed" &&
      (await page.locator(".activity--todo_list .activity-todo--running").getAttribute("aria-current")) === "step" &&
      (await page.locator(".activity--todo_list .activity-todo").count()) === 3,
  );
  ok(
    "subagent row links to the child thread",
    (await page.locator(".activity--subagent .activity-sub-link").textContent()) === "Open subagent thread" &&
      (await page.locator(".activity--subagent .activity-sub-link").getAttribute("href")) === "/threads/local/thread-showcase-child",
  );
  await page.locator(".activity--subagent summary").click();
  await page.waitForFunction(() => document.querySelector(".activity--subagent")?.hasAttribute("open"), null, { timeout: 5000 });
  await page.locator(".activity--subagent .activity-sub-link").click();
  await page.waitForFunction(() => document.querySelector(".thread-title")?.textContent === "Subagent: Audit the timeline renderer", null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll(".msg").length === 2, null, { timeout: 10000 });
  ok(
    "child thread renders with a parent thread link",
    page.url().endsWith("/threads/local/thread-showcase-child") &&
      (await page.locator(".thread-parent-link").textContent()) === "Parent thread" &&
      (await page.locator(".thread-parent-link").getAttribute("href")) === "/threads/local/thread-showcase",
  );
  await page.locator(".thread-parent-link").click();
  await page.waitForFunction(() => document.querySelector(".thread-title")?.textContent === "Timeline rendering showcase", null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll("details.activity").length === 15, null, { timeout: 10000 });
  ok("parent thread link navigates back to the parent thread", page.url().endsWith("/threads/local/thread-showcase"));

  await page.locator('.activity--plan button[aria-label="Copy to clipboard"]').click();
  await page.waitForFunction(() => !!document.querySelector('.activity--plan button[aria-label="Copied!"]'), null, { timeout: 5000 });
  ok("copying the plan flips the toolbar label to Copied!", true);
  let planDownload = null;
  try {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 5000 }),
      page.locator('.activity--plan button[aria-label="Download as markdown"]').click(),
    ]);
    planDownload = download.suggestedFilename();
  } catch {
    planDownload = null;
  }
  ok("downloading the plan saves it as markdown", planDownload === "plan-showcase.md", String(planDownload));

  await page.locator('.activity--approval .approval-actions button[data-decision="accept"]').click();
  const approveReq = await waitRpc((r) => r.type === "runtime-request.respond" && r.requestId === "req-item-showcase-10", 5000);
  ok(
    "approve dispatches runtime-request.respond for the pending request",
    !!approveReq && approveReq.threadId === "thread-showcase" && approveReq.decision === "accept",
    JSON.stringify(approveReq),
  );
  await page.waitForFunction(() => document.querySelector('.activity--approval .approval-decision')?.getAttribute("data-approval-decision") === "accept", null, { timeout: 10000 });
  ok(
    "approval row switches to the decided state and hides the action buttons",
    (await page.locator(".activity--approval .approval-actions").count()) === 0 &&
      (await page.locator(".activity--approval .approval-decision-label").last().textContent()) === "Approved",
  );

  // ── C1 slice 4: approval accept stream, stop → unresponsive → force stop, and decline on thread-routes ──
  await page.locator('.thread-row[data-thread-id="thread-routes"]').click();
  await page.waitForFunction(() => document.querySelector(".thread-title")?.textContent === "Porting the 49-route table" && document.querySelectorAll(".msg").length === 2, null, { timeout: 10000 });
  const routesTa = page.locator('textarea[name="message"]');
  await routesTa.fill("run the checks");
  await page.locator('button[aria-label="Send message"]').click();
  await page.waitForFunction(() => !!document.querySelector('.activity--approval .approval-actions button[data-decision="accept"]'), null, { timeout: 10000 });
  ok(
    "approval-mode run streams reasoning and opens an interactive approval request",
    (await page.locator(".activity--reasoning .activity-text").textContent()).includes("Inspecting the request") &&
      (await page.locator(".activity--approval .approval-actions button").count()) === 3,
  );
  await page.locator('.activity--approval .approval-actions button[data-decision="accept"]').click();
  await page.waitForFunction(() => {
    const msgs = [...document.querySelectorAll(".msg--assistant .msg-text")];
    return msgs.some((m) => (m.textContent || "").includes("All checks passed."));
  }, null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll(".msg--streaming").length === 0 && document.querySelector(".thread-status")?.textContent === "Idle", null, { timeout: 10000 });
  ok(
    "accepting streams message deltas, completes the command, and returns the thread to idle",
    (await page.locator(".activity--approval .approval-decision-label").last().textContent()) === "Approved" &&
      (await page.locator(".activity--command .activity-exit").last().textContent()) === "exit 0" &&
      (await page.locator(".activity--command .activity-code").last().textContent()).includes("ok 4 passed"),
  );

  await routesTa.fill("please get stuck");
  await page.locator('button[aria-label="Send message"]').click();
  await page.waitForFunction(() => !!document.querySelector('.activity--approval .approval-actions button[data-decision="accept"]'), null, { timeout: 10000 });
  await page.locator('button[aria-label="Stop"]').click();
  await page.waitForFunction(() => document.querySelector('.run-stop[data-run-stop="unresponsive"]') !== null, null, { timeout: 10000 });
  ok(
    "Stop on an unresponsive run shows the Force stop banner instead of the Stop button",
    (await page.locator('button[aria-label="Stop"]').count()) === 0 &&
      (await page.locator(".run-stop-title").textContent()) === "Agent not responding to Stop" &&
      (await page.locator(".run-stop-hint").textContent()) === "It may be short on memory. Force stop kills its processes." &&
      (await page.locator('.run-stop button[aria-label="Force stop"]').count()) === 1,
  );
  const [forceResp] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/rpc/orchestration.forceStopThread") && r.request().method() === "POST", { timeout: 10000 }),
    page.locator('.run-stop button[aria-label="Force stop"]').click(),
  ]);
  const forceReqBody = JSON.parse(forceResp.request().postData() || "{}");
  const forceResBody = await forceResp.json();
  ok(
    "Force stop posts orchestration.forceStopThread and reports the killed outcome",
    forceResp.status() === 200 && forceReqBody.threadId === "thread-routes" && typeof forceReqBody.runId === "string" && forceReqBody.runId.startsWith("run-thread-routes-") &&
      forceResBody.outcome === "killed" && Array.isArray(forceResBody.sharedWithThreadIds) && forceResBody.sharedWithThreadIds.length === 0,
    JSON.stringify({ forceReqBody, forceResBody }),
  );
  await page.waitForFunction(() => document.querySelectorAll(".msg--streaming").length === 0 && document.querySelector(".thread-status")?.textContent === "Idle" && !document.querySelector(".run-stop"), null, { timeout: 10000 });
  ok(
    "force stop finalizes the run with a Force stopped result row",
    (await page.locator(".activity--other").allTextContents()).some((t) => t.includes("Force stopped the run.")),
  );

  await routesTa.fill("another approval please");
  await page.locator('button[aria-label="Send message"]').click();
  await page.waitForFunction(() => !!document.querySelector('.activity--approval .approval-actions button[data-decision="decline"]'), null, { timeout: 10000 });
  await page.locator('.activity--approval .approval-actions button[data-decision="decline"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".msg--streaming").length === 0 && document.querySelector(".thread-status")?.textContent === "Idle", null, { timeout: 10000 });
  ok(
    "declining an approval cancels the row and settles the thread",
    (await page.locator(".activity--approval .approval-decision-label").last().textContent()) === "Declined" &&
      (await page.locator(".activity--approval .approval-actions").count()) === 0,
  );

  await page.locator('.thread-row[data-thread-id="thread-welcome"]').click();
  await page.waitForFunction(() => document.querySelector(".thread-title")?.textContent === "Welcome to t3code", null, { timeout: 10000 });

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

  // ── composer: drafts + prefs persistence, stash, history recall, char limit, /clear ──
  const composerPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const composerErrors = [];
  composerPage.on("pageerror", (e) => composerErrors.push(String(e)));
  const composerRpc = [];
  composerPage.on("request", (r) => {
    if (r.method() !== "POST" || !r.url().includes("/rpc/orchestration.dispatchCommand")) return;
    try { composerRpc.push(JSON.parse(r.postData() || "{}")); } catch { /* ignore */ }
  });
  await composerPage.goto(`${base}/threads/local/thread-welcome`, { waitUntil: "domcontentloaded" });
  await composerPage.waitForSelector('[data-bw-hydrated="1"]', { timeout: 15000 });
  await composerPage.waitForFunction(() => document.querySelectorAll(".msg").length >= 6, null, { timeout: 10000 });
  const cta = composerPage.locator('textarea[name="message"]');
  await cta.fill("draft across reload");
  await composerPage.waitForFunction(() => (localStorage.getItem("t3code:drafts") || "").includes("draft across reload"), null, { timeout: 5000 });
  ok("draft persists to localStorage", true);
  await composerPage.locator(".composer-followup").click();
  await composerPage.waitForFunction(() => document.querySelector(".composer-followup")?.getAttribute("data-followup") === "queue", null, { timeout: 5000 });
  await composerPage.reload({ waitUntil: "domcontentloaded" });
  await composerPage.waitForSelector('[data-bw-hydrated="1"]', { timeout: 15000 });
  await composerPage.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "draft across reload", null, { timeout: 10000 });
  ok("draft rehydrates after reload", (await cta.inputValue()) === "draft across reload");
  ok(
    "composer prefs rehydrate after reload",
    (await composerPage.locator(".composer-followup").getAttribute("data-followup")) === "queue" &&
      (await composerPage.locator(".composer-followup").textContent()).includes("Queue"),
  );

  await composerPage.locator('button[aria-label="Stash"]').click();
  await composerPage.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "", null, { timeout: 5000 });
  await composerPage.waitForSelector('button[aria-label="Stashed prompts"]', { timeout: 5000 });
  ok("stash moves the draft out of the composer", (await cta.inputValue()) === "");
  await composerPage.locator('button[aria-label="Stashed prompts"]').click();
  await composerPage.waitForSelector('[data-composer-popover="stash"]', { timeout: 5000 });
  ok(
    "stash popover previews the stashed prompt with a localized restore label",
    (await composerPage.locator(".composer-stash-body").textContent()) === "draft across reload" &&
      (await composerPage.locator(".composer-stash-restore").getAttribute("aria-label")).includes("Restore stashed prompt: draft across reload"),
  );
  await composerPage.locator(".composer-stash-restore").click();
  await composerPage.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "draft across reload", null, { timeout: 5000 });
  ok("restoring the stash refills the draft and clears the stash badge", (await composerPage.locator('button[aria-label="Stashed prompts"]').count()) === 0);

  await cta.fill("hist one");
  await cta.press("Enter");
  await composerPage.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "", null, { timeout: 5000 });
  await waitRpcIn(composerRpc, (r) => r.type === "message.dispatch" && r.text === "hist one");
  await cta.fill("hist two");
  await cta.press("Enter");
  await composerPage.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "", null, { timeout: 5000 });
  await waitRpcIn(composerRpc, (r) => r.type === "message.dispatch" && r.text === "hist two");
  await cta.press("ArrowUp");
  await composerPage.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "hist two", null, { timeout: 5000 });
  ok("ArrowUp recalls the most recent sent prompt", (await cta.inputValue()) === "hist two");
  await cta.press("ArrowUp");
  await composerPage.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "hist one", null, { timeout: 5000 });
  ok("ArrowUp walks back through prompt history", (await cta.inputValue()) === "hist one");
  await cta.press("ArrowDown");
  await composerPage.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "hist two", null, { timeout: 5000 });
  await cta.press("ArrowDown");
  await composerPage.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "", null, { timeout: 5000 });
  ok("ArrowDown returns to the empty draft", true);

  await cta.fill("a".repeat(120001));
  await composerPage.waitForSelector(".composer-limit", { timeout: 5000 });
  ok(
    "over-limit draft shows the localized character warning and disables Send",
    (await composerPage.locator(".composer-limit").textContent()) === "Use 120000 characters or fewer." &&
      (await composerPage.locator('button[aria-label="Send message"]').isDisabled()),
  );
  await cta.fill("short");
  await composerPage.waitForFunction(() => !document.querySelector(".composer-limit") && !!document.querySelector(".composer-count"), null, { timeout: 5000 });
  ok("character counter tracks the draft length", (await composerPage.locator(".composer-count").textContent()) === "5 / 120000");

  await composerPage.locator('button[aria-label^="Model:"]').click();
  await composerPage.waitForSelector('[data-composer-popover="model"]', { timeout: 5000 });
  await composerPage.mouse.click(900, 200);
  await composerPage.waitForFunction(() => !document.querySelector('[data-composer-popover="model"]'), null, { timeout: 5000 });
  ok("clicking outside closes pickers", true);

  await cta.fill("/clear");
  await cta.press("Enter");
  await composerPage.waitForFunction(() => document.querySelector('textarea[name="message"]')?.value === "", null, { timeout: 5000 });
  const clearReq = await waitRpcIn(composerRpc, (r) => r.type === "message.dispatch" && r.text === "/clear");
  ok(
    "/clear command sends freshContext and clears the session",
    !!clearReq && clearReq.freshContext === true && clearReq.dispatchMode?.type === "start_immediately",
    JSON.stringify(clearReq && { fresh: clearReq.freshContext, mode: clearReq.dispatchMode }),
  );
  await composerPage.waitForFunction(() => !document.querySelector('button[aria-label="Stop"]'), null, { timeout: 10000 });
  ok("/clear returns the thread to idle without a streaming reply", (await composerPage.locator(".msg--streaming").count()) === 0);
  ok("composer page has no errors", composerErrors.length === 0, JSON.stringify(composerErrors));
  await composerPage.close();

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
