#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  canonicalizeJson,
  goldensDir,
  parityDir,
  readJson,
  readText,
  repoRoot,
  sha256,
} from "./lib/common.mjs";
import {
  STRIPPED_CONTRACT_SCHEMAS,
  STRIPPED_FEATURES,
  STRIPPED_FIELDS_BY_SCHEMA,
  STRIPPED_MIGRATIONS,
  STRIPPED_RPC_METHODS,
  STRIPPED_STATUS,
  STRIPPED_TABLES,
  STRIPPED_TEST_FILES,
  TELEMETRY_RULE,
  isStrippedSchema,
  isStrippedTestFile,
} from "./lib/telemetry-strip.mjs";
import {
  ANDROID_WAIVER_FEATURE_IDS,
  ANDROID_WAIVER_ID,
  ANDROID_WAIVER_NOTE,
  ANDROID_WAIVER_OWNER,
  ANDROID_WAIVER_REASON,
  WAIVED_STATUS,
  isAndroidTestEntry,
} from "./lib/android-waiver.mjs";

const failures = [];
let checks = 0;

function check(condition, message) {
  checks += 1;
  if (!condition) failures.push(message);
}

function eq(actual, expected, message) {
  check(actual === expected, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

function filePath(rel) {
  return path.join(repoRoot, rel);
}

function goldenPath(rel) {
  return path.join(goldensDir, rel);
}

function exists(rel) {
  return fs.existsSync(filePath(rel));
}

function readGolden(rel) {
  const full = goldenPath(rel);
  check(fs.existsSync(full), `missing golden parity/goldens/${rel}`);
  if (!fs.existsSync(full)) return null;
  const text = fs.readFileSync(full, "utf8");
  try {
    return JSON.parse(text);
  } catch (error) {
    failures.push(`invalid JSON in parity/goldens/${rel}: ${error.message}`);
    return null;
  }
}

function walkForbiddenKeys(value, forbidden, prefix = "", hits = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => walkForbiddenKeys(item, forbidden, `${prefix}[${index}]`, hits));
    return hits;
  }
  if (!value || typeof value !== "object") return hits;
  for (const [key, child] of Object.entries(value)) {
    const at = prefix ? `${prefix}.${key}` : key;
    if (forbidden.includes(key)) hits.push(at);
    walkForbiddenKeys(child, forbidden, at, hits);
  }
  return hits;
}

const FORBIDDEN_FIXTURE_KEYS = [
  "agentFeedback",
  "telemetryTier",
  "telemetryTierUpdatedAt",
  "observability",
  "otlpTracesUrl",
  "otlpMetricsUrl",
  "otlpLogsUrl",
  "otlpEndpointCheck",
  "telemetryTiers",
  "relayTracingAllowed",
  "desktopTelemetryFd",
  "desktopTelemetryControlFd",
  "T3CODE_TELEMETRY_ENABLED",
  "T3CODE_TELEMETRY_TIER",
  "DO_NOT_TRACK",
];

