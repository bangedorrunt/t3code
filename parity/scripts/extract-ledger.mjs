#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  gitTry,
  listTrackedFiles,
  parityDir,
  readJson,
  readText,
  repoRoot,
  sha256,
  sourceProvenance,
  writeJson,
} from "./lib/common.mjs";
import {
  FEATURE_NOTES,
  STRIPPED_FEATURES,
  STRIPPED_REASON,
  STRIPPED_STATUS,
  isStrippedTestFile,
  telemetryStrippingBlock,
} from "./lib/telemetry-strip.mjs";
import {
  ANDROID_WAIVER_FEATURE_IDS,
  ANDROID_WAIVER_FEATURE_SOURCE_AREAS,
  ANDROID_WAIVER_ID,
  ANDROID_WAIVER_NOTE,
  WAIVED_STATUS,
  androidWaiverRecord,
  androidWorkspaceWaiver,
  countKotlinTestAnnotations,
  isAndroidTestEntry,
} from "./lib/android-waiver.mjs";

const FEATURES_INPUT = "parity/inputs/TCOD-3-features.json";
const TESTS_INPUT = "parity/inputs/TCOD-3-tests.json";
const TEST_RE = /\.(test|spec|story)\.(c|m)?(t|j)sx?$/;
const E2E_RE = /\.e2e\.(c|m)?(t|j)sx?$/;

const LAYER_ORDER = ["L1", "L2", "L3", "L4", "L5"];
const sortLayers = (layers) => LAYER_ORDER.filter((l) => layers.includes(l));

function classifyTest(relPath) {
  if (E2E_RE.test(relPath)) {
    return { kind: "e2e", layers: ["L4"] };
  }
  const layers = ["L3"];
  let kind = "unit";
  if (relPath.startsWith("apps/server/replays/") && relPath.endsWith(".replay.test.ts")) {
    kind = "replay";
    layers.push("L2");
  } else if (/\.story\.(c|m)?(t|j)sx?$/.test(relPath)) {
    kind = "story";
    layers.push("L2");
  } else if (/\.browser\.test\.(c|m)?(t|j)sx?$/.test(relPath)) {
    kind = "browser";
    layers.push("L4");
  } else if (relPath.startsWith("apps/server/src/persistence/")) {
    kind = "persistence";
    layers.push("L5");
  } else if (relPath.startsWith("packages/contracts/")) {
    kind = "contracts";
    layers.push("L1");
  } else if (relPath.startsWith("evals/")) {
    kind = "eval";
  } else if (/\.integration\.test\./.test(relPath)) {
    kind = "integration";
  } else if (/(^|\/)benchmarks\//.test(relPath) || /\.bench(mark)?\./.test(relPath)) {
    kind = "benchmark";
    layers.push("L4");
  } else if (/\.logic\.test\./.test(relPath)) {
    kind = "logic";
  }
  if (relPath.startsWith("scripts/scenarios/")) {
    kind = "e2e";
    layers.push("L4");
  }
  return { kind, layers: sortLayers(layers) };
}

function workspaceResolver(workspacePaths) {
  const sorted = [...workspacePaths].sort((a, b) => b.length - a.length);
  return (relPath) => {
    for (const ws of sorted) {
      if (relPath === ws || relPath.startsWith(`${ws}/`)) return ws;
    }
    const parts = relPath.split("/");
    if (parts[0] === "native" && parts.length > 2) return `native/${parts[1]}`;
    if (parts.length >= 2) return `${parts[0]}/${parts[1]}`;
    return parts[0];
  };
}

