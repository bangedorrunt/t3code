#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  git,
  goldensDir,
  readJson,
  readText,
  repoRoot,
  sha256,
  sourceProvenance,
  writeGolden,
} from "./lib/common.mjs";
import {
  STRIPPED_TEST_FILES,
  isStrippedTestFile,
  telemetryStrippingBlock,
} from "./lib/telemetry-strip.mjs";

const FIXTURES_REL = "apps/server/testkit/fixtures";
const REPLAYS_REL = "apps/server/replays";
const SERVER_STORIES_REL = "apps/server/stories";
const CLIENT_STORIES_REL = "packages/client-runtime/stories";

function walkFiles(relDir) {
  const out = [];
  const abs = path.join(repoRoot, relDir);
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) out.push(path.relative(repoRoot, full).split(path.sep).join("/"));
    }
  };
  visit(abs);
  return out.sort();
}

function fileMeta(relPath) {
  const text = fs.readFileSync(path.join(repoRoot, relPath), "utf8");
  return { bytes: Buffer.byteLength(text), sha256: sha256(text) };
}

function summarizeTranscript(relPath) {
  const text = readText(relPath);
  const lines = text.split("\n").filter((line) => line.trim().length > 0);
  const types = {};
  let header = null;
  for (const [index, line] of lines.entries()) {
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      types["<invalid-json>"] = (types["<invalid-json>"] ?? 0) + 1;
      continue;
    }
    const type = typeof record.type === "string" ? record.type : "<untyped>";
    types[type] = (types[type] ?? 0) + 1;
    if (index === 0 && record.type === "transcript_start") {
      header = {
        type: record.type,
        provider: record.provider ?? null,
        protocol: record.protocol ?? null,
        version: record.version ?? null,
        scenario: record.scenario ?? null,
      };
    }
  }
  return {
    records: lines.length,
    recordTypes: types,
    header,
    ...fileMeta(relPath),
  };
}