function verifyL1() {
  // --- ws-methods.json ---
  const ws = readGolden("L1-contracts/ws-methods.json");
  if (ws) {
    const entries = [...ws.wsMethods.entries, ...ws.orchestrationV2Methods.entries];
    eq(ws.counts.wsMethods, ws.wsMethods.entries.length, "ws-methods counts.wsMethods");
    eq(ws.counts.orchestrationV2Methods, ws.orchestrationV2Methods.entries.length, "ws-methods counts.orchestrationV2Methods");
    eq(ws.counts.rpcGroupRequests, entries.length, "ws-methods counts.rpcGroupRequests");
    eq(ws.counts.streamingRpcCount, entries.filter((e) => e.stream).length, "ws-methods streaming count");
    eq(ws.counts.orchestrationV2RpcSchemaEntries, ws.orchestrationV2Methods.rpcSchemas.length, "ws-methods rpcSchemas count");
    const stripped = entries.filter((e) => e.status === STRIPPED_STATUS);
    eq(ws.counts.strippedMethods, stripped.length, "ws-methods stripped count");
    eq(ws.counts.parityMethods, entries.length - stripped.length, "ws-methods parity count");
    for (const method of Object.keys(STRIPPED_RPC_METHODS)) {
      const entry = entries.find((e) => e.method === method);
      check(Boolean(entry), `ws-methods missing stripped method ${method}`);
      if (entry) eq(entry.status, STRIPPED_STATUS, `ws-methods ${method} status`);
    }
    for (const entry of entries) {
      if (entry.status === STRIPPED_STATUS) {
        check(entry.method in STRIPPED_RPC_METHODS, `ws-methods unexpected stripped method ${entry.method}`);
      }
    }
    for (const entry of entries) {
      if (/setTelemetryTier|checkOtlpEndpoint|reportClientError|agentFeedback\./i.test(entry.method)) {
        eq(entry.status, STRIPPED_STATUS, `ws-methods telemetry method ${entry.method} must be stripped`);
      }
    }
    const providerFeedback = entries.find((e) => e.method === "provider.uploadFeedback");
    check(Boolean(providerFeedback), "ws-methods provider.uploadFeedback missing");
    if (providerFeedback) {
      check(providerFeedback.status !== STRIPPED_STATUS, "provider.uploadFeedback stays (provider feature, not T3 telemetry)");
    }
    check(Boolean(ws.telemetryStripping?.rule), "ws-methods telemetryStripping block missing");
  }

  // --- schema-catalog.json ---
  const schemas = readGolden("L1-contracts/schema-catalog.json");
  if (schemas) {
    eq(schemas.counts.exportedSchemas, schemas.schemas.length, "schema-catalog exportedSchemas");
    const stripped = schemas.schemas.filter((s) => s.status === STRIPPED_STATUS);
    eq(schemas.counts.strippedSchemas, stripped.length, "schema-catalog strippedSchemas");
    eq(schemas.counts.paritySchemas, schemas.schemas.length - stripped.length, "schema-catalog paritySchemas");
    const expectedStripped = new Set(Object.values(STRIPPED_CONTRACT_SCHEMAS).flat());
    for (const name of expectedStripped) {
      const entry = schemas.schemas.find((s) => s.name === name);
      check(Boolean(entry), `schema-catalog missing stripped schema ${name}`);
      if (entry) eq(entry.status, STRIPPED_STATUS, `schema-catalog ${name} status`);
    }
    for (const entry of stripped) {
      check(expectedStripped.has(entry.name), `schema-catalog unexpected stripped schema ${entry.name}`);
      check(Boolean(entry.strippedReason), `schema-catalog ${entry.name} missing strippedReason`);
    }
    const mixed = schemas.schemas.filter((s) => s.strippedFields?.length > 0);
    eq(schemas.counts.mixedSchemasWithStrippedFields, mixed.length, "schema-catalog mixed count");
    for (const [name, fields] of Object.entries(STRIPPED_FIELDS_BY_SCHEMA)) {
      const entry = schemas.schemas.find((s) => s.name === name);
      check(Boolean(entry), `schema-catalog missing mixed schema ${name}`);
      if (entry) {
        for (const field of fields) {
          check((entry.strippedFields ?? []).includes(field), `schema-catalog ${name} missing strippedFields ${field}`);
        }
      }
    }
    for (const entry of mixed) {
      check(entry.status !== STRIPPED_STATUS, `schema-catalog ${entry.name} both stripped and mixed`);
    }
    const agentFeedbackEntries = schemas.schemas.filter((s) => s.file === "agentFeedback.ts");
    check(agentFeedbackEntries.length > 0, "schema-catalog agentFeedback.ts entries missing");
    for (const entry of agentFeedbackEntries) {
      eq(entry.status, STRIPPED_STATUS, `schema-catalog agentFeedback.ts:${entry.name} status`);
    }
    check(Boolean(schemas.telemetryStripping?.rule), "schema-catalog telemetryStripping block missing");
  }

  // --- orchestration-v2 catalog + JSON schemas ---
  const orch = readGolden("L1-contracts/orchestration-v2-catalog.json");
  const orchSchemas = readGolden("L1-contracts/orchestration-v2-json-schemas.json");
  if (orch) {
    eq(orch.counts.publicCommands, orch.commands.variants.length, "orchestration counts.publicCommands");
    eq(orch.counts.publicCommandTypes, orch.commands.types.length, "orchestration counts.publicCommandTypes");
    eq(orch.counts.internalCommandTypes, orch.commands.internalTypes.length, "orchestration counts.internalCommandTypes");
    eq(orch.counts.domainEventVariants, orch.events.variants.length, "orchestration counts.domainEventVariants");
    eq(orch.counts.domainEventTypes, orch.events.types.length, "orchestration counts.domainEventTypes");
    eq(orch.counts.jsonEventTypes, orch.events.jsonTypes.length, "orchestration counts.jsonEventTypes");
    eq(orch.counts.projectionFields, orch.projection.fields.length, "orchestration counts.projectionFields");
    eq(orch.counts.orchestrationV2Exports, orch.exports.orchestrationV2.length, "orchestration counts.orchestrationV2Exports");
    eq(orch.counts.relatedExports, orch.exports.related.length, "orchestration counts.relatedExports");
    eq(orch.counts.keyJsonSchemas, orch.jsonSchemas.names.length, "orchestration counts.keyJsonSchemas");
    for (const entry of [...orch.exports.orchestrationV2, ...orch.exports.related]) {
      check(!isStrippedSchema(entry.name), `orchestration catalog contains stripped schema export ${entry.name}`);
    }
    check(Boolean(orch.exports.related.some((e) => e.file === "applicationEvent.ts")), "applicationEvent.ts (core project events) stays in orchestration catalog");
  }
  if (orch && orchSchemas) {
    eq(Object.keys(orchSchemas.schemas).length, orch.jsonSchemas.names.length, "orchestration JSON schema count");
    for (const name of orch.jsonSchemas.names) {
      const doc = orchSchemas.schemas[name];
      check(Boolean(doc), `orchestration JSON schema missing ${name}`);
      if (doc) {
        const bytes = Buffer.byteLength(canonicalizeJson(doc));
        eq(bytes, orch.jsonSchemas.bytes[name], `orchestration JSON schema bytes ${name}`);
      }
    }
  }

  // --- canonical-json-fixtures.json ---
  const valid = readGolden("L1-contracts/canonical-json-fixtures.json");
  if (valid) {
    eq(valid.counts.validCases, valid.cases.length, "canonical fixtures validCases");
    eq(valid.counts.roundtripCases, valid.cases.filter((c) => c.mode === "roundtrip").length, "canonical fixtures roundtripCases");
    eq(valid.counts.encodeCases, valid.cases.filter((c) => c.mode === "encode").length, "canonical fixtures encodeCases");
    eq(valid.counts.decodeCases, valid.cases.filter((c) => c.mode === "decode").length, "canonical fixtures decodeCases");
    eq(
      valid.counts.roundtripCases + valid.counts.encodeCases + valid.counts.decodeCases,
      valid.cases.length,
      "canonical fixtures mode sum",
    );
    eq(valid.counts.functionVectors, valid.functionVectors.length, "canonical fixtures functionVectors");
    eq(valid.counts.casesWithStrippedPaths, valid.cases.filter((c) => c.strippedPaths?.length > 0).length, "canonical fixtures casesWithStrippedPaths");
    eq(valid.counts.skippedStrippedFixtures, 0, "canonical fixtures skippedStrippedFixtures");
    check(valid.telemetryStripping?.note?.includes("strippedPaths"), "canonical fixtures telemetryStripping note");
    const strippedPathIds = valid.cases.filter((c) => c.strippedPaths?.length > 0).map((c) => c.id);
    for (const id of [
      "settings.ServerSettings.empty-defaults",
      "settings.ClientSettingsSchema.confirmQuit-legacy-true",
    ]) {
      check(strippedPathIds.includes(id), `canonical fixture ${id} should record strippedPaths`);
    }
    for (const c of valid.cases) {
      check(!isStrippedSchema(c.schema), `canonical fixture ${c.id} targets stripped schema ${c.schema}`);
      const target = c.mode === "decode" ? c.expectedDecoded : c.expectedEncoded;
      check(c.canonicalJson === canonicalizeJson(target), `canonical fixture ${c.id} canonicalJson mismatch`);
      eq(c.canonicalSha256, sha256(c.canonicalJson), `canonical fixture ${c.id} canonicalSha256`);
      check(
        typeof c.canonicalJsonDigest === "string" && /^[0-9a-f]{16}$/.test(c.canonicalJsonDigest),
        `canonical fixture ${c.id} canonicalJsonDigest`,
      );
      const hits = [
        ...walkForbiddenKeys(c.decodeInput ?? c.encodeInput ?? {}, FORBIDDEN_FIXTURE_KEYS),
        ...walkForbiddenKeys(target ?? {}, FORBIDDEN_FIXTURE_KEYS),
        ...walkForbiddenKeys(JSON.parse(c.canonicalJson), FORBIDDEN_FIXTURE_KEYS),
      ];
      check(hits.length === 0, `canonical fixture ${c.id} leaks stripped telemetry keys: ${hits.join(", ")}`);
      if (c.strippedPaths?.length > 0) {
        check(Boolean(c.tsExpectedEncodedSha256), `canonical fixture ${c.id} missing tsExpectedEncodedSha256`);
        for (const dotted of c.strippedPaths) {
          check(!walkForbiddenKeys(target, [dotted.split(".").at(-1)]).length, `canonical fixture ${c.id} still contains stripped path ${dotted}`);
        }
      }
    }
    for (const v of valid.functionVectors) {
      check(typeof v.id === "string" && typeof v.fn === "string" && "expected" in v, `function vector malformed ${v.id}`);
    }
  }

  // --- invalid-input-fixtures.json ---
  const invalid = readGolden("L1-contracts/invalid-input-fixtures.json");
  if (invalid) {
    eq(invalid.counts.invalidCases, invalid.cases.length, "invalid fixtures invalidCases");
    eq(invalid.counts.skippedStrippedFixtures, 0, "invalid fixtures skippedStrippedFixtures");
    for (const c of invalid.cases) {
      check(!isStrippedSchema(c.schema), `invalid fixture ${c.id} targets stripped schema ${c.schema}`);
      const hits = walkForbiddenKeys(c.decodeInput ?? {}, FORBIDDEN_FIXTURE_KEYS);
      check(hits.length === 0, `invalid fixture ${c.id} leaks stripped telemetry keys: ${hits.join(", ")}`);
    }
  }
}