function featureLayers(feature) {
  const domain = feature.id.split("-")[1];
  const areas = (feature.sourceAreas ?? []).join(" ");
  const surfaces = feature.surfaces ?? [];
  const layers = new Set(["L3"]);
  const nativeOnly = new Set([
    "F-DESKTOP-04",
    "F-DESKTOP-05",
    "F-MEDIA-03",
    "F-BROWSER-04",
  ]);
  if (!["DOCS", "TOOLING"].includes(domain) && !nativeOnly.has(feature.id)) layers.add("L1");
  const l2Re =
    /orchestration-v2|\/provider|provider-|apps\/server\/src\/workflows|scheduledTasks|client-runtime\/src\/(state|work-log|connection|rpc|device|composer)|apps\/server\/testkit/;
  if (l2Re.test(areas) || ["THREADS", "PROVIDERS", "WORKFLOWS"].includes(domain)) layers.add("L2");
  if (surfaces.some((s) => ["web", "desktop", "mobile", "mobile-nitro", "cli"].includes(s))) {
    layers.add("L4");
  }
  const l5Re =
    /persistence|sqlite|state\.sqlite|statev2|database|Migrations|serverSettings|settings\.ts|auth|scheduledTasks|usage|guestShare|peerLink|project|workspace|orchestration-v2|client-runtime\/src\/state|secrets|policy|milestones|wrapped|storageCleanup|environment/i;
  if (
    l5Re.test(areas) ||
    ["THREADS", "PROJECTS", "AUTH", "SETTINGS", "SECRETS", "POLICY", "WORKFLOWS", "REMOTE", "MCP", "CLI"].includes(
      domain,
    )
  ) {
    layers.add("L5");
  }
  return sortLayers([...layers]);
}

