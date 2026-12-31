#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  readJson,
  repoRoot,
  sourceProvenance,
  writeGolden,
} from "./lib/common.mjs";

const SERVER_REPORT_ENV = "PARITY_SERVER_REPORT";
const CLIENT_REPORT_ENV = "PARITY_CLIENT_REPORT";

function runVitest(cwdRel, args) {
  const outFile = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "t3-parity-l2-")),
    "report.json",
  );
  execFileSync(
    path.join(repoRoot, "node_modules/.bin/vp"),
    ["test", "run", ...args, "--reporter=json", `--outputFile=${outFile}`],
    {
      cwd: path.join(repoRoot, cwdRel),
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 128 * 1024 * 1024,
    },
  );
  return JSON.parse(fs.readFileSync(outFile, "utf8"));
}

function loadReports() {
  const serverEnv = process.env[SERVER_REPORT_ENV];
  const clientEnv = process.env[CLIENT_REPORT_ENV];
  const serverReport = serverEnv
    ? JSON.parse(fs.readFileSync(serverEnv, "utf8"))
    : runVitest("apps/server", ["replays", "stories"]);
  const clientReport = clientEnv
    ? JSON.parse(fs.readFileSync(clientEnv, "utf8"))
    : runVitest("packages/client-runtime", ["stories"]);
  return { serverReport, clientReport, reused: Boolean(serverEnv && clientEnv) };
}

function suiteKind(relPath) {
  if (relPath.startsWith("apps/server/replays/")) return "replay";
  if (relPath.startsWith("apps/server/stories/")) return "server-story";
  if (relPath.startsWith("packages/client-runtime/stories/")) return "client-story";
  return "other";
}

function normalizeSuite(result) {
  const relPath = path.relative(repoRoot, result.name).split(path.sep).join("/");
  const tests = result.assertionResults.map((test) => ({
    name: test.fullName,
    status: test.status,
  }));
  return {
    file: relPath,
    kind: suiteKind(relPath),
    counts: {
      total: tests.length,
      passed: tests.filter((t) => t.status === "passed").length,
      failed: tests.filter((t) => t.status !== "passed").length,
    },
    tests,
  };
}

function summarize(suites) {
  const byKind = {};
  for (const suite of suites) {
    const entry = (byKind[suite.kind] ??= { files: 0, tests: 0, passed: 0, failed: 0 });
    entry.files += 1;
    entry.tests += suite.counts.total;
    entry.passed += suite.counts.passed;
    entry.failed += suite.counts.failed;
  }
  return {
    files: suites.length,
    tests: suites.reduce((n, s) => n + s.counts.total, 0),
    passed: suites.reduce((n, s) => n + s.counts.passed, 0),
    failed: suites.reduce((n, s) => n + s.counts.failed, 0),
    byKind,
  };
}

function main() {
  const { serverReport, clientReport, reused } = loadReports();
  const suites = [...serverReport.testResults, ...clientReport.testResults]
    .map(normalizeSuite)
    .sort((a, b) => a.file.localeCompare(b.file));
  const report = {
    schemaVersion: 1,
    provenance: {
      ...sourceProvenance(),
      runner: "vp test run (vite-plus 1.12.0 / vitest 5.1.2)",
      node: readJson("package.json").engines?.node ?? null,
      packageManager: readJson("package.json").packageManager ?? null,
    },
    commands: {
      server: "cd apps/server && ../../node_modules/.bin/vp test run replays stories",
      clientRuntime:
        "cd packages/client-runtime && ../../node_modules/.bin/vp test run stories",
    },
    notes: [
      "Executed pass/fail evidence for the TS implementation at sourceCommit; no external provider CLIs were invoked (replay transcripts are used).",
      "Durations and timestamps are omitted so re-running at the same commit produces byte-identical output.",
      "Expected event/projection values are captured separately in replay-goldens/ and replay-fingerprints.json.",
    ],
    summary: summarize(suites),
    suites,
  };
  const r = writeGolden("L2-fixtures/ts-run-report.json", report);
  console.log(
    `wrote L2-fixtures/ts-run-report.json (${r.bytes} bytes, ${reused ? "reused reports" : "fresh run"}): ` +
      `${report.summary.files} files, ${report.summary.tests} tests, ${report.summary.passed} passed, ${report.summary.failed} failed`,
  );
  if (report.summary.failed > 0) process.exitCode = 1;
}

main();