function verifyL2() {
  const catalog = readGolden("L2-fixtures/catalog.json");
  if (catalog) {
    eq(catalog.counts.replaySuites, catalog.replaySuites.length, "L2 replaySuites");
    eq(catalog.counts.replayFixtures, catalog.replayRegistry.length, "L2 replayFixtures");
    eq(catalog.counts.replayVariants, catalog.replayRegistry.reduce((n, f) => n + f.providers.length, 0), "L2 replayVariants");
    eq(catalog.counts.fixtureDirectories, catalog.fixtureDirectories.length, "L2 fixtureDirectories");
    eq(catalog.counts.transcripts, catalog.transcripts.length, "L2 transcripts");
    eq(catalog.counts.serverStories, catalog.serverStories.length, "L2 serverStories");
    eq(catalog.counts.clientStories, catalog.clientStories.length, "L2 clientStories");
    eq(catalog.counts.excludedStrippedTests, 0, "L2 excludedStrippedTests");
    check(Boolean(catalog.telemetryStripping?.rule), "L2 catalog telemetryStripping block missing");
    for (const s of catalog.replaySuites) check(!isStrippedTestFile(s.file), `L2 replay suite stripped: ${s.file}`);
    for (const s of catalog.serverStories) check(!isStrippedTestFile(s.file), `L2 server story stripped: ${s.file}`);
    for (const s of catalog.clientStories) check(!isStrippedTestFile(s.file), `L2 client story stripped: ${s.file}`);
  }

  const fp = readGolden("L2-fixtures/replay-fingerprints.json");
  if (fp) {
    eq(fp.counts.variants, fp.variants.length, "L2 fingerprints variants");
    eq(fp.counts.fixtures, new Set(fp.variants.map((v) => v.fixture)).size, "L2 fingerprints fixtures");
    eq(fp.counts.fullGoldens, fp.goldenFiles.length, "L2 fingerprints fullGoldens");
    eq(fp.counts.eventGoldens, fp.goldenFiles.filter((g) => g.includesDomainEvents).length, "L2 fingerprints eventGoldens");
    const driverSum = Object.values(fp.counts.driverVariants ?? {}).reduce((a, b) => a + b, 0);
    eq(driverSum, fp.counts.variants, "L2 fingerprints driverVariants sum");
    const goldenNames = new Set();
    for (const g of fp.goldenFiles) {
      goldenNames.add(g.file);
      const full = goldenPath(`L2-fixtures/replay-goldens/${g.file}`);
      check(fs.existsSync(full), `L2 replay golden missing ${g.file}`);
      if (fs.existsSync(full)) {
        const buf = fs.readFileSync(full);
        eq(buf.length, g.bytes, `L2 replay golden bytes ${g.file}`);
        eq(sha256(buf), g.sha256, `L2 replay golden sha256 ${g.file}`);
      }
      check(fp.variants.some((v) => v.fixture === g.fixture && v.driver === g.driver), `L2 golden ${g.file} has no matching variant`);
    }
    const dir = goldenPath("L2-fixtures/replay-goldens");
    if (fs.existsSync(dir)) {
      const onDisk = fs.readdirSync(dir).sort();
      eq(onDisk.length, goldenNames.size, "L2 replay-goldens file count");
      for (const f of onDisk) check(goldenNames.has(f), `L2 replay-goldens unexpected file ${f}`);
    } else {
      failures.push("missing directory parity/goldens/L2-fixtures/replay-goldens");
    }
  }

  const run = readGolden("L2-fixtures/ts-run-report.json");
  if (run) {
    eq(run.summary.files, run.suites.length, "L2 run report files");
    eq(run.summary.failed, 0, "L2 run report failed");
    eq(run.summary.passed, run.summary.tests, "L2 run report passed===tests");
    eq(run.summary.tests, run.suites.reduce((n, s) => n + s.counts.total, 0), "L2 run report tests sum");
    eq(run.summary.passed, run.suites.reduce((n, s) => n + s.counts.passed, 0), "L2 run report passed sum");
    eq(run.summary.failed, run.suites.reduce((n, s) => n + s.counts.failed, 0), "L2 run report failed sum");
    for (const suite of run.suites) {
      check(exists(suite.file), `L2 run report suite file missing: ${suite.file}`);
      check(!isStrippedTestFile(suite.file), `L2 run report includes stripped test file: ${suite.file}`);
      eq(suite.counts.total, suite.tests.length, `L2 run report suite total ${suite.file}`);
      eq(suite.counts.passed, suite.tests.filter((t) => t.status === "passed").length, `L2 run report suite passed ${suite.file}`);
      eq(suite.counts.failed, suite.tests.filter((t) => t.status === "failed").length, `L2 run report suite failed ${suite.file}`);
    }
    const byKindSum = Object.values(run.summary.byKind ?? {}).reduce((n, k) => n + k.tests, 0);
    eq(byKindSum, run.summary.tests, "L2 run report byKind tests sum");
  }
}