function storyStaticSummary(relPath) {
  const text = readText(relPath);
  const describes = [...text.matchAll(/describe\(\s*"([^"]+)"/g)].map((m) => m[1]);
  const itCount = (text.match(/\bit(?:\.effect(?:\.each)?|\.each)?\s*\(/g) ?? []).length;
  return {
    file: relPath,
    ...fileMeta(relPath),
    describes,
    itCallsStatic: itCount,
  };
}

function transcriptProviderFromName(fileName) {
  const prefix = fileName.replace(/_transcript\.ndjson$/, "");
  const map = {
    claude: "claudeAgent",
    codex: "codex",
    cursor: "cursor",
    fx: "fx",
    kiro: "kiro",
    muse: "muse",
    opencode: "opencode",
    pi: "pi",
    registry: "acpRegistry",
  };
  return map[prefix] ?? prefix;
}

async function main() {
  const fixtureIndex = await import(
    pathToFileURL(path.join(repoRoot, `${FIXTURES_REL}/index.ts`)).href
  );
  const registry = fixtureIndex.ORCHESTRATOR_REPLAY_FIXTURES;
  if (!Array.isArray(registry)) throw new Error("ORCHESTRATOR_REPLAY_FIXTURES missing");

  const excludedStripped = [];
  const keepStripped = (relPath) => {
    if (!isStrippedTestFile(relPath)) return true;
    excludedStripped.push(relPath);
    return false;
  };

  const replaySuites = fs
    .readdirSync(path.join(repoRoot, REPLAYS_REL))
    .filter((f) => f.endsWith(".replay.test.ts"))
    .sort()
    .map((file) => `${REPLAYS_REL}/${file}`)
    .filter(keepStripped)
    .map((relPath) => {
      const text = readText(relPath);
      return {
        file: relPath,
        ...fileMeta(relPath),
        describes: [...text.matchAll(/describe\(\s*"([^"]+)"/g)].map((m) => m[1]),
      };
    });

  const fixtureFiles = walkFiles(FIXTURES_REL);
  const fixtureDirs = [
    ...new Set(
      fixtureFiles
        .map((f) => f.slice(FIXTURES_REL.length + 1))
        .filter((rel) => rel.includes("/"))
        .map((rel) => rel.split("/")[0]),
    ),
  ].sort();
  const transcripts = [];
  const directories = [];
  for (const dir of fixtureDirs) {
    const files = fixtureFiles.filter((f) => f.startsWith(`${FIXTURES_REL}/${dir}/`));
    const entries = [];
    for (const file of files) {
      const name = path.posix.basename(file);
      let kind = "other";
      if (name.endsWith("_transcript.ndjson")) kind = "transcript";
      else if (name === "input.ts") kind = "input";
      else if (name === "output.ts" || name.endsWith("_output.ts")) kind = "output";
      entries.push({ path: name, kind, ...fileMeta(file) });
      if (kind === "transcript") {
        transcripts.push({
          fixture: dir,
          provider: transcriptProviderFromName(name),
          file,
          ...summarizeTranscript(file),
        });
      }
    }
    directories.push({
      name: dir,
      files: entries,
      providers: [
        ...new Set(
          entries
            .filter((e) => e.kind === "transcript")
            .map((e) => transcriptProviderFromName(e.path)),
        ),
      ],
    });
  }

  const registeredNames = new Set(registry.map((fixture) => fixture.name));
  const directoryNames = new Set(fixtureDirs);
  const registryEntries = registry.map((fixture) => ({
    name: fixture.name,
    providers: fixture.providers.map((provider) => {
      const transcriptRel = path
        .relative(repoRoot, fileURLToPath(provider.transcriptFile))
        .split(path.sep)
        .join("/");
      return {
        driver: String(provider.driver),
        transcriptFile: transcriptRel,
        transcriptBytes: fileMeta(transcriptRel).bytes,
        transcriptSha256: fileMeta(transcriptRel).sha256,
        modelSelection: provider.modelSelection ?? null,
        ...(provider.recordedScenario ? { recordedScenario: provider.recordedScenario } : {}),
        ...(provider.runtimePolicyOverride ? { runtimePolicyOverride: true } : {}),
        ...(provider.transcriptEntriesThroughLabel
          ? { transcriptEntriesThroughLabel: provider.transcriptEntriesThroughLabel }
          : {}),
      };
    }),
  }));

  const serverStories = fs
    .readdirSync(path.join(repoRoot, SERVER_STORIES_REL))
    .filter((f) => f.endsWith(".story.ts"))
    .sort()
    .map((file) => `${SERVER_STORIES_REL}/${file}`)
    .filter(keepStripped)
    .map((relPath) => storyStaticSummary(relPath));
  const clientStories = fs
    .readdirSync(path.join(repoRoot, CLIENT_STORIES_REL))
    .filter((f) => f.endsWith(".story.ts"))
    .sort()
    .map((file) => `${CLIENT_STORIES_REL}/${file}`)
    .filter(keepStripped)
    .map((relPath) => storyStaticSummary(relPath));

  const serverPkg = readJson("apps/server/package.json");
  const recordScripts = Object.fromEntries(
    Object.entries(serverPkg.scripts ?? {}).filter(([name]) => name.startsWith("record:")),
  );

  const allSources = [
    ...fixtureFiles,
    ...replaySuites.map((s) => s.file),
    ...serverStories.map((s) => s.file),
    ...clientStories.map((s) => s.file),
  ];
  const sourceHashes = {};
  for (const rel of allSources) sourceHashes[rel] = fileMeta(rel).sha256;

  const catalog = {
    schemaVersion: 1,
    provenance: {
      ...sourceProvenance(),
      sources: sourceHashes,
    },
    counts: {
      replaySuites: replaySuites.length,
      replayFixtures: registryEntries.length,
      replayVariants: registryEntries.reduce((n, f) => n + f.providers.length, 0),
      fixtureDirectories: fixtureDirs.length,
      fixtureFiles: fixtureFiles.length,
      transcripts: transcripts.length,
      serverStories: serverStories.length,
      clientStories: clientStories.length,
      excludedStrippedTests: excludedStripped.length,
    },
    telemetryStripping: telemetryStrippingBlock({
      compact: true,
      excludedFromL2: excludedStripped,
      strippedTestFilesInRepo: STRIPPED_TEST_FILES.filter(
        (f) =>
          f.startsWith(REPLAYS_REL) ||
          f.startsWith(SERVER_STORIES_REL) ||
          f.startsWith(CLIENT_STORIES_REL),
      ),
      note: "L2 server replays/stories and client stories contain no telemetry suites; the relay telemetry story infra/relay/stories/AccountDeletionAndTelemetry.story.ts is outside this catalog and marked stripped in parity/ledger.json. The OTLP endpoint scenario and telemetry tests are stripped in the ledger, not captured here.",
    }),
    notes: [
      "Transcripts and fixture sources are referenced in-repo (paths + sha256) rather than copied; goldens only store hashes, summaries, and captured outputs.",
      "replayRegistry is ORCHESTRATOR_REPLAY_FIXTURES from apps/server/testkit/fixtures/index.ts (dynamic import).",
      "story test expectations are inline assertions in the *.story.ts files; executed pass/fail evidence is in ts-run-report.json.",
      "Replay fixture outputs are captured by capture-l2-replay-goldens.mjs into replay-goldens/ and replay-fingerprints.json.",
      "Telemetry-related tests/stories are excluded from parity per the telemetry hard rule; see telemetryStripping.",
    ],
    replaySuites,
    replayRegistry: registryEntries,
    fixtureDirectories: directories,
    fixtureCoverage: {
      registeredWithoutDirectory: [...registeredNames].filter((n) => !directoryNames.has(n)),
      directoriesWithoutRegistration: [...directoryNames].filter((n) => !registeredNames.has(n)),
    },
    transcripts,
    serverStories,
    clientStories,
    regeneration: {
      install:
        "corepack pnpm install --filter t3... --filter @t3tools/client-runtime... --ignore-scripts --frozen-lockfile",
      runReplaySuites: "cd apps/server && ../../node_modules/.bin/vp test run replays",
      runServerStories: "cd apps/server && ../../node_modules/.bin/vp test run stories",
      runClientStories: "cd packages/client-runtime && ../../node_modules/.bin/vp test run stories",
      recordScripts,
      recordNotes:
        "Replay transcripts are re-recorded manually against live provider CLIs/SDKs with the record:* scripts; CI and parity goldens never call external CLIs.",
    },
  };

  const r = writeGolden("L2-fixtures/catalog.json", catalog);
  console.log(
    `wrote L2-fixtures/catalog.json (${r.bytes} bytes): ${catalog.counts.replaySuites} replay suites, ` +
      `${catalog.counts.replayFixtures} fixtures / ${catalog.counts.replayVariants} variants, ` +
      `${catalog.counts.fixtureDirectories} dirs / ${catalog.counts.transcripts} transcripts, ` +
      `${catalog.counts.serverStories} server stories, ${catalog.counts.clientStories} client stories`,
  );
  if (catalog.fixtureCoverage.registeredWithoutDirectory.length) {
    console.warn("registered without directory:", catalog.fixtureCoverage.registeredWithoutDirectory);
  }
  if (catalog.fixtureCoverage.directoriesWithoutRegistration.length) {
    console.warn(
      "directories without registration:",
      catalog.fixtureCoverage.directoriesWithoutRegistration,
    );
  }
}

await main();
