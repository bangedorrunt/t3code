#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readJson, repoRoot, sourceProvenance, writeGolden } from "./lib/common.mjs";

function loadReport() {
  const envPath = process.env.PARITY_PERSISTENCE_REPORT;
  if (envPath) return { report: JSON.parse(fs.readFileSync(envPath, "utf8")), reused: true };
  const outFile = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "t3-parity-l5-run-")),
    "report.json",
  );
  execFileSync(
    path.join(repoRoot, "node_modules/.bin/vp"),
    ["test", "run", "src/persistence", "--reporter=json", `--outputFile=${outFile}`],
    {
      cwd: path.join(repoRoot, "apps/server"),
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 128 * 1024 * 1024,
    },
  );
  return { report: JSON.parse(fs.readFileSync(outFile, "utf8")), reused: false };
}

function main() {
  const { report: raw, reused } = loadReport();
  const suites = raw.testResults
    .map((result) => {
      const relPath = path.relative(repoRoot, result.name).split(path.sep).join("/");
      const tests = result.assertionResults.map((test) => ({
        name: test.fullName,
        status: test.status,
      }));
      return {
        file: relPath,
        kind: "persistence",
        counts: {
          total: tests.length,
          passed: tests.filter((t) => t.status === "passed").length,
          failed: tests.filter((t) => t.status !== "passed").length,
        },
        tests,
      };
    })
    .sort((a, b) => a.file.localeCompare(b.file));
  const golden = {
    schemaVersion: 1,
    provenance: {
      ...sourceProvenance(),
      runner: "vp test run (vite-plus 1.12.0 / vitest 5.1.2)",
      node: readJson("package.json").engines?.node ?? null,
      packageManager: readJson("package.json").packageManager ?? null,
    },
    commands: {
      persistence: "cd apps/server && ../../node_modules/.bin/vp test run src/persistence",
    },
    notes: [
      "Executed pass/fail evidence for persistence/migration tests in the TS implementation at sourceCommit.",
      "Durations and timestamps are omitted so re-running at the same commit produces byte-identical output.",
    ],
    summary: {
      files: suites.length,
      tests: suites.reduce((n, s) => n + s.counts.total, 0),
      passed: suites.reduce((n, s) => n + s.counts.passed, 0),
      failed: suites.reduce((n, s) => n + s.counts.failed, 0),
    },
    suites,
  };
  const r = writeGolden("L5-persistence/ts-run-report.json", golden);
  console.log(
    `wrote L5-persistence/ts-run-report.json (${r.bytes} bytes, ${reused ? "reused report" : "fresh run"}): ` +
      `${golden.summary.files} files, ${golden.summary.tests} tests, ${golden.summary.passed} passed, ${golden.summary.failed} failed`,
  );
  if (golden.summary.failed > 0) process.exitCode = 1;
}

main();