function verifyL5() {
  const migrations = readGolden("L5-persistence/migrations.json");
  if (migrations) {
    eq(migrations.counts.manifestEntries, migrations.migrations.length, "L5 migrations manifestEntries");
    eq(migrations.counts.head, 192, "L5 migrations head");
    eq(migrations.head, 192, "L5 migrations head field");
    eq(migrations.counts.appliedAtHead, migrations.appliedAtHead.length, "L5 migrations appliedAtHead");
    eq(migrations.counts.filesOnDisk, migrations.filesOnDisk.length, "L5 migrations filesOnDisk");
    eq(migrations.counts.v2Entries, migrations.migrations.filter((m) => m.id >= 55).length, "L5 migrations v2Entries");
    const stripped = migrations.migrations.filter((m) => m.status === STRIPPED_STATUS);
    eq(migrations.counts.strippedMigrations, stripped.length, "L5 migrations strippedMigrations");
    eq(migrations.counts.parityMigrations, migrations.migrations.length - stripped.length, "L5 migrations parityMigrations");
    for (const id of Object.keys(STRIPPED_MIGRATIONS).map(Number)) {
      const entry = migrations.migrations.find((m) => m.id === id);
      check(Boolean(entry), `L5 migrations missing stripped migration ${id}`);
      if (entry) eq(entry.status, STRIPPED_STATUS, `L5 migration ${id} status`);
    }
    for (const entry of stripped) {
      check(Number(entry.id) in STRIPPED_MIGRATIONS, `L5 unexpected stripped migration ${entry.id}`);
    }
    eq(migrations.coverage.manifestWithoutFile.length, 0, "L5 migrations manifestWithoutFile");
    eq(migrations.coverage.fileWithoutManifest.length, 0, "L5 migrations fileWithoutManifest");
    for (const m of migrations.migrations) {
      check(m.exists, `L5 migration file missing ${m.file}`);
      check(exists(m.file), `L5 migration path missing ${m.file}`);
    }
    const appliedIds = migrations.appliedAtHead.map((r) => r.id);
    const manifestIds = migrations.migrations.map((m) => m.id);
    eq(appliedIds.join(","), manifestIds.join(","), "L5 appliedAtHead matches manifest");
    check(Boolean(migrations.telemetryStripping?.rule), "L5 migrations telemetryStripping missing");
  }

  const head = readGolden("L5-persistence/schema-head.json");
  if (head) {
    const tables = Object.keys(head.schema.tables);
    eq(head.counts.tables, tables.length, "L5 schema tables");
    eq(head.counts.columns, Object.values(head.schema.tables).reduce((n, t) => n + t.columns.length, 0), "L5 schema columns");
    eq(head.counts.explicitIndexes, head.schema.indexes.length, "L5 schema explicitIndexes");
    eq(head.counts.triggers, head.schema.triggers.length, "L5 schema triggers");
    eq(head.counts.views, head.schema.views.length, "L5 schema views");
    eq(head.counts.strippedTables, Object.keys(STRIPPED_TABLES).length, "L5 schema strippedTables");
    eq(head.counts.parityTables, tables.length - Object.keys(STRIPPED_TABLES).length, "L5 schema parityTables");
    for (const table of Object.keys(STRIPPED_TABLES)) {
      check(table in head.schema.tables, `L5 stripped table ${table} missing from schema`);
      check(head.telemetryStripping?.strippedTables?.[table], `L5 telemetryStripping missing table ${table}`);
    }
    check(Boolean(head.telemetryStripping?.rule), "L5 schema telemetryStripping missing");
  }

  const headSql = readText("parity/goldens/L5-persistence/schema-head.sql");
  check(headSql.includes("agent_feedback"), "L5 schema-head.sql missing agent_feedback table");
  check(headSql.includes("NOTE: telemetry/agent-feedback is stripped"), "L5 schema-head.sql missing telemetry strip note");
  for (const file of ["schema-v1-at-54.sql", "schema-v1-at-52.sql"]) {
    const text = readText(`parity/goldens/L5-persistence/${file}`);
    check(text.includes("CREATE TABLE"), `L5 ${file} missing CREATE TABLE`);
  }

  const fixtures = readGolden("L5-persistence/fixtures.json");
  if (fixtures) {
    eq(fixtures.counts.inRepoDatabaseFixtures, fixtures.inRepoDatabaseFixtures.length, "L5 fixtures inRepoDatabaseFixtures");
    eq(fixtures.counts.persistenceTestFiles, fixtures.persistenceTests.length, "L5 fixtures persistenceTestFiles");
    eq(fixtures.counts.strippedPersistenceTestFiles, 0, "L5 fixtures strippedPersistenceTestFiles");
    eq(fixtures.counts.parityPersistenceTestFiles, fixtures.persistenceTests.length, "L5 fixtures parityPersistenceTestFiles");
    eq(fixtures.counts.inRepoSqlFiles, fixtures.relayPostgresMigrations.length + fixtures.otherSqlFiles.length, "L5 fixtures inRepoSqlFiles");
    for (const t of fixtures.persistenceTests) {
      check(exists(t.file), `L5 persistence test missing ${t.file}`);
      check(!isStrippedTestFile(t.file), `L5 persistence test stripped ${t.file}`);
      check(t.status !== STRIPPED_STATUS, `L5 persistence test unexpectedly stripped ${t.file}`);
    }
    for (const f of fixtures.relayPostgresMigrations) {
      check(f.startsWith("infra/relay/"), `L5 relay migration path unexpected ${f}`);
      check(exists(f), `L5 relay migration missing ${f}`);
    }
    for (const f of fixtures.otherSqlFiles) check(exists(f), `L5 other SQL file missing ${f}`);
    check(fixtures.inRepoDatabaseFixtures.length > 0, "L5 in-repo database fixture missing");
    for (const db of fixtures.inRepoDatabaseFixtures) {
      check(exists(db.path), `L5 in-repo DB missing ${db.path}`);
      if (exists(db.path)) {
        const buf = fs.readFileSync(filePath(db.path));
        eq(buf.length, db.bytes, `L5 in-repo DB bytes ${db.path}`);
        eq(sha256(buf), db.sha256, `L5 in-repo DB sha256 ${db.path}`);
      }
      check(Boolean(db.migrationHead), `L5 in-repo DB migrationHead missing ${db.path}`);
      const dump = goldenPath(db.schemaDump);
      check(fs.existsSync(dump), `L5 in-repo DB dump missing ${db.schemaDump}`);
      if (fs.existsSync(dump)) eq(fs.statSync(dump).size, db.schemaDumpBytes, `L5 in-repo DB dump bytes ${db.schemaDump}`);
    }
    check(Boolean(fixtures.telemetryStripping?.rule), "L5 fixtures telemetryStripping missing");
  }

  const run = readGolden("L5-persistence/ts-run-report.json");
  if (run) {
    eq(run.summary.files, run.suites.length, "L5 run report files");
    eq(run.summary.failed, 0, "L5 run report failed");
    eq(run.summary.passed, run.summary.tests, "L5 run report passed===tests");
    eq(run.summary.tests, run.suites.reduce((n, s) => n + s.counts.total, 0), "L5 run report tests sum");
    for (const suite of run.suites) {
      check(exists(suite.file), `L5 run report suite file missing: ${suite.file}`);
      check(!isStrippedTestFile(suite.file), `L5 run report includes stripped test file: ${suite.file}`);
      eq(suite.counts.total, suite.tests.length, `L5 run report suite total ${suite.file}`);
    }
  }
}

