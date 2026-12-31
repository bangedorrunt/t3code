#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  git,
  goldensDir,
  listTrackedFiles,
  readJson,
  readText,
  repoRoot,
  sha256,
  sourceProvenance,
  writeGolden,
  writeText,
} from "./lib/common.mjs";
import {
  STRIPPED_MIGRATIONS,
  STRIPPED_STATUS,
  STRIPPED_TABLES,
  isStrippedTestFile,
  telemetryStrippingBlock,
} from "./lib/telemetry-strip.mjs";

const MIGRATIONS_REL = "apps/server/src/persistence/Migrations";
const PERSISTENCE_REL = "apps/server/src/persistence";

async function runMigrationsTo(dbPath, options) {
  const { createRequire } = await import("node:module");
  const serverPkg = path.join(repoRoot, "apps/server/package.json");
  const require = createRequire(serverPkg);
  const effectEntry = pathToFileURL(require.resolve("effect/Effect")).href;
  const sqlClientEntry = pathToFileURL(require.resolve("@t3tools/shared/nodeSqliteClient")).href;
  const migrationsEntry = pathToFileURL(
    path.join(repoRoot, `${PERSISTENCE_REL}/Migrations.ts`),
  ).href;
  const [Effect, NodeSqliteClient, Migrations] = await Promise.all([
    import(effectEntry),
    import(sqlClientEntry),
    import(migrationsEntry),
  ]);
  const effect = options ? Migrations.runMigrations(options) : Migrations.runMigrations();
  const applied = await Effect.runPromise(
    effect.pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath }))),
  );
  return { applied, manifest: Migrations.migrationManifest, head: Migrations.BUILD_MIGRATION_HEAD };
}

function dumpSql(db, headerLines) {
  const rows = db
    .prepare(
      `SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL
       ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 WHEN 'trigger' THEN 3 ELSE 4 END, name`,
    )
    .all();
  const lines = [...headerLines, "PRAGMA foreign_keys=OFF;", "BEGIN TRANSACTION;"];
  for (const row of rows) {
    const sql = String(row.sql).trimEnd().replace(/;+$/, "");
    lines.push(`${sql};`);
  }
  lines.push("COMMIT;", "");
  return { text: lines.join("\n"), statements: rows.length, counts: countBy(rows, "type") };
}

function countBy(rows, key) {
  const out = {};
  for (const row of rows) out[row[key]] = (out[row[key]] ?? 0) + 1;
  return out;
}