function main() {
  const featuresInput = readJson(FEATURES_INPUT);
  const testsInput = readJson(TESTS_INPUT);
  const features = featuresInput.features ?? [];
  const workspaceMeta = testsInput.packages ?? [];
  const workspacePaths = workspaceMeta.map((p) => p.path);
  const resolveWorkspace = workspaceResolver(workspacePaths);

  const tracked = listTrackedFiles().filter(
    (f) => !f.startsWith(".repos/") && !f.startsWith("parity/"),
  );
  const testFiles = tracked.filter((f) => TEST_RE.test(f) && !E2E_RE.test(f));
  const e2eFiles = tracked.filter((f) => E2E_RE.test(f));
  const kotlinTests = tracked.filter(
    (f) =>
      f.endsWith(".kt") &&
      (/\/(test|androidTest|iosTest)\//.test(f) || /Test\.kt$/.test(f)),
  );
  const rustTests = tracked.filter((f) => {
    if (!f.endsWith(".rs")) return false;
    return readText(f).includes("#[test]");
  });
  const swiftTests = tracked.filter(
    (f) => f.endsWith(".swift") && (/Tests?\//.test(f) || /Tests?\.swift$/.test(f)),
  );

  const testsByWorkspace = {};
  const summaryByKind = {};
  const summaryByLayer = {};
  const strippedByKind = {};
  const waivedByKind = {};
  const waivedByLayer = {};
  const waivedTestPaths = [];
  let totalTestEntries = 0;
  let parityTestEntries = 0;
  let strippedTestEntries = 0;
  let waivedTestEntries = 0;
  let waivedKotlinTestFiles = 0;
  let waivedAndroidTestFiles = 0;
  const addTest = (relPath, kind, layers, extra = {}) => {
    const workspace = resolveWorkspace(relPath);
    const wsEntry = (testsByWorkspace[workspace] ??= []);
    const rel = relPath.startsWith(`${workspace}/`)
      ? relPath.slice(workspace.length + 1)
      : relPath;
    const stripped = isStrippedTestFile(relPath);
    const waived = !stripped && isAndroidTestEntry(relPath, kind);
    wsEntry.push({
      path: rel,
      kind,
      layers,
      status: stripped ? STRIPPED_STATUS : waived ? WAIVED_STATUS : "unported",
      ...(stripped ? { strippedReason: STRIPPED_REASON } : {}),
      ...(waived ? { waiver: ANDROID_WAIVER_ID, note: ANDROID_WAIVER_NOTE } : {}),
      ...extra,
    });
    totalTestEntries += 1;
    if (stripped) {
      strippedTestEntries += 1;
      strippedByKind[kind] = (strippedByKind[kind] ?? 0) + 1;
      return;
    }
    if (waived) {
      waivedTestEntries += 1;
      waivedByKind[kind] = (waivedByKind[kind] ?? 0) + 1;
      for (const layer of layers) waivedByLayer[layer] = (waivedByLayer[layer] ?? 0) + 1;
      waivedTestPaths.push(relPath);
      if (kind === "native-kotlin") waivedKotlinTestFiles += 1;
      if (/\.android\.(test|spec)\.(c|m)?(t|j)sx?$/.test(relPath)) waivedAndroidTestFiles += 1;
      return;
    }
    parityTestEntries += 1;
    summaryByKind[kind] = (summaryByKind[kind] ?? 0) + 1;
    for (const layer of layers) summaryByLayer[layer] = (summaryByLayer[layer] ?? 0) + 1;
  };

  for (const file of testFiles) {
    const { kind, layers } = classifyTest(file);
    addTest(file, kind, layers);
  }
  for (const file of e2eFiles) {
    addTest(file, "e2e", ["L4"], { ci: false });
  }
  for (const file of kotlinTests) addTest(file, "native-kotlin", ["L3"]);
  for (const file of rustTests) addTest(file, "native-rust", ["L3"]);
  for (const file of swiftTests) addTest(file, "native-swift", ["L3"]);

  for (const ws of Object.keys(testsByWorkspace)) {
    testsByWorkspace[ws].sort((a, b) => a.path.localeCompare(b.path));
  }
  const discoveredWorkspacePaths = new Set(Object.keys(testsByWorkspace));
  const declaredWorkspacePaths = new Set(workspacePaths);
  const extraWorkspaces = [...discoveredWorkspacePaths].filter(
    (ws) => !declaredWorkspacePaths.has(ws),
  );

  const workspaces = {};
  for (const meta of workspaceMeta) {
    const files = testsByWorkspace[meta.path] ?? [];
    const kinds = {};
    for (const f of files) kinds[f.kind] = (kinds[f.kind] ?? 0) + 1;
    const waivedFiles = files.filter((f) => f.status === WAIVED_STATUS).length;
    const androidWaiver = androidWorkspaceWaiver(meta.path, waivedFiles);
    workspaces[meta.path] = {
      name: meta.name,
      role: meta.role,
      framework: meta.framework,
      commands: meta.commands,
      prerequisites: meta.prerequisites,
      ci: meta.ci,
      declaredCounts: meta.counts,
      discovered: {
        files: files.length,
        strippedFiles: files.filter((f) => f.status === STRIPPED_STATUS).length,
        waivedFiles,
        byKind: kinds,
      },
      ...(androidWaiver ? { androidWaiver } : {}),
    };
  }
  for (const ws of extraWorkspaces) {
    const files = testsByWorkspace[ws] ?? [];
    const kinds = {};
    for (const f of files) kinds[f.kind] = (kinds[f.kind] ?? 0) + 1;
    workspaces[ws] = {
      name: null,
      role: "outside TCOD-3 tests.json workspace list (refined by rg)",
      discovered: {
        files: files.length,
        strippedFiles: files.filter((f) => f.status === STRIPPED_STATUS).length,
        waivedFiles: files.filter((f) => f.status === WAIVED_STATUS).length,
        byKind: kinds,
      },
    };
  }

  const featureEntries = features.map((feature) => {
    const layers = featureLayers(feature);
    const stripped = feature.id in STRIPPED_FEATURES;
    const androidWaived = ANDROID_WAIVER_FEATURE_IDS.includes(feature.id);
    return {
      id: feature.id,
      name: feature.name,
      domain: feature.id.split("-")[1],
      priority: feature.portPriority,
      surfaces: feature.surfaces,
      sourceAreas: feature.sourceAreas,
      layers,
      status: stripped ? STRIPPED_STATUS : "unported",
      ...(stripped ? { strippedReason: STRIPPED_FEATURES[feature.id].reason } : {}),
      ...(feature.id in FEATURE_NOTES ? { note: FEATURE_NOTES[feature.id] } : {}),
      ...(androidWaived
        ? {
            androidWaiver: ANDROID_WAIVER_ID,
            waivedSourceAreas: ANDROID_WAIVER_FEATURE_SOURCE_AREAS[feature.id],
            note:
              "Android portion waived (waiver-android-2027-01-02): " +
              ANDROID_WAIVER_NOTE +
              ". iOS remains in scope for the mobile phase (mobile/mobile-nitro last).",
          }
        : {}),
    };
  });
  const featureByStatus = {};
  const featureByPriority = {};
  const featureByDomain = {};
  const featureByLayer = {};
  for (const f of featureEntries) {
    featureByStatus[f.status] = (featureByStatus[f.status] ?? 0) + 1;
    if (f.status === STRIPPED_STATUS) continue;
    featureByPriority[f.priority] = (featureByPriority[f.priority] ?? 0) + 1;
    featureByDomain[f.domain] = (featureByDomain[f.domain] ?? 0) + 1;
    for (const layer of f.layers) featureByLayer[layer] = (featureByLayer[layer] ?? 0) + 1;
  }
  const parityFeatures = featureEntries.filter(
    (f) => f.status !== STRIPPED_STATUS && f.status !== WAIVED_STATUS,
  ).length;
  const strippedFeatures = featureEntries.filter((f) => f.status === STRIPPED_STATUS).length;
  const waivedFeatures = featureEntries.filter((f) => f.status === WAIVED_STATUS).length;
  const waivedKotlinTestAnnotations = countKotlinTestAnnotations(
    kotlinTests.filter((f) => isAndroidTestEntry(f, "native-kotlin")),
    readText,
  );

  const provenance = {
    ...sourceProvenance(),
    inputs: {
      [FEATURES_INPUT]: sha256(readText(FEATURES_INPUT)),
      [TESTS_INPUT]: sha256(readText(TESTS_INPUT)),
      featuresGeneratedAt: featuresInput.generatedAt ?? null,
      testsGeneratedAt: testsInput.generatedAt ?? null,
      repoCommit: testsInput.repo?.commit ?? null,
    },
  };

  const ledger = {
    schemaVersion: 1,
    description:
      "Parity ledger for the Blood port of t3code. Every feature ID (TCOD-3 features.json) and every tracked test file (TCOD-3 tests.json refined by rg over the repo) is mapped to parity layers L1-L5 with status unported, except telemetry/agent-feedback items marked stripped and excluded from parity per the telemetry hard rule, and Android-specific entries marked waived (Android out of feature/build parity requirement, Thanh 2027-01-02; future: native/pure Blood) and excluded from parity counts. Flip status to ported as the port lands.",
    provenance,
    statusValues: {
      unported: "No Blood implementation/golden pass recorded yet.",
      ported: "Blood implementation passes the mapped golden/tests; add bloodRef/note when flipping.",
      waived: "Explicitly waived with a documented rationale (platform-bound, out of scope, etc.).",
      stripped:
        "Excluded from parity by the telemetry hard rule (CREW.md): t3code telemetry/analytics/agent-feedback is not ported; no Blood implementation or golden is required.",
    },
    telemetryStripping: telemetryStrippingBlock({
      strippedFeatureIds: featureEntries
        .filter((f) => f.status === STRIPPED_STATUS)
        .map((f) => f.id),
      strippedTestEntries,
      strippedTestFilesByKind: strippedByKind,
      note: "Inventory of the telemetry/agent-feedback surface stripped from the port. Stripped items keep their layers/kind for provenance but are excluded from parity counts and goldens (features.parityTotal, tests.parityEntries, per-layer/per-kind summaries).",
    }),
    waivers: [
      androidWaiverRecord({
        testFiles: [...waivedTestPaths].sort(),
        kotlinTestFiles: waivedKotlinTestFiles,
        kotlinTestAnnotations: waivedKotlinTestAnnotations,
        androidTestFiles: waivedAndroidTestFiles,
      }),
    ],
    layers: {
      L1: {
        name: "Protocol & schema conformance",
        description:
          "Canonical JSON encode/decode fixtures, invalid-input rejections, 262 WS_METHODS + 23 ORCHESTRATION_V2_WS_METHODS tables (4 RPCs stripped: telemetry/OTLP/agent-feedback/client-error), contracts + orchestration-v2 schema catalogs (20 schemas stripped, 12 mixed schemas with stripped fields).",
        goldens: [
          "L1-contracts/ws-methods.json",
          "L1-contracts/schema-catalog.json",
          "L1-contracts/orchestration-v2-catalog.json",
          "L1-contracts/orchestration-v2-json-schemas.json",
          "L1-contracts/canonical-json-fixtures.json",
          "L1-contracts/invalid-input-fixtures.json",
        ],
        sourceTests: "packages/contracts/src/*.test.ts",
      },
      L2: {
        name: "Replay & story parity",
        description:
          "100 replay fixture dirs / 155 provider variants / 160 transcripts, 13 server stories, 14 client-runtime stories; executed TS evidence + captured projection/event goldens. Telemetry relay story and OTLP scenario are stripped in the ledger, not captured here.",
        goldens: [
          "L2-fixtures/catalog.json",
          "L2-fixtures/ts-run-report.json",
          "L2-fixtures/replay-fingerprints.json",
          "L2-fixtures/replay-goldens/*.json",
        ],
        sourceTests:
          "apps/server/replays/*.replay.test.ts, apps/server/stories/*.story.ts, packages/client-runtime/stories/*.story.ts",
      },
      L3: {
        name: "Behavior parity per package",
        description:
          "Every tracked TS/JS test file (unit/spec/story/replay/browser/e2e) plus native test files maps to a Blood test with the same fixture/name or an explicit waiver; telemetry/agent-feedback test files are marked stripped and Android-only test files (Kotlin/JUnit, *.android.test.*, Android-only TS tests) are marked waived (Android out of feature/build parity requirement, Thanh 2027-01-02; future: native/pure Blood), both excluded from parity. Base layer for all test entries.",
        goldens: [],
        sourceTests: "all tracked test files (see tests)",
      },
      L4: {
        name: "Client & end-to-end compatibility",
        description:
          "Existing web/desktop/mobile clients against the Blood server: browser tests (242), e2e scenarios (405, 1 telemetry scenario stripped), wire/transfer benchmarks. Android e2e/build lanes are waived (Android out of feature/build parity requirement, Thanh 2027-01-02; future: native/pure Blood); iOS mobile scenarios stay in scope. No baseline goldens captured in Phase 0; run against the TS server later.",
        goldens: [],
        sourceTests: "*.browser.test.*, scripts/scenarios/*.e2e.ts, **/benchmarks/**",
      },
      L5: {
        name: "Persistence & migration parity",
        description:
          "statev2.sqlite schema at migration head 192 (2 agent-feedback migrations and the agent_feedback table stripped; parity head count 190 migrations / 80 tables), V1 schema at migration 54 (seed point 52), full migration chain, in-repo migration-69 fixture, persistence tests.",
        goldens: [
          "L5-persistence/migrations.json",
          "L5-persistence/schema-head.sql",
          "L5-persistence/schema-head.json",
          "L5-persistence/schema-v1-at-54.sql",
          "L5-persistence/schema-v1-at-52.sql",
          "L5-persistence/schema-fixture-statev2-desktop-launch.sql",
          "L5-persistence/fixtures.json",
          "L5-persistence/ts-run-report.json",
        ],
        sourceTests: "apps/server/src/persistence/**/*.test.ts",
      },
    },
    layerRules: {
      tests:
        "Every test file starts with L3. contracts/* -> +L1; replay/story -> +L2; browser/e2e/benchmark -> +L4; persistence/* -> +L5. Stripped and waived test files keep their layers for provenance but are excluded from parity summaries.",
      features:
        "Every feature starts with L3. +L1 for runtime/protocol features (all except DOCS/TOOLING and native-only DESKTOP-04/05, MEDIA-03, BROWSER-04). +L2 when sourceAreas touch orchestration-v2/provider/workflows/scheduledTasks/client-runtime state/rpc/connection or domain is THREADS/PROVIDERS/WORKFLOWS. +L4 when surfaces include web/desktop/mobile/mobile-nitro/cli. +L5 when sourceAreas touch persistence/settings/auth/projects/workspace/state/usage/etc. or domain is THREADS/PROJECTS/AUTH/SETTINGS/SECRETS/POLICY/WORKFLOWS/REMOTE/MCP/CLI. Stripped features keep layers for provenance but are excluded from parity summaries. Android portions of F-MOBILE-01/F-MOBILE-02 are waived via androidWaiver (features stay unported for iOS).",
    },
    summary: {
      features: {
        total: featureEntries.length,
        parityTotal: parityFeatures,
        stripped: strippedFeatures,
        waived: waivedFeatures,
        byStatus: featureByStatus,
        byPriority: featureByPriority,
        byDomain: featureByDomain,
        byLayer: featureByLayer,
      },
      tests: {
        totalEntries: totalTestEntries,
        parityEntries: parityTestEntries,
        strippedEntries: strippedTestEntries,
        waivedEntries: waivedTestEntries,
        byStatus: { unported: parityTestEntries, stripped: strippedTestEntries, waived: waivedTestEntries },
        trackedTestFiles: testFiles.length,
        e2eScenarioFiles: e2eFiles.length,
        kotlinTestFiles: kotlinTests.length,
        waivedKotlinTestFiles,
        waivedKotlinTestAnnotations,
        waivedAndroidTestFiles,
        rustTestFilesWithTests: rustTests.length,
        swiftTestFiles: swiftTests.length,
        byKind: summaryByKind,
        strippedByKind,
        waivedByKind,
        byLayer: summaryByLayer,
        waivedByLayer,
        workspaces: Object.keys(workspaces).length,
        extraWorkspaces,
      },
      waivers: {
        total: 1,
        byStatus: { [androidWaiverRecord().status]: 1 },
        ids: [ANDROID_WAIVER_ID],
        waivedFeatures,
        waivedTestEntries,
      },
      goldens: {
        l1: 6,
        l2: 3 + 21,
        l5: 8,
      },
    },
    features: featureEntries,
    workspaces,
    tests: testsByWorkspace,
  };

  const result = writeJson(path.join(parityDir, "ledger.json"), ledger);
  console.log(
    `wrote parity/ledger.json (${result.bytes} bytes): ${featureEntries.length} features (${parityFeatures} parity, ${strippedFeatures} stripped, ${waivedFeatures} waived), ` +
      `${totalTestEntries} test entries (${parityTestEntries} parity, ${strippedTestEntries} stripped, ${waivedTestEntries} waived; ` +
      `${testFiles.length} tracked test files + ${e2eFiles.length} e2e + ` +
      `${kotlinTests.length} kotlin + ${rustTests.length} rust + ${swiftTests.length} swift), ` +
      `${Object.keys(workspaces).length} workspaces`,
  );
  if (extraWorkspaces.length) console.log("extra workspaces:", extraWorkspaces);
  const uncovered = testFiles.filter((f) => !Object.keys(testsByWorkspace).some((ws) => f.startsWith(`${ws}/`) || f === ws));
  if (uncovered.length) console.log("uncovered test files:", uncovered.length);
}

main();