function verifyLedger() {
  const ledger = readJson("parity/ledger.json");
  eq(ledger.schemaVersion, 1, "ledger schemaVersion");
  eq(ledger.statusValues[STRIPPED_STATUS] !== undefined, true, "ledger statusValues.stripped missing");
  eq(ledger.statusValues[WAIVED_STATUS] !== undefined, true, "ledger statusValues.waived missing");
  eq(ledger.features.length, ledger.summary.features.total, "ledger features length");
  const waivedFeatures = ledger.features.filter((f) => f.status === WAIVED_STATUS);
  eq(
    ledger.summary.features.parityTotal + ledger.summary.features.stripped + (ledger.summary.features.waived ?? 0),
    ledger.features.length,
    "ledger feature parity+stripped+waived",
  );
  eq(ledger.summary.features.waived, waivedFeatures.length, "ledger waived feature count");
  const strippedFeatures = ledger.features.filter((f) => f.status === STRIPPED_STATUS);
  eq(ledger.summary.features.stripped, strippedFeatures.length, "ledger stripped feature count");
  eq(ledger.summary.features.byStatus[STRIPPED_STATUS], strippedFeatures.length, "ledger features byStatus stripped");
  for (const id of Object.keys(STRIPPED_FEATURES)) {
    const f = ledger.features.find((x) => x.id === id);
    check(Boolean(f), `ledger missing stripped feature ${id}`);
    if (f) {
      eq(f.status, STRIPPED_STATUS, `ledger feature ${id} status`);
      check(Boolean(f.strippedReason), `ledger feature ${id} missing strippedReason`);
    }
  }
  for (const f of strippedFeatures) check(f.id in STRIPPED_FEATURES, `ledger unexpected stripped feature ${f.id}`);
  const diag = ledger.features.find((f) => f.id === "F-SETTINGS-06");
  check(Boolean(diag), "ledger missing F-SETTINGS-06");
  if (diag) {
    check(diag.status !== STRIPPED_STATUS, "F-SETTINGS-06 local diagnostics stays unported");
    check(Boolean(diag.note), "F-SETTINGS-06 missing local-diagnostics note");
  }
  for (const id of ANDROID_WAIVER_FEATURE_IDS) {
    const f = ledger.features.find((x) => x.id === id);
    check(Boolean(f), `ledger missing Android-waived feature ${id}`);
    if (f) {
      check(f.status !== STRIPPED_STATUS && f.status !== WAIVED_STATUS, `ledger feature ${id} stays unported (iOS in scope)`);
      eq(f.androidWaiver, ANDROID_WAIVER_ID, `ledger feature ${id} androidWaiver`);
      check(Array.isArray(f.waivedSourceAreas) && f.waivedSourceAreas.length > 0, `ledger feature ${id} waivedSourceAreas`);
      check(typeof f.note === "string" && f.note.includes(ANDROID_WAIVER_NOTE), `ledger feature ${id} note mentions Android waiver`);
    }
  }

  // --- Android waiver record ---
  check(Array.isArray(ledger.waivers) && ledger.waivers.length > 0, "ledger waivers array missing");
  const androidWaiver = (ledger.waivers ?? []).find((w) => w.id === ANDROID_WAIVER_ID);
  check(Boolean(androidWaiver), `ledger missing Android waiver ${ANDROID_WAIVER_ID}`);
  if (androidWaiver) {
    eq(androidWaiver.status, "approved", "Android waiver status");
    eq(androidWaiver.owner, ANDROID_WAIVER_OWNER, "Android waiver owner");
    eq(androidWaiver.reason, ANDROID_WAIVER_REASON, "Android waiver reason");
    eq(androidWaiver.note, ANDROID_WAIVER_NOTE, "Android waiver note");
    check(/^\d{4}-\d{2}-\d{2}$/.test(androidWaiver.reviewDate ?? ""), "Android waiver reviewDate");
    check(Array.isArray(androidWaiver.appliesTo?.sourceAreas) && androidWaiver.appliesTo.sourceAreas.length > 0, "Android waiver sourceAreas");
    check(Array.isArray(androidWaiver.appliesTo?.buildSteps) && androidWaiver.appliesTo.buildSteps.length > 0, "Android waiver buildSteps");
    check(
      Array.isArray(androidWaiver.appliesTo?.mobileE2EAndroidScenarios) &&
        androidWaiver.appliesTo.mobileE2EAndroidScenarios.length > 0,
      "Android waiver mobileE2EAndroidScenarios",
    );
  }

  const allTests = [];
  let strippedTests = 0;
  let waivedTests = 0;
  for (const [ws, entries] of Object.entries(ledger.tests)) {
    for (const entry of entries) {
      const full = ws === entry.path || ws.endsWith("/") ? entry.path : `${ws}/${entry.path}`;
      check(!full.startsWith("parity/"), `ledger must not include parity corpus file ${full}`);
      allTests.push({ ws, entry, full });
      if (entry.status === STRIPPED_STATUS) strippedTests += 1;
      if (entry.status === STRIPPED_STATUS) {
        eq(entry.strippedReason !== undefined, true, `ledger stripped test missing reason ${full}`);
      }
      if (entry.status === WAIVED_STATUS) {
        waivedTests += 1;
        eq(entry.waiver, ANDROID_WAIVER_ID, `ledger waived test waiver id ${full}`);
        eq(entry.note, ANDROID_WAIVER_NOTE, `ledger waived test note ${full}`);
        check(isAndroidTestEntry(full, entry.kind), `ledger unexpected waived test file ${full}`);
      } else {
        check(entry.waiver === undefined, `ledger non-waived test has waiver id ${full}`);
      }
    }
  }
  eq(allTests.length, ledger.summary.tests.totalEntries, "ledger total test entries");
  eq(strippedTests, ledger.summary.tests.strippedEntries, "ledger stripped test entries");
  eq(waivedTests, ledger.summary.tests.waivedEntries, "ledger waived test entries");
  eq(
    ledger.summary.tests.parityEntries + ledger.summary.tests.strippedEntries + ledger.summary.tests.waivedEntries,
    ledger.summary.tests.totalEntries,
    "ledger parity+stripped+waived entries",
  );
  eq(ledger.summary.tests.byStatus[STRIPPED_STATUS], strippedTests, "ledger tests byStatus stripped");
  eq(ledger.summary.tests.byStatus[WAIVED_STATUS], waivedTests, "ledger tests byStatus waived");
  eq(ledger.summary.tests.byStatus.unported, ledger.summary.tests.parityEntries, "ledger tests byStatus unported");
  const strippedFullPaths = new Set(
    allTests.filter((t) => t.entry.status === STRIPPED_STATUS).map((t) => t.full),
  );
  for (const file of STRIPPED_TEST_FILES) {
    check(strippedFullPaths.has(file), `ledger missing stripped test file ${file}`);
  }
  for (const full of strippedFullPaths) {
    check(isStrippedTestFile(full), `ledger unexpected stripped test file ${full}`);
  }
  const waivedFullPaths = new Set(
    allTests.filter((t) => t.entry.status === WAIVED_STATUS).map((t) => t.full),
  );
  const expectedAndroidWaived = allTests.filter((t) => isAndroidTestEntry(t.full, t.entry.kind));
  eq(waivedTests, expectedAndroidWaived.length, "ledger waived entries match Android-only entries");
  for (const t of expectedAndroidWaived) {
    check(waivedFullPaths.has(t.full), `ledger Android entry not waived: ${t.full}`);
  }
  // iOS stays in scope: mobile iOS scenarios/tests must remain unported.
  for (const file of [
    "scripts/scenarios/mobile-opens-a-seeded-thread.e2e.ts",
    "scripts/scenarios/mobile-checkout-failure-details-on-open.e2e.ts",
    "scripts/scenarios/mobile-usage-cost-follows-app-language.e2e.ts",
    "apps/mobile/src/components/ComposerEditor.ios.test.tsx",
    "apps/mobile/src/native/voiceTranscription.ios.test.ts",
  ]) {
    const entry = allTests.find((t) => t.full === file);
    check(Boolean(entry), `ledger missing iOS in-scope test ${file}`);
    if (entry) eq(entry.entry.status, "unported", `iOS test stays in scope ${file}`);
  }
  if (androidWaiver) {
    const listed = androidWaiver.appliesTo?.testFiles ?? [];
    eq(listed.length, waivedTests, "Android waiver testFiles count");
    eq([...listed].sort().join("\n"), [...waivedFullPaths].sort().join("\n"), "Android waiver testFiles match waived entries");
    eq(androidWaiver.appliesTo?.kotlinTestFiles, 20, "Android waiver kotlinTestFiles");
    eq(androidWaiver.appliesTo?.kotlinTestAnnotations, 120, "Android waiver kotlinTestAnnotations");
    eq(androidWaiver.appliesTo?.androidTestFiles, 3, "Android waiver androidTestFiles");
  }
  const waivedByKind = {};
  const waivedByLayer = {};
  const parityByKind = {};
  const parityByLayer = {};
  for (const t of allTests) {
    if (t.entry.status === WAIVED_STATUS) {
      waivedByKind[t.entry.kind] = (waivedByKind[t.entry.kind] ?? 0) + 1;
      for (const layer of t.entry.layers) waivedByLayer[layer] = (waivedByLayer[layer] ?? 0) + 1;
    }
    if (t.entry.status === "unported") {
      parityByKind[t.entry.kind] = (parityByKind[t.entry.kind] ?? 0) + 1;
      for (const layer of t.entry.layers) parityByLayer[layer] = (parityByLayer[layer] ?? 0) + 1;
    }
  }
  const sortKeys = (obj) => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));
  eq(JSON.stringify(sortKeys(ledger.summary.tests.waivedByKind ?? {})), JSON.stringify(sortKeys(waivedByKind)), "ledger tests waivedByKind");
  eq(JSON.stringify(sortKeys(ledger.summary.tests.waivedByLayer ?? {})), JSON.stringify(sortKeys(waivedByLayer)), "ledger tests waivedByLayer");
  eq(JSON.stringify(sortKeys(ledger.summary.tests.byKind ?? {})), JSON.stringify(sortKeys(parityByKind)), "ledger tests byKind parity");
  eq(JSON.stringify(sortKeys(ledger.summary.tests.byLayer ?? {})), JSON.stringify(sortKeys(parityByLayer)), "ledger tests byLayer parity");
  const byKindSum = Object.values(ledger.summary.tests.byKind ?? {}).reduce((a, b) => a + b, 0);
  eq(byKindSum, ledger.summary.tests.parityEntries, "ledger tests byKind parity sum");
  eq(ledger.summary.tests.waivedKotlinTestFiles, waivedByKind["native-kotlin"] ?? 0, "ledger waivedKotlinTestFiles");
  eq(ledger.summary.tests.waivedKotlinTestAnnotations, 120, "ledger waivedKotlinTestAnnotations");
  eq(ledger.summary.tests.waivedAndroidTestFiles, 3, "ledger waivedAndroidTestFiles");
  eq(ledger.summary.waivers?.total, (ledger.waivers ?? []).length, "ledger summary.waivers total");
  eq(ledger.summary.waivers?.waivedTestEntries, waivedTests, "ledger summary.waivers waivedTestEntries");
  check((ledger.summary.waivers?.ids ?? []).includes(ANDROID_WAIVER_ID), "ledger summary.waivers ids");
  const wsDiscoveredSum = Object.values(ledger.workspaces).reduce((n, w) => n + w.discovered.files, 0);
  eq(wsDiscoveredSum, ledger.summary.tests.totalEntries, "ledger workspace discovered files sum");
  const wsStrippedSum = Object.values(ledger.workspaces).reduce((n, w) => n + (w.discovered.strippedFiles ?? 0), 0);
  eq(wsStrippedSum, strippedTests, "ledger workspace strippedFiles sum");
  const wsWaivedSum = Object.values(ledger.workspaces).reduce((n, w) => n + (w.discovered.waivedFiles ?? 0), 0);
  eq(wsWaivedSum, waivedTests, "ledger workspace waivedFiles sum");
  for (const [ws, w] of Object.entries(ledger.workspaces)) {
    const wsWaived = allTests.filter((t) => t.ws === ws && t.entry.status === WAIVED_STATUS).length;
    eq(w.discovered.waivedFiles ?? 0, wsWaived, `ledger workspace ${ws} waivedFiles`);
  }
  for (const ws of ["apps/mobile", "apps/mobile-nitro"]) {
    const aw = ledger.workspaces[ws]?.androidWaiver;
    check(Boolean(aw), `ledger workspace ${ws} androidWaiver missing`);
    if (aw) {
      eq(aw.id, ANDROID_WAIVER_ID, `ledger workspace ${ws} androidWaiver id`);
      eq(aw.note, ANDROID_WAIVER_NOTE, `ledger workspace ${ws} androidWaiver note`);
      eq(aw.waivedFiles, ledger.workspaces[ws].discovered.waivedFiles, `ledger workspace ${ws} androidWaiver waivedFiles`);
      check(Array.isArray(aw.waivedBuildSteps) && aw.waivedBuildSteps.length > 0, `ledger workspace ${ws} androidWaiver waivedBuildSteps`);
    }
  }
  check(Boolean(ledger.telemetryStripping?.rule), "ledger telemetryStripping block missing");
  eq(ledger.telemetryStripping.rule, TELEMETRY_RULE, "ledger telemetryStripping rule");
  eq(ledger.telemetryStripping.strippedTestEntries, strippedTests, "ledger telemetryStripping strippedTestEntries");
  for (const file of STRIPPED_TEST_FILES) {
    check(ledger.telemetryStripping.testFiles.includes(file), `ledger telemetryStripping.testFiles missing ${file}`);
  }
}

