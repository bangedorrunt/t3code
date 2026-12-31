#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ensureDir,
  goldensDir,
  readText,
  repoRoot,
  sourceProvenance,
  writeGolden,
} from "./lib/common.mjs";

const FULL_GOLDENS = [
  "simple/acpRegistry",
  "simple/claudeAgent",
  "simple/codex",
  "simple/cursor",
  "simple/fx",
  "simple/kiro",
  "simple/muse",
  "simple/opencode",
  "simple/pi",
  "multi_turn/claudeAgent",
  "multi_turn/codex",
  "subagent/claudeAgent",
  "subagent_v2/codex",
  "turn_interrupt/claudeAgent",
  "message_steering/claudeAgent",
  "thread_rollback/claudeAgent",
  "queued_turn/claudeAgent",
  "usage_limit/claudeAgent",
  "opencode2_simple/opencode",
  "web_search/claudeAgent",
  "proposed_plan/codex",
];

const EVENTS_GOLDENS = ["simple/claudeAgent", "simple/codex", "simple/acpRegistry"];

const TEMPLATE = "parity/scripts/templates/parity-replay-capture.test.ts";
const DRIVERS = [
  "acpRegistry",
  "claudeAgent",
  "codex",
  "cursor",
  "fx",
  "kiro",
  "muse",
  "opencode",
  "pi",
];
const TEMP_TEST_PREFIX = "apps/server/parity-replay-capture-";

function parseArgs(argv) {
  const args = { reuseDir: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--reuse-dir") args.reuseDir = argv[++i];
  }
  return args;
}

async function ensureServerDeps() {
  const serverPkg = path.join(repoRoot, "apps/server/package.json");
  try {
    const require = (await import("node:module")).createRequire(serverPkg);
    require.resolve("@effect/platform-node");
    require.resolve("vite-plus");
  } catch {
    throw new Error(
      "Missing server dependencies. Run:\n" +
        "  corepack pnpm install --filter t3... --filter @t3tools/client-runtime... --ignore-scripts --frozen-lockfile",
    );
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let outDir = args.reuseDir;
  if (!outDir) {
    await ensureServerDeps();
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3-parity-capture-"));
    const template = readText(TEMPLATE);
    const testPaths = DRIVERS.map((driver) => {
      const testPath = path.join(repoRoot, `${TEMP_TEST_PREFIX}${driver}.test.ts`);
      fs.writeFileSync(testPath, template.replaceAll("__PARITY_CAPTURE_DRIVER__", driver));
      return testPath;
    });
    const reportPath = path.join(outDir, "capture-report.json");
    try {
      execFileSync(
        path.join(repoRoot, "node_modules/.bin/vp"),
        [
          "test",
          "run",
          "parity-replay-capture-",
          "--reporter=json",
          `--outputFile=${reportPath}`,
        ],
        {
          cwd: path.join(repoRoot, "apps/server"),
          env: {
            ...process.env,
            PARITY_CAPTURE_DIR: outDir,
            PARITY_CAPTURE_FULL: FULL_GOLDENS.join(","),
            PARITY_CAPTURE_EVENTS: EVENTS_GOLDENS.join(","),
          },
          stdio: ["ignore", "pipe", "pipe"],
          maxBuffer: 128 * 1024 * 1024,
        },
      );
    } catch (error) {
      const stderr = error.stderr ? String(error.stderr) : "";
      const stdout = error.stdout ? String(error.stdout) : "";
      console.error("capture test failed:\n" + stderr.slice(-4000) + "\n" + stdout.slice(-2000));
      throw error;
    } finally {
      for (const testPath of testPaths) fs.rmSync(testPath, { force: true });
    }
    let report;
    try {
      report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
      console.log(
        `capture run: ${report.numTotalTests} tests, ${report.numPassedTests} passed, ${report.numFailedTests} failed`,
      );
    } catch {
      console.warn("capture report missing; continuing from written files");
    }
  } else if (!fs.existsSync(outDir)) {
    throw new Error(`--reuse-dir not found: ${outDir}`);
  }

  const files = fs.readdirSync(outDir);
  const fingerprintFiles = files.filter((f) => f.endsWith(".fingerprint.json"));
  const goldenFiles = files.filter((f) => f.endsWith(".golden.json"));
  if (fingerprintFiles.length === 0) throw new Error(`No fingerprint files in ${outDir}`);

  const variants = fingerprintFiles
    .map((file) => JSON.parse(fs.readFileSync(path.join(outDir, file), "utf8")))
    .sort((a, b) => `${a.fixture}/${a.driver}`.localeCompare(`${b.fixture}/${b.driver}`));
  for (const variant of variants) {
    variant.fullGolden = FULL_GOLDENS.includes(`${variant.fixture}/${variant.driver}`);
    variant.eventsGolden = EVENTS_GOLDENS.includes(`${variant.fixture}/${variant.driver}`);
    delete variant.eventTypeSequence;
  }

  const replayGoldensRel = "L2-fixtures/replay-goldens";
  const goldenDir = path.join(goldensDir, replayGoldensRel);
  fs.rmSync(goldenDir, { recursive: true, force: true });
  ensureDir(goldenDir);

  const goldenSummaries = [];
  for (const file of goldenFiles.sort()) {
    const key = file.replace(/\.golden\.json$/, "");
    const data = JSON.parse(fs.readFileSync(path.join(outDir, file), "utf8"));
    const rel = `${replayGoldensRel}/${key}.json`;
    const result = writeGolden(rel, data);
    goldenSummaries.push({
      file: `${key}.json`,
      fixture: data.fixture,
      driver: data.driver,
      bytes: result.bytes,
      sha256: result.sha256,
      includesDomainEvents: Array.isArray(data.domainEvents),
      domainEvents: data.counts.domainEvents,
      projections: data.counts.projections,
    });
  }

  const driverCounts = {};
  const fixtureSet = new Set();
  for (const v of variants) {
    fixtureSet.add(v.fixture);
    driverCounts[v.driver] = (driverCounts[v.driver] ?? 0) + 1;
  }
  const golden = {
    schemaVersion: 1,
    provenance: sourceProvenance(),
    counts: {
      fixtures: fixtureSet.size,
      variants: variants.length,
      drivers: Object.keys(driverCounts).length,
      driverVariants: driverCounts,
      fullGoldens: goldenSummaries.length,
      eventGoldens: goldenSummaries.filter((g) => g.includesDomainEvents).length,
    },
    normalization: {
      workspace: "<workspace>",
      eventIds: "event:<ordinal>",
      note: "Temp workspace paths (t3-orchestrator-v2-*) are replaced with <workspace>; event ids are replaced by ordinal placeholders in order of appearance. Everything else is deterministic under the replay TestClock/Random seed.",
    },
    hashing:
      "domainEventsSha256 / projectionsSha256 / shellSnapshotSha256 hash canonical JSON (sorted keys, no whitespace) of the normalized values.",
    variants,
    goldenFiles: goldenSummaries,
  };
  const r = writeGolden("L2-fixtures/replay-fingerprints.json", golden);
  console.log(
    `wrote L2-fixtures/replay-fingerprints.json (${r.bytes} bytes): ${variants.length} variants across ${fixtureSet.size} fixtures, ${goldenSummaries.length} full goldens`,
  );
  console.log(`wrote ${goldenSummaries.length} files under L2-fixtures/replay-goldens/`);
}

await main();