function schemaJson(db) {
  const master = db
    .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name")
    .all();
  const tables = {};
  for (const row of master.filter((r) => r.type === "table")) {
    const columns = db
      .prepare(`PRAGMA table_info("${row.name.replaceAll('"', '""')}")`)
      .all()
      .map((c) => ({
        name: c.name,
        type: c.type,
        notNull: Boolean(c.notnull),
        defaultValue: c.dflt_value ?? null,
        primaryKey: Number(c.pk),
      }));
    const indexes = db
      .prepare(`PRAGMA index_list("${row.name.replaceAll('"', '""')}")`)
      .all()
      .map((idx) => {
        const cols = db
          .prepare(`PRAGMA index_info("${String(idx.name).replaceAll('"', '""')}")`)
          .all()
          .map((col) => ({ seqno: Number(col.seqno), name: col.name ?? null }));
        return {
          name: idx.name,
          unique: Boolean(idx.unique),
          origin: idx.origin,
          partial: Boolean(idx.partial),
          columns: cols,
        };
      })
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const foreignKeys = db
      .prepare(`PRAGMA foreign_key_list("${row.name.replaceAll('"', '""')}")`)
      .all()
      .map((fk) => ({
        id: Number(fk.id),
        seq: Number(fk.seq),
        table: fk.table,
        from: fk.from,
        to: fk.to,
        onUpdate: fk.on_update,
        onDelete: fk.on_delete,
        match: fk.match,
      }));
    tables[row.name] = {
      sql: row.sql,
      columns,
      indexes,
      foreignKeys,
    };
  }
  const indexes = master
    .filter((r) => r.type === "index")
    .map((r) => ({ name: r.name, table: r.tbl_name, sql: r.sql }));
  const triggers = master
    .filter((r) => r.type === "trigger")
    .map((r) => ({ name: r.name, table: r.tbl_name, sql: r.sql }));
  const views = master
    .filter((r) => r.type === "view")
    .map((r) => ({ name: r.name, sql: r.sql }));
  return {
    counts: {
      tables: Object.keys(tables).length,
      columns: Object.values(tables).reduce((n, t) => n + t.columns.length, 0),
      explicitIndexes: indexes.length,
      autoIndexes: Object.values(tables).reduce(
        (n, t) => n + t.indexes.filter((i) => i.origin !== "c").length,
        0,
      ),
      triggers: triggers.length,
      views: views.length,
    },
    tables,
    indexes,
    triggers,
    views,
  };
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3-parity-l5-"));
  try {
    const headDbPath = path.join(tmpDir, "statev2.sqlite");
    const v1DbPath = path.join(tmpDir, "state-v1-54.sqlite");
    const v1At52Path = path.join(tmpDir, "state-v1-52.sqlite");
    const head = await runMigrationsTo(headDbPath);
    const v1 = await runMigrationsTo(v1DbPath, { toMigrationInclusive: 54 });
    const v1At52 = await runMigrationsTo(v1At52Path, { toMigrationInclusive: 52 });

    const { DatabaseSync } = await import("node:sqlite");
    const headDb = new DatabaseSync(headDbPath, { readOnly: true });
    const v1Db = new DatabaseSync(v1DbPath, { readOnly: true });
    const v1At52Db = new DatabaseSync(v1At52Path, { readOnly: true });

    const provenance = sourceProvenance();
    const header = (label, commit, extraLines = []) => [
      `-- t3code ${label}`,
      `-- source commit: ${commit}`,
      `-- generated by parity/scripts/extract-l5-persistence.mjs from apps/server/src/persistence/Migrations`,
      ...extraLines,
    ];
    const headDump = dumpSql(
      headDb,
      header("statev2.sqlite schema at migration head", provenance.sourceCommit, [
        `-- NOTE: telemetry/agent-feedback is stripped from the Blood port; ignore table(s) ${Object.keys(STRIPPED_TABLES).join(", ")} (migrations ${Object.keys(STRIPPED_MIGRATIONS).join(", ")}) for parity.`,
      ]),
    );
    const v1Dump = dumpSql(v1Db, header("state.sqlite V1 schema at migration 54 (last V1 migration)", provenance.sourceCommit));
    const v1At52Dump = dumpSql(v1At52Db, header("state.sqlite V1 schema at migration 52 (initializeV2Database test seed point)", provenance.sourceCommit));
    const headSchema = schemaJson(headDb);
    const v1Schema = schemaJson(v1Db);
    const appliedRows = headDb
      .prepare("SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id")
      .all()
      .map((row) => ({ id: Number(row.migration_id), name: String(row.name) }));
    const dbBytes = fs.statSync(headDbPath).size;
    const v1DbBytes = fs.statSync(v1DbPath).size;
    headDb.close();
    v1Db.close();
    v1At52Db.close();

    const filesOnDisk = fs
      .readdirSync(path.join(repoRoot, MIGRATIONS_REL))
      .filter((f) => /^\d+_.*\.ts$/.test(f) && !f.endsWith(".test.ts"))
      .sort();
    const strippedMigrations = Object.keys(STRIPPED_MIGRATIONS).map(Number);
    const missingStrippedMigrations = strippedMigrations.filter(
      (id) => !head.manifest.some(([manifestId]) => manifestId === id),
    );
    if (missingStrippedMigrations.length > 0) {
      throw new Error(`Stripped migrations missing from manifest: ${missingStrippedMigrations.join(", ")}`);
    }
    const migrations = head.manifest.map(([id, name]) => {
      const file = `${String(id).padStart(3, "0")}_${name}.ts`;
      const relPath = `${MIGRATIONS_REL}/${file}`;
      const exists = fs.existsSync(path.join(repoRoot, relPath));
      const strippedReason = STRIPPED_MIGRATIONS[id];
      return {
        id,
        name,
        file: relPath,
        exists,
        ...(strippedReason ? { status: STRIPPED_STATUS, strippedReason } : {}),
        ...(exists ? { bytes: fs.statSync(path.join(repoRoot, relPath)).size, sha256: sha256(readText(relPath)) } : {}),
      };
    });

    const migrationsGolden = {
      schemaVersion: 1,
      provenance,
      counts: {
        manifestEntries: head.manifest.length,
        head: head.head,
        v1Head: 54,
        v1SeedPoint: 52,
        v2Entries: head.manifest.filter(([id]) => id >= 55).length,
        filesOnDisk: filesOnDisk.length,
        appliedAtHead: appliedRows.length,
        strippedMigrations: strippedMigrations.length,
        parityMigrations: head.manifest.length - strippedMigrations.length,
      },
      telemetryStripping: telemetryStrippingBlock({
        compact: true,
        strippedMigrations: migrations
          .filter((m) => m.status === STRIPPED_STATUS)
          .map((m) => ({ id: m.id, name: m.name, reason: m.strippedReason })),
        note: "Migrations 108 and 121 create/extend the agent_feedback telemetry table (F-SETTINGS-05). They remain in the TS source history and appliedAtHead (192) for provenance, but are excluded from parity (parityMigrations=190).",
      }),
      head: head.head,
      v1Head: 54,
      v1SeedPoint: 52,
      databaseFiles: {
        statev2AtHeadBytes: dbBytes,
        stateAtV1HeadBytes: v1DbBytes,
      },
      migrations,
      appliedAtHead: appliedRows,
      filesOnDisk,
      coverage: {
        manifestWithoutFile: migrations.filter((m) => !m.exists).map((m) => m.file),
        fileWithoutManifest: filesOnDisk.filter(
          (f) => !migrations.some((m) => path.posix.basename(m.file) === f),
        ),
      },
      notes: [
        "statev2.sqlite is created by migrations 001..192 (migration 055_OrchestrationV2 creates the V2 event/projection tables).",
        "state.sqlite (V1) is the pre-V2 database at migrations 001..054; initializeV2Database imports it into statev2.sqlite lazily (seed tests build V1 at migration 52).",
        "schema-head.sql / schema-head.json are generated by running all migrations against an in-memory-equivalent temp SQLite file; no binary database is committed.",
        "Telemetry/agent-feedback migrations carry status=stripped and are excluded from parity per the telemetry hard rule; see telemetryStripping.",
      ],
    };
    const r1 = writeGolden("L5-persistence/migrations.json", migrationsGolden);
    const w1 = writeText(path.join(goldensDir, "L5-persistence/schema-head.sql"), headDump.text);
    const w2 = writeText(path.join(goldensDir, "L5-persistence/schema-v1-at-54.sql"), v1Dump.text);
    const w3 = writeText(path.join(goldensDir, "L5-persistence/schema-v1-at-52.sql"), v1At52Dump.text);
    const missingStrippedTables = Object.keys(STRIPPED_TABLES).filter(
      (table) => !(table in headSchema.tables),
    );
    if (missingStrippedTables.length > 0) {
      throw new Error(`Stripped tables missing from head schema: ${missingStrippedTables.join(", ")}`);
    }
    const schemaGolden = {
      schemaVersion: 1,
      provenance,
      counts: {
        ...headSchema.counts,
        parityTables: headSchema.counts.tables - Object.keys(STRIPPED_TABLES).length,
        strippedTables: Object.keys(STRIPPED_TABLES).length,
      },
      telemetryStripping: telemetryStrippingBlock({
        compact: true,
        strippedTables: STRIPPED_TABLES,
        note: "schema-head.sql/schema-head.json capture the full TS schema at head for provenance. agent_feedback (and its indexes) is agent-feedback telemetry stripped from the Blood port; ignore it for schema parity (parityTables excludes it).",
      }),
      v1At54Counts: v1Schema.counts,
      v1At52Counts: v1At52Dump.counts,
      schema: headSchema,
    };
    const r2 = writeGolden("L5-persistence/schema-head.json", schemaGolden);

    const tracked = listTrackedFiles();
    const inRepoSqliteFiles = tracked.filter(
      (f) => !f.startsWith(".repos/") && !f.startsWith("parity/") && /\.(sqlite|sqlite3|db)$/.test(f),
    );
    const inRepoSqlFiles = tracked.filter(
      (f) => !f.startsWith(".repos/") && !f.startsWith("parity/") && /\.sql$/.test(f),
    );
    const inRepoDbFixtures = [];
    for (const relPath of inRepoSqliteFiles) {
      const absPath = path.join(repoRoot, relPath);
      const fileBytes = fs.readFileSync(absPath);
      const fixtureDb = new DatabaseSync(absPath, { readOnly: true });
      const tableCount = Number(
        fixtureDb.prepare("SELECT count(*) AS c FROM sqlite_master WHERE type = 'table'").get().c,
      );
      const hasMigrations = Boolean(
        fixtureDb
          .prepare(
            "SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'",
          )
          .get(),
      );
      let migrationHead = null;
      let appliedMigrations = 0;
      if (hasMigrations) {
        const row = fixtureDb
          .prepare("SELECT max(migration_id) AS head, count(*) AS count FROM effect_sql_migrations")
          .get();
        migrationHead = Number(row.head);
        appliedMigrations = Number(row.count);
      }
      const dump = dumpSql(
        fixtureDb,
        header(`in-repo fixture ${relPath}`, provenance.sourceCommit),
      );
      fixtureDb.close();
      const base = path.basename(relPath).replace(/\.[^.]+$/, "");
      const dir = path.basename(path.dirname(relPath));
      const dumpFile = `schema-fixture-${base}-${dir}.sql`;
      const dumpRel = `L5-persistence/${dumpFile}`;
      const written = writeText(path.join(goldensDir, dumpRel), dump.text);
      inRepoDbFixtures.push({
        path: relPath,
        bytes: fileBytes.length,
        sha256: sha256(fileBytes),
        tables: tableCount,
        migrationHead,
        appliedMigrations,
        schemaDump: dumpRel,
        schemaDumpBytes: written.bytes,
        sqlStatements: dump.statements,
      });
    }

    const persistenceTests = tracked
      .filter((f) => f.startsWith(`${PERSISTENCE_REL}/`) && /\.test\.ts$/.test(f))
      .sort()
      .map((relPath) => {
        const text = readText(relPath);
        const stripped = isStrippedTestFile(relPath);
        return {
          file: relPath,
          ...(stripped ? { status: STRIPPED_STATUS } : {}),
          bytes: Buffer.byteLength(text),
          sha256: sha256(text),
          describes: [...text.matchAll(/describe\(\s*"([^"]+)"/g)].map((m) => m[1]),
          itCallsStatic: (text.match(/\bit(?:\.effect(?:\.each)?|\.each)?\s*\(/g) ?? []).length,
        };
      });

    const v1Seed = {
      source: `${PERSISTENCE_REL}/initializeV2Database.test.ts`,
      database: "state.sqlite",
      migrationsApplied: 52,
      rows: {
        projection_projects: [
          {
            project_id: "project",
            title: "Project",
            workspace_root: "/tmp/project",
            scripts_json: "[]",
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: "2026-01-01T00:00:00.000Z",
          },
        ],
        projection_threads: [
          {
            thread_id: "legacy-thread",
            project_id: "project",
            title: "V1 thread",
            model_selection_json: '{"instanceId":"codex","model":"gpt-5.4"}',
            runtime_mode: "full-access",
            interaction_mode: "default",
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: "2026-01-01T00:00:00.000Z",
          },
        ],
        projection_thread_messages: [0, 1, 2, 3, 4, 5].map((index) => ({
          message_id: `message-${index}`,
          thread_id: "legacy-thread",
          role: index % 2 ? "assistant" : "user",
          text: `Text ${index}`,
          is_streaming: 0,
          created_at: `2026-01-0${index + 1}T00:00:00.000Z`,
          updated_at: `2026-01-0${index + 1}T00:00:00.000Z`,
        })),
      },
      expected:
        "initializeV2Database snapshots V1 state.sqlite, creates statev2.sqlite, imports legacy threads lazily (thread:import:*), and preserves both databases across switches; see initializeV2Database.test.ts.",
    };

    const fixturesGolden = {
      schemaVersion: 1,
      provenance,
      counts: {
        inRepoDatabaseFixtures: inRepoDbFixtures.length,
        inRepoSqlFiles: inRepoSqlFiles.length,
        persistenceTestFiles: persistenceTests.length,
        strippedPersistenceTestFiles: persistenceTests.filter((t) => t.status === STRIPPED_STATUS).length,
        parityPersistenceTestFiles: persistenceTests.filter((t) => t.status !== STRIPPED_STATUS).length,
        v1SeedRows: 1 + 1 + 6,
      },
      telemetryStripping: telemetryStrippingBlock({
        compact: true,
        strippedMigrations,
        strippedTables: Object.keys(STRIPPED_TABLES),
        note: "Persistence fixtures for telemetry/agent-feedback are not emitted. The in-repo statev2.sqlite fixture (migration 69) includes the agent_feedback table; its dump is kept for provenance but agent_feedback is stripped from schema parity.",
      }),
      inRepoDatabaseFixtures: inRepoDbFixtures,
      relayPostgresMigrations: inRepoSqlFiles.filter((f) => f.startsWith("infra/relay/")),
      otherSqlFiles: inRepoSqlFiles.filter((f) => !f.startsWith("infra/relay/")),
      notes: [
        "scripts/fixtures/desktop-launch/statev2.sqlite is the only tracked SQLite fixture outside vendored .repos; it is an older statev2 database (migration 69) referenced in place with its schema dumped for audit.",
        "Other persistence tests build databases from migrations and SQL seeds in code; relay Postgres migrations under infra/relay are listed separately and are not server SQLite state.",
        "Generated schema dumps (schema-head.sql, schema-v1-at-54.sql, schema-v1-at-52.sql, schema-fixture-*.sql) replace binary DB snapshots for auditability and diffability.",
        "V1 import path: state.sqlite (migrations 001..054) -> statev2.sqlite via initializeV2Database; tests seed V1 at migration 52.",
        "Telemetry/agent-feedback migrations and tables are marked stripped and excluded from parity per the telemetry hard rule; see telemetryStripping.",
      ],
      v1MigrationSeed: v1Seed,
      persistenceTests,
      regeneration: {
        migrationsTests: "cd apps/server && ../../node_modules/.bin/vp test run src/persistence",
        schemaDump: "node parity/scripts/extract-l5-persistence.mjs",
      },
    };
    const r3 = writeGolden("L5-persistence/fixtures.json", fixturesGolden);

    console.log(
      `wrote L5-persistence/migrations.json (${r1.bytes} bytes): head ${head.head}, ${head.manifest.length} migrations, ` +
        `${appliedRows.length} applied, ${filesOnDisk.length} files on disk ` +
        `(${strippedMigrations.length} stripped, ${head.manifest.length - strippedMigrations.length} parity)`,
    );
    console.log(
      `wrote schema-head.sql (${w1.bytes} bytes, ${headDump.statements} statements, ${headSchema.counts.tables} tables, ` +
        `${headSchema.counts.columns} columns, ${headSchema.counts.explicitIndexes} indexes, ${headSchema.counts.triggers} triggers, ` +
        `${headSchema.counts.views} views); head DB ${dbBytes} bytes`,
    );
    console.log(
      `wrote schema-v1-at-54.sql (${w2.bytes} bytes, ${v1Dump.statements} statements) and schema-v1-at-52.sql (${w3.bytes} bytes, ${v1At52Dump.statements} statements)`,
    );
    console.log(
      `wrote L5-persistence/schema-head.json (${r2.bytes} bytes): ${schemaGolden.counts.parityTables} parity tables ` +
        `(${schemaGolden.counts.strippedTables} stripped: ${Object.keys(STRIPPED_TABLES).join(", ")})`,
    );
    console.log(
      `wrote L5-persistence/fixtures.json (${r3.bytes} bytes): ${persistenceTests.length} persistence tests, ` +
        `${inRepoDbFixtures.length} in-repo DB fixtures (${inRepoDbFixtures.map((f) => `${f.path}@mig${f.migrationHead}`).join(", ")}), ` +
        `${inRepoSqlFiles.length} SQL files`,
    );
    if (migrationsGolden.coverage.manifestWithoutFile.length || migrationsGolden.coverage.fileWithoutManifest.length) {
      console.warn("migration coverage mismatch:", migrationsGolden.coverage);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

await main();