function verifyGoldenFiles() {
  const expected = [
    "L1-contracts/ws-methods.json",
    "L1-contracts/schema-catalog.json",
    "L1-contracts/orchestration-v2-catalog.json",
    "L1-contracts/orchestration-v2-json-schemas.json",
    "L1-contracts/canonical-json-fixtures.json",
    "L1-contracts/invalid-input-fixtures.json",
    "L2-fixtures/catalog.json",
    "L2-fixtures/replay-fingerprints.json",
    "L2-fixtures/ts-run-report.json",
    "L5-persistence/migrations.json",
    "L5-persistence/schema-head.json",
    "L5-persistence/schema-head.sql",
    "L5-persistence/schema-v1-at-54.sql",
    "L5-persistence/schema-v1-at-52.sql",
    "L5-persistence/schema-fixture-statev2-desktop-launch.sql",
    "L5-persistence/fixtures.json",
    "L5-persistence/ts-run-report.json",
  ];
  for (const rel of expected) {
    check(fs.existsSync(goldenPath(rel)), `missing golden parity/goldens/${rel}`);
  }
  const topLevel = fs.readdirSync(goldensDir).sort();
  eq(topLevel.join(","), ["L1-contracts", "L2-fixtures", "L5-persistence"].join(","), "unexpected top-level golden directories");
  const l1 = fs.readdirSync(path.join(goldensDir, "L1-contracts")).sort();
  eq(l1.length, 6, "L1 golden file count");
  const l5 = fs.readdirSync(path.join(goldensDir, "L5-persistence")).sort();
  eq(l5.length, 8, "L5 golden file count");
  const l2 = fs.readdirSync(path.join(goldensDir, "L2-fixtures")).sort();
  eq(l2.join(","), ["catalog.json", "replay-fingerprints.json", "replay-goldens", "ts-run-report.json"].join(","), "L2 golden file list");
}

verifyGoldenFiles();
verifyL1();
verifyL2();
verifyL5();
verifyLedger();

if (failures.length > 0) {
  console.error(`verify-goldens: ${failures.length} failure(s) out of ${checks} checks:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`verify-goldens: OK (${checks} checks)`);
