// Shared helpers for the L6.3 web golden harness: start the local Blood web host,
// load playwright-core, capture deterministic screenshots and a11y-tree snapshots.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const libDir = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(libDir, "../../../..");
export const bloodDir = join(repoRoot, "blood");
export const uiDir = join(repoRoot, "parity/ui");
export const goldenDir = join(uiDir, "goldens/web");
export const BLOOD_WEB_PIN = "9c1cdb0d2d75698029ccb1a8493283bfba56f726";
export const BLOOD_TOOLCHAIN = "0.0.28";

export function sha256(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

export function writeJson(path, value) {
  ensureDir(dirname(path));
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

export async function loadPlaywright() {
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
        const chromium = mod.chromium ?? mod.default?.chromium;
        if (chromium) return chromium;
      } else {
        const mod = await import(candidate);
        const chromium = mod.chromium ?? mod.default?.chromium;
        if (chromium) return chromium;
      }
    } catch {
      // try next candidate
    }
  }
  throw new Error("playwright-core not found; set PLAYWRIGHT_CORE to its package directory");
}

export function requireWebHostBuild() {
  const server = join(bloodDir, "target/webhost-server");
  const wasm = join(bloodDir, "target/app.wasm");
  if (!existsSync(server) || !existsSync(wasm)) {
    throw new Error("Missing blood/target/webhost-server or blood/target/app.wasm; run blood/apps/web/scripts/build.sh first.");
  }
  return { server, wasm };
}

