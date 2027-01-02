#!/usr/bin/env node
// Materializes the pinned blood-web checkout and applies the local dev-loop patch.
// Decision (a): keep the patch in-repo (blood/patches/blood-web-dev.patch); do not open upstream PRs.
//
// Usage: node blood/tools/apply-blood-web-patch.mjs [--dir <path>] [--pin <sha>] [--patch <file>]
// Default target: blood/.blood-web (gitignored). Idempotent.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const bloodDir = resolve(scriptDir, "..");
const PIN = "902671ab369fa9dabde4d755c5154a99b82f4a38";
const REPO = "https://github.com/anomalyco/blood-web.git";

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

const dir = resolve(arg("--dir", join(bloodDir, ".blood-web")));
const pin = arg("--pin", PIN);
const patch = resolve(arg("--patch", join(bloodDir, "patches/blood-web-dev.patch")));

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: opts.capture ? ["ignore", "pipe", "pipe"] : "inherit", encoding: "utf8", cwd: opts.cwd });
  return res;
}

if (!existsSync(patch)) {
  console.error(`apply-blood-web-patch: missing patch ${patch}`);
  process.exit(1);
}

if (!existsSync(join(dir, ".git"))) {
  console.log(`cloning blood-web into ${dir}…`);
  const clone = run("git", ["clone", "--quiet", REPO, dir], { capture: true });
  if (clone.status !== 0) {
    console.error(`git clone failed: ${clone.stderr}`);
    process.exit(1);
  }
}

const head = run("git", ["-C", dir, "rev-parse", "HEAD"], { capture: true });
if (head.status !== 0 || head.stdout.trim() !== pin) {
  console.log(`checking out blood-web ${pin.slice(0, 7)}…`);
  const co = run("git", ["-C", dir, "checkout", "--quiet", pin], { capture: true });
  if (co.status !== 0) {
    const fetch = run("git", ["-C", dir, "fetch", "--quiet", "origin", pin], { capture: true });
    if (fetch.status !== 0) {
      console.error(`git fetch ${pin} failed: ${fetch.stderr}`);
      process.exit(1);
    }
    const co2 = run("git", ["-C", dir, "checkout", "--quiet", pin], { capture: true });
    if (co2.status !== 0) {
      console.error(`git checkout ${pin} failed: ${co2.stderr}`);
      process.exit(1);
    }
  }
}

const reversed = run("git", ["-C", dir, "apply", "--reverse", "--check", patch], { capture: true });
if (reversed.status === 0) {
  console.log(`blood-web dev patch already applied in ${dir}`);
  process.exit(0);
}

const check = run("git", ["-C", dir, "apply", "--check", patch], { capture: true });
if (check.status !== 0) {
  console.error(`patch does not apply cleanly:\n${check.stderr}`);
  process.exit(1);
}
const applied = run("git", ["-C", dir, "apply", patch], { capture: true });
if (applied.status !== 0) {
  console.error(`git apply failed:\n${applied.stderr}`);
  process.exit(1);
}
console.log(`applied ${patch} to ${dir} (pin ${pin.slice(0, 12)})`);