export async function startWebHost() {
  const { server, wasm } = requireWebHostBuild();
  const portFile = join(bloodDir, "target/golden.port");
  rmSync(portFile, { force: true });
  const child = spawn(server, ["--port", "0", "--port-file", portFile, "--root", ".", "--wasm", "target/app.wasm"], {
    cwd: bloodDir,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => { log += d; });
  child.stderr.on("data", (d) => { log += d; });

  let port = 0;
  for (let i = 0; i < 600 && port === 0; i += 1) {
    try {
      const text = readFileSync(portFile, "utf8").trim();
      const p = Number(text);
      if (p > 0) {
        const res = await fetch(`http://127.0.0.1:${p}/__health`);
        if (res.ok) port = p;
      }
    } catch {
      // wait
    }
    if (port === 0) await new Promise((r) => setTimeout(r, 25));
  }
  if (port === 0) {
    child.kill("SIGTERM");
    throw new Error(`web host did not become healthy; log:\n${log.slice(-1500)}`);
  }
  return {
    base: `http://127.0.0.1:${port}`,
    log: () => log,
    stop: () => child.kill("SIGTERM"),
    wasm,
  };
}

const SETTLE_CSS = `
  *, *::before, *::after {
    animation-duration: 0s !important;
    animation-delay: 0s !important;
    transition-duration: 0s !important;
    transition-delay: 0s !important;
    caret-color: transparent !important;
  }
`;

/** Opens a hydrated, settled page for golden capture. */
export async function openSettledPage(browser, base, route, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    colorScheme: "dark",
    locale: "en-US",
    timezoneId: "UTC",
  });
  const page = await context.newPage();
  await page.goto(`${base}${route}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-bw-hydrated="1"]', { timeout: 20000 });
  // The demo shell's live SSE subscription pushes a hello frame right after connect.
  if ((await page.locator(".live-message").count()) > 0) {
    await page.waitForFunction(() => document.querySelector(".live-message")?.textContent === "connected", null, { timeout: 10000 });
  }
  await page.addStyleTag({ content: SETTLE_CSS });
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  return { context, page };
}

/**
 * Extracts a deterministic accessibility tree from the live DOM:
 * explicit/implicit roles, accessible names, heading levels, link hrefs, live regions,
 * and leaf text nodes under generic containers. Skips hidden/aria-hidden/inert subtrees.
 */
export async function captureA11yTree(page) {
  const tree = await page.evaluate(() => {
    const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "TITLE", "BASE", "SVG", "PATH"]);
    const INPUT_ROLES = {
      checkbox: "checkbox", radio: "radio", button: "button", submit: "button", reset: "button",
      range: "slider", number: "spinbutton", search: "searchbox", email: "textbox", password: "textbox",
      tel: "textbox", url: "textbox", text: "textbox", date: "textbox",
    };
    const TAG_ROLES = {
      A: "link", BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox", NAV: "navigation",
      MAIN: "main", HEADER: "banner", FOOTER: "contentinfo", ASIDE: "complementary",
      H1: "heading", H2: "heading", H3: "heading", H4: "heading", H5: "heading", H6: "heading",
      UL: "list", OL: "list", LI: "listitem", P: "paragraph", IMG: "img", DIALOG: "dialog",
      TABLE: "table", TR: "row", TD: "cell", TH: "columnheader", FIELDSET: "group",
      DETAILS: "group", SUMMARY: "button", HR: "separator", PROGRESS: "progressbar", OUTPUT: "status",
    };
    const norm = (s) => (s || "").replace(/\s+/g, " ").trim();

    function isHidden(el) {
      if (el.hidden || el.inert) return true;
      if (el.getAttribute("aria-hidden") === "true") return true;
      const cs = getComputedStyle(el);
      return cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse";
    }

    function roleOf(el) {
      const explicit = el.getAttribute("role");
      if (explicit && explicit.trim()) return explicit.trim();
      if (el.tagName === "INPUT") {
        const type = (el.getAttribute("type") || "text").toLowerCase();
        return INPUT_ROLES[type] ?? "textbox";
      }
      if (el.tagName === "A" && !el.hasAttribute("href")) return null;
      if (el.tagName === "SECTION") {
        return el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") ? "region" : null;
      }
      if (el.tagName === "FORM") {
        return el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") ? "form" : null;
      }
      return TAG_ROLES[el.tagName] ?? null;
    }

    function labelledByText(el) {
      const ids = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
      if (ids.length === 0) return "";
      return norm(ids.map((id) => document.getElementById(id)?.textContent || "").join(" "));
    }

    const CONTENT_NAME_ROLES = new Set([
      "button", "link", "heading", "paragraph", "listitem", "cell", "columnheader",
      "option", "tab", "menuitem", "checkbox", "radio", "switch", "status", "text", "tooltip",
    ]);

    function nameOf(el, role) {
      const labelled = labelledByText(el);
      if (labelled) return labelled;
      const aria = el.getAttribute("aria-label");
      if (aria && aria.trim()) return norm(aria);
      if (el.labels && el.labels.length > 0) {
        const text = norm(Array.from(el.labels).map((l) => l.textContent || "").join(" "));
        if (text) return text;
      }
      if (el.tagName === "IMG") return norm(el.getAttribute("alt") || el.getAttribute("title") || "");
      if (el.tagName === "INPUT") {
        const type = (el.getAttribute("type") || "text").toLowerCase();
        if (type === "button" || type === "submit" || type === "reset") return norm(el.value || "");
        const ph = el.getAttribute("placeholder");
        if (ph && ph.trim()) return norm(ph);
        const title = el.getAttribute("title");
        if (title && title.trim()) return norm(title);
        return "";
      }
      if (role === "textbox" || role === "combobox" || role === "searchbox" || role === "slider" || role === "spinbutton") {
        const ph = el.getAttribute("placeholder");
        if (ph && ph.trim()) return norm(ph);
        return norm(el.getAttribute("title") || "");
      }
      if (CONTENT_NAME_ROLES.has(role)) return norm(el.textContent || "");
      return norm(el.getAttribute("title") || "");
    }

    function walk(el) {
      if (SKIP_TAGS.has(el.tagName)) return [];
      if (isHidden(el)) return [];
      const role = roleOf(el);
      const out = [];
      if (role) {
        const node = { role, name: nameOf(el, role) };
        if (role === "heading") {
          const m = /^H([1-6])$/.exec(el.tagName);
          if (m) node.level = Number(m[1]);
        }
        if (role === "link" && el.getAttribute("href")) node.href = el.getAttribute("href");
        const live = el.getAttribute("aria-live");
        if (live) node.live = live;
        if (el.disabled) node.disabled = true;
        if (el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio")) node.checked = !!el.checked;
        const children = [];
        for (const child of el.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) {
            // Content-named roles already carry their text in `name`; keep child text only under containers.
            if (CONTENT_NAME_ROLES.has(role)) continue;
            const text = norm(child.textContent || "");
            if (text) children.push({ role: "text", name: text });
          } else if (child.nodeType === Node.ELEMENT_NODE) {
            children.push(...walk(child));
          }
        }
        if (children.length > 0) node.children = children;
        out.push(node);
        return out;
      }
      for (const child of el.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          const text = norm(child.textContent || "");
          if (text) out.push({ role: "text", name: text });
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          out.push(...walk(child));
        }
      }
      return out;
    }

    return walk(document.body);
  });

  const url = await page.evaluate(() => `${location.pathname}${location.search}`);
  const viewport = page.viewportSize() ?? { width: 1280, height: 900 };
  return { url, viewport, nodes: tree };
}
