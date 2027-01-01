// Generates blood/apps/server/persistence/src/migrations_data.blood from the real TypeScript
// migration chain (apps/server/src/persistence/Migrations.ts + Migrations/*.ts).
//
// Run from anywhere (needs the t3code server workspace dependencies installed so `effect` and
// `@t3tools/shared/nodeSqliteClient` resolve from apps/server/package.json):
//
//   node blood/apps/server/persistence/fixtures/generate_migrations.mts
//
// The generator runs the TS migrations against a temp SQLite database with node:sqlite
// instrumented at execution time, captures each migration's SQL statements (with bound
// parameters), and emits Blood step data:
//   - telemetry migrations 108/121 stay in the manifest (history compatibility) with no steps;
//   - `pragma_table_info` TVF probes become ColumnAbsent blocks (PRAGMA table_info checks);
//   - `json_group_array` in migration 026 is rewritten to an equivalent group_concat form
//     (bsqlite 0.0.28 lacks json_group_array), validated against node:sqlite below;
//   - `INDEXED BY` hints are stripped (bsqlite lacks INDEXED BY);
//   - CREATE INDEX statements are emitted as CompatIndex steps so the runner can record
//     expression indexes bsqlite refuses;
//   - FTS5 trigram creation becomes FtsCreate (runner mirrors the TS fallback when FTS5 lacks
//     the tokenizer); table-existence guards around search triggers become TableExists blocks;
//   - JS row-transform migrations (050/064/066/081/133/134/163/181/188) keep their SQL gates as
//     DataGate steps; the runner fails loudly if a gate returns rows because the JS row
//     transform is not ported yet.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { DatabaseSync, StatementSync } from "node:sqlite";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../../..");
const outPath = path.join(here, "../src/migrations_data.blood");

// ---------------------------------------------------------------------------
// 1. Run the TS migrations with execution-time SQL capture.
// ---------------------------------------------------------------------------

const executions = [];
const statementSql = new WeakMap();
const origPrepare = DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare = function (sql, ...rest) {
  const statement = origPrepare.call(this, sql, ...rest);
  statementSql.set(statement, String(sql));
  return statement;
};
const origExec = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function (sql, ...rest) {
  executions.push({ sql: String(sql), params: [] });
  return origExec.call(this, sql, ...rest);
};
for (const method of ["all", "get", "run", "iterate"]) {
  const orig = StatementSync.prototype[method];
  StatementSync.prototype[method] = function (...args) {
    const sql = statementSql.get(this);
    if (sql !== undefined) {
      executions.push({ sql, params: args.map((value) => (typeof value === "bigint" ? Number(value) : value)) });
    }
    return orig.apply(this, args);
  };
}

const serverPkg = path.join(repoRoot, "apps/server/package.json");
const require = createRequire(serverPkg);
const effectEntry = pathToFileURL(require.resolve("effect/Effect")).href;
const sqlClientEntry = pathToFileURL(require.resolve("@t3tools/shared/nodeSqliteClient")).href;
const migrationsEntry = pathToFileURL(
  path.join(repoRoot, "apps/server/src/persistence/Migrations.ts"),
).href;
const [Effect, NodeSqliteClient, Migrations] = await Promise.all([
  import(effectEntry),
  import(sqlClientEntry),
  import(migrationsEntry),
]);

const manifest = Migrations.migrationManifest;
if (manifest.length !== 192) throw new Error(`expected 192 migrations, got ${manifest.length}`);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3-persist-gen-"));
const dbPath = path.join(tmpDir, "statev2.sqlite");

const migratorNoise = [
  /^CREATE TABLE IF NOT EXISTS "?effect_sql_migrations"?/i,
  /^SELECT migration_id, name, created_at FROM/i,
  /^INSERT INTO "?effect_sql_migrations"?/i,
  /^SELECT migration_id AS id, name FROM effect_sql_migrations/i,
  /^SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'/i,
  /^SELECT 1 FROM sqlite_master WHERE name = \?/i,
  /^SELECT 1 FROM pragma_table_info\(/i,
  /^BEGIN IMMEDIATE$/i,
  /^COMMIT$/i,
  /^SAVEPOINT effect_sql_\d+$/i,
  /^PRAGMA (foreign_keys|journal_mode|busy_timeout|synchronous|query_only|cache_size)/i,
];

const recorded = new Map();
for (const [id, name] of manifest) {
  executions.length = 0;
  const effect = Migrations.runMigrations({ toMigrationInclusive: id });
  await Effect.runPromise(effect.pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath }))));
  const statements = [];
  for (const entry of executions) {
    const trimmed = entry.sql.trim();
    if (migratorNoise.some((pattern) => pattern.test(trimmed))) continue;
    statements.push(entry);
  }
  recorded.set(id, { id, name, statements });
}
fs.rmSync(tmpDir, { recursive: true, force: true });

// ---------------------------------------------------------------------------
// 2. SQL transforms and helpers.
// ---------------------------------------------------------------------------

function stripIndexedBy(sql) {
  return sql.replace(/\s+INDEXED BY\s+[A-Za-z_][A-Za-z0-9_]*/gi, "");
}

function findClosingParen(sql, openIndex) {
  let depth = 0;
  let i = openIndex;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") i += 2;
          else {
            i += 1;
            break;
          }
        } else i += 1;
      }
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < sql.length && sql[i] !== '"') i += 1;
      i += 1;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  throw new Error("unbalanced parentheses while rewriting json_group_array");
}

function rewriteJsonGroupArray(sql) {
  const marker = "json_group_array(";
  let out = "";
  let cursor = 0;
  while (true) {
    const at = sql.indexOf(marker, cursor);
    if (at < 0) {
      out += sql.slice(cursor);
      break;
    }
    out += sql.slice(cursor, at);
    const open = at + marker.length - 1;
    const close = findClosingParen(sql, open);
    const inner = sql.slice(open + 1, close);
    out += `json('[' || COALESCE(group_concat(${inner}, ','), '') || ']')`;
    cursor = close + 1;
  }
  return out;
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "string") return `'${value.replaceAll("'", "''")}'`;
  throw new Error(`unsupported SQL literal ${JSON.stringify(value)}`);
}

function inlineParams(sql, params) {
  let out = "";
  let paramIndex = 0;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      i += 1;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            out += sql[i + 1];
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else i += 1;
      }
      continue;
    }
    if (ch === "?") {
      if (paramIndex >= params.length) throw new Error("more placeholders than params");
      out += sqlLiteral(params[paramIndex]);
      paramIndex += 1;
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  if (paramIndex !== params.length) throw new Error("more params than placeholders");
  return out;
}

// Verify the json_group_array rewrite produces byte-identical JSON on sample rows.
function verifyJsonGroupArrayRewrite(originalSql, rewrittenSql) {
  const run = (sql) => {
    const db = new DatabaseSync(":memory:");
    db.exec(
      "CREATE TABLE projection_threads (thread_id TEXT PRIMARY KEY, model_selection_json TEXT)",
    );
    db.exec(
      "CREATE TABLE projection_projects (project_id TEXT PRIMARY KEY, default_model_selection_json TEXT)",
    );
    db.exec(
      "CREATE TABLE orchestration_events (sequence INTEGER PRIMARY KEY, event_type TEXT, payload_json TEXT)",
    );
    db.exec(
      `INSERT INTO projection_threads VALUES ('t1', '{"model":"gpt","options":{"reasoning":"high","fast":true,"empty":"  ","off":false}}'), ('t2', '{"model":"m","options":{}}')`,
    );
    db.exec(
      `INSERT INTO projection_projects VALUES ('p1', '{"options":{"a":"x","b":true}}')`,
    );
    db.exec(
      `INSERT INTO orchestration_events VALUES (1, 'thread.created', '{"modelSelection":{"options":{"z":"1","y":false}}}'), (2, 'project.created', '{"defaultModelSelection":{"options":{"q":"v"}}}')`,
    );
    db.exec(sql);
    const dump = (table, order) => JSON.stringify(db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all());
    const out = [dump("projection_threads", "thread_id"), dump("projection_projects", "project_id"), dump("orchestration_events", "sequence")];
    db.close();
    return out;
  };
  const before = run(originalSql);
  const after = run(rewrittenSql);
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    throw new Error("json_group_array rewrite is not equivalent");
  }
}


// bsqlite 0.0.28 parses WITH only in SELECT, not on UPDATE/INSERT/DELETE. Inline the CTE
// bodies as derived tables in the DML statement (same semantics; validated by the seeded
// data comparison in persistence_tests.blood).
function findTopLevelKeyword(sql, keywords) {
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") i += 2;
          else { i += 1; break; }
        } else i += 1;
      }
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < sql.length && sql[i] !== '"') i += 1;
      i += 1;
      continue;
    }
    if (ch === "(") { depth += 1; i += 1; continue; }
    if (ch === ")") { depth -= 1; i += 1; continue; }
    if (depth === 0) {
      const rest = sql.slice(i);
      for (const kw of keywords) {
        if (rest.slice(0, kw.length).toUpperCase() === kw && !/[A-Za-z0-9_]/.test(rest[kw.length] ?? "")) {
          return { index: i, keyword: kw };
        }
      }
    }
    i += 1;
  }
  return null;
}

function rewriteCteDml(sql) {
  const lead = sql.match(/^(\s*)WITH\b/i);
  if (lead === null) return sql;
  let i = lead[0].length;
  const ctes = [];
  while (i < sql.length) {
    const nameMatch = sql.slice(i).match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s+AS\s*\(/i);
    if (nameMatch === null) throw new Error("unsupported CTE syntax");
    const name = nameMatch[1];
    const open = i + nameMatch[0].length - 1;
    const close = findClosingParen(sql, open);
    const body = sql.slice(open + 1, close);
    ctes.push({ name, body });
    i = close + 1;
    const rest = sql.slice(i);
    const comma = rest.match(/^\s*,/);
    if (comma !== null) { i += comma[0].length; continue; }
    break;
  }
  let dml = sql.slice(i);
  for (const cte of ctes) {
    const body = expandCteRefs(cte.body, ctes.slice(0, ctes.indexOf(cte)));
    const re = new RegExp(`\\bFROM\\s+${cte.name}\\b(\\s+AS\\s+[A-Za-z_][A-Za-z0-9_]*)?`, "gi");
    dml = dml.replace(re, (match, alias) => {
      if (alias !== undefined) return `FROM (${body})${alias}`;
      return `FROM (${body}) AS ${cte.name}`;
    });
  }
  return lead[1] + dml.trimStart();
}

function expandCteRefs(sql, prior) {
  let out = sql;
  for (const cte of prior) {
    const re = new RegExp(`\\bFROM\\s+${cte.name}\\b(\\s+AS\\s+[A-Za-z_][A-Za-z0-9_]*)?`, "gi");
    out = out.replace(re, (match, alias) => {
      if (alias !== undefined) return `FROM (${cte.body})${alias}`;
      return `FROM (${cte.body}) AS ${cte.name}`;
    });
  }
  return out;
}


// bsqlite 0.0.28 rejects `ON CONFLICT ... DO UPDATE` (UPSERT) inside CREATE TRIGGER bodies
// ("trigger-body restrictions"). Rewrite each trigger upsert as INSERT OR IGNORE with a zero
// seed followed by the additive UPDATE, which has identical behavior (fresh row: 0 + delta;
// conflicting row: old + delta). Verified by the seeded trigger tests in persistence_tests.blood.
function replaceOnce(sql, from, to) {
  if (!sql.includes(from)) throw new Error(`trigger upsert rewrite pattern not found: ${from.slice(0, 60)}`);
  return sql.replace(from, to);
}

function rewriteTriggerUpserts(id, sql) {
  if (!/CREATE TRIGGER/i.test(sql) || !/ON CONFLICT/i.test(sql)) return sql;
  if (id === 85) {
    return replaceOnce(
      sql,
      `      INSERT INTO orchestration_v2_projection_turn_item_counts (thread_id, run_key, item_count)
      VALUES (new.thread_id, COALESCE(new.run_id, ''), 1)
      ON CONFLICT (thread_id, run_key) DO UPDATE SET item_count = item_count + 1;`,
      `      INSERT OR IGNORE INTO orchestration_v2_projection_turn_item_counts (thread_id, run_key, item_count)
      VALUES (new.thread_id, COALESCE(new.run_id, ''), 0);
      UPDATE orchestration_v2_projection_turn_item_counts SET item_count = item_count + 1
      WHERE thread_id = new.thread_id AND run_key = COALESCE(new.run_id, '');`,
    );
  }
  if (id === 102) {
    if (sql.includes("CREATE TRIGGER orchestration_v2_thread_item_counts_count_insert")) {
      return replaceOnce(
        sql,
        `      INSERT INTO orchestration_v2_projection_thread_item_counts (thread_id, item_count)
      VALUES (new.thread_id, new.item_count)
      ON CONFLICT (thread_id) DO UPDATE SET item_count = item_count + excluded.item_count;`,
        `      INSERT OR IGNORE INTO orchestration_v2_projection_thread_item_counts (thread_id, item_count)
      VALUES (new.thread_id, 0);
      UPDATE orchestration_v2_projection_thread_item_counts SET item_count = item_count + new.item_count
      WHERE thread_id = new.thread_id;`,
      );
    }
    if (sql.includes("CREATE TRIGGER orchestration_v2_thread_item_counts_count_update")) {
      return replaceOnce(
        sql,
        `      INSERT INTO orchestration_v2_projection_thread_item_counts (thread_id, item_count)
      SELECT new.thread_id, new.item_count
      WHERE new.run_key = ''
        OR EXISTS (SELECT 1 FROM orchestration_v2_projection_runs WHERE run_id = new.run_key)
      ON CONFLICT (thread_id) DO UPDATE SET item_count = item_count + excluded.item_count;`,
        `      INSERT OR IGNORE INTO orchestration_v2_projection_thread_item_counts (thread_id, item_count)
      SELECT new.thread_id, 0
      WHERE new.run_key = ''
        OR EXISTS (SELECT 1 FROM orchestration_v2_projection_runs WHERE run_id = new.run_key);
      UPDATE orchestration_v2_projection_thread_item_counts SET item_count = item_count + new.item_count
      WHERE thread_id = new.thread_id
        AND (new.run_key = ''
          OR EXISTS (SELECT 1 FROM orchestration_v2_projection_runs WHERE run_id = new.run_key));`,
      );
    }
    if (sql.includes("CREATE TRIGGER orchestration_v2_thread_item_counts_run_insert")) {
      return sql;
    }
    throw new Error("unknown 102 trigger upsert");
  }
  if (id === 161) {
    return replaceOnce(
      sql,
      `      INSERT INTO orchestration_v2_projection_turn_item_ordinal_buckets (
        thread_id, level, bucket, item_count
      )
      VALUES
        (new.thread_id, 1, new.ordinal >> 26, 1),
        (new.thread_id, 2, new.ordinal >> 10, 1)
      ON CONFLICT (thread_id, level, bucket) DO UPDATE SET item_count = item_count + 1;`,
      `      INSERT OR IGNORE INTO orchestration_v2_projection_turn_item_ordinal_buckets (
        thread_id, level, bucket, item_count
      )
      VALUES
        (new.thread_id, 1, new.ordinal >> 26, 0),
        (new.thread_id, 2, new.ordinal >> 10, 0);
      UPDATE orchestration_v2_projection_turn_item_ordinal_buckets SET item_count = item_count + 1
      WHERE thread_id = new.thread_id AND level = 1 AND bucket = new.ordinal >> 26;
      UPDATE orchestration_v2_projection_turn_item_ordinal_buckets SET item_count = item_count + 1
      WHERE thread_id = new.thread_id AND level = 2 AND bucket = new.ordinal >> 10;`,
    );
  }
  throw new Error(`unhandled trigger upsert in migration ${id}`);
}


// bsqlite 0.0.28 trigger bodies reject correlated subqueries (subqueries that reference an
// outer table column; only NEW/OLD references are allowed), and reject UPSERT in triggers.
// Rewrite the affected triggers to equivalent correlated-free forms:
//   - 102 run_insert/run_delete: recompute affected threads' totals from turn_item_counts
//     joined to runs instead of per-row correlated updates;
//   - 168 run_anchor_*: evaluate the anchor from NEW instead of the target runs row;
//   - 168 prompt_anchor_*: evaluate the anchor with EXISTS over runs LEFT JOIN turn_items
//     keyed by NEW/OLD.run_id;
//   - 163/180 *_search_thread_include: LEFT JOIN threads instead of NOT EXISTS correlated
//     to the outer messages row.
function promptAnchorUpdate(conditions, runIdExpr) {
  return `UPDATE orchestration_v2_projection_runs SET model_anchor = CASE WHEN EXISTS (
  SELECT 1 FROM orchestration_v2_projection_runs AS r
  LEFT JOIN orchestration_v2_projection_turn_items AS item
    ON item.thread_id = r.thread_id
${conditions}
  WHERE r.run_id = ${runIdExpr} AND r.status = 'completed'
    AND CASE WHEN json_valid(r.payload_json) THEN
      json_extract(r.payload_json, '$.contextHandoffId') IS NOT NULL OR item.turn_item_id IS NOT NULL
    ELSE 0 END
) THEN 1 ELSE 0 END WHERE run_id = ${runIdExpr} AND status = 'completed';`;
}

function rewriteCorrelatedTriggers(id, sql) {
  if (!/CREATE TRIGGER/i.test(sql)) return sql;

  if (id === 102 && sql.includes("CREATE TRIGGER orchestration_v2_thread_item_counts_run_insert")) {
    return `      CREATE TRIGGER orchestration_v2_thread_item_counts_run_insert
      AFTER INSERT ON orchestration_v2_projection_runs
      BEGIN
        DELETE FROM orchestration_v2_projection_thread_item_counts
        WHERE thread_id IN (
          SELECT thread_id FROM orchestration_v2_projection_turn_items WHERE run_id = new.run_id
        );
        INSERT INTO orchestration_v2_projection_thread_item_counts (thread_id, item_count)
        SELECT c.thread_id, SUM(c.item_count)
        FROM orchestration_v2_projection_turn_item_counts AS c
        LEFT JOIN orchestration_v2_projection_runs AS r ON r.run_id = c.run_key
        WHERE (c.run_key = '' OR r.run_id IS NOT NULL)
          AND c.thread_id IN (
            SELECT thread_id FROM orchestration_v2_projection_turn_items WHERE run_id = new.run_id
          )
        GROUP BY c.thread_id;
      END`;
  }

  if (id === 102 && sql.includes("CREATE TRIGGER orchestration_v2_thread_item_counts_run_delete")) {
    return `      CREATE TRIGGER orchestration_v2_thread_item_counts_run_delete
      AFTER DELETE ON orchestration_v2_projection_runs
      BEGIN
        DELETE FROM orchestration_v2_projection_thread_item_counts
        WHERE thread_id IN (
          SELECT thread_id FROM orchestration_v2_projection_turn_items WHERE run_id = old.run_id
        );
        INSERT INTO orchestration_v2_projection_thread_item_counts (thread_id, item_count)
        SELECT c.thread_id, SUM(c.item_count)
        FROM orchestration_v2_projection_turn_item_counts AS c
        LEFT JOIN orchestration_v2_projection_runs AS r ON r.run_id = c.run_key
        WHERE (c.run_key = '' OR r.run_id IS NOT NULL)
          AND c.thread_id IN (
            SELECT thread_id FROM orchestration_v2_projection_turn_items WHERE run_id = old.run_id
          )
        GROUP BY c.thread_id;
        DELETE FROM orchestration_v2_projection_thread_item_counts
        WHERE item_count <= 0 AND thread_id IN (
          SELECT thread_id FROM orchestration_v2_projection_turn_items WHERE run_id = old.run_id
        );
      END`;
  }

  if (id === 168 && sql.includes("CREATE TRIGGER orchestration_v2_run_anchor_")) {
    let out = replaceOnce(sql, "WHEN json_valid(payload_json) THEN", "WHEN json_valid(NEW.payload_json) THEN");
    out = replaceOnce(out, "json_extract(payload_json, '$.contextHandoffId')", "json_extract(NEW.payload_json, '$.contextHandoffId')");
    out = replaceOnce(out, "item.thread_id = orchestration_v2_projection_runs.thread_id", "item.thread_id = NEW.thread_id");
    out = replaceOnce(out, "json_extract(orchestration_v2_projection_runs.payload_json, '$.userMessageId')", "json_extract(NEW.payload_json, '$.userMessageId')");
    return out;
  }

  if (id === 168 && sql.includes("CREATE TRIGGER orchestration_v2_prompt_anchor_")) {
    const anchorMatch = sql.match(/OR EXISTS \(\s*SELECT 1 FROM orchestration_v2_projection_turn_items AS item\s*WHERE item\.thread_id = orchestration_v2_projection_runs\.thread_id\s*([\s\S]*?)\s*\) ELSE 0 END/);
    if (anchorMatch === null) throw new Error("prompt anchor conditions not found");
    const conditions = anchorMatch[1]
      .replaceAll("orchestration_v2_projection_runs.payload_json", "r.payload_json")
      .replaceAll("orchestration_v2_projection_runs.thread_id", "r.thread_id");
    const start = sql.indexOf("UPDATE orchestration_v2_projection_runs SET model_anchor =");
    const endMarker = "AND status = 'completed';";
    const end = sql.indexOf(endMarker, start);
    if (start < 0 || end < 0) throw new Error("prompt anchor UPDATE not found");
    const after = end + endMarker.length;
    let ids = ["NEW.run_id"];
    if (sql.includes("CREATE TRIGGER orchestration_v2_prompt_anchor_delete")) ids = ["OLD.run_id"];
    if (sql.includes("CREATE TRIGGER orchestration_v2_prompt_anchor_update")) ids = ["OLD.run_id", "NEW.run_id"];
    const updates = ids.map((expr) => promptAnchorUpdate(conditions, expr)).join("\n        ");
    return sql.slice(0, start) + updates + sql.slice(after);
  }

  if ((id === 163 || id === 180) && sql.includes("_search_thread_include") && sql.includes("NOT EXISTS (")) {
    const fromNeedle = "        FROM orchestration_v2_projection_messages AS messages\n        WHERE messages.thread_id = new.thread_id";
    const fromRepl = "        FROM orchestration_v2_projection_messages AS messages\n        LEFT JOIN orchestration_v2_projection_threads AS excluded_threads\n          ON excluded_threads.thread_id = messages.thread_id\n        WHERE messages.thread_id = new.thread_id";
    const existsNeedle = "  AND NOT EXISTS (\n    SELECT 1 FROM orchestration_v2_projection_threads AS excluded_threads\n    WHERE excluded_threads.thread_id = messages.thread_id\n      AND (";
    const existsRepl = "  AND (\n    excluded_threads.thread_id IS NULL OR NOT (";
    let out = replaceOnce(sql, fromNeedle, fromRepl);
    out = replaceOnce(out, existsNeedle, existsRepl);
    return out;
  }

  return sql;
}

const sqlOf = (entry) => inlineParams(stripIndexedBy(entry.sql), entry.params);

const ops = new Map();

function pushSql(list, sql) {
  list.push({ kind: "sql", sql });
}
function pushCompatIndex(list, sql) {
  list.push({ kind: "compat_index", sql });
}
function pushColumnAbsent(list, table, column, sql) {
  list.push({ kind: "column_absent", table, column });
  list.push({ kind: "sql", sql });
  list.push({ kind: "end" });
}
function pushTableExistsOpen(list, table) {
  list.push({ kind: "table_exists", table });
}
function pushFtsCreateOpen(list, table, sql) {
  list.push({ kind: "fts_create", table, sql });
}
function pushEnd(list) {
  list.push({ kind: "end" });
}
function pushDataGate(list, entry) {
  list.push({ kind: "data_gate", sql: inlineParams(entry.sql, entry.params) });
}

for (const [id, name] of manifest) {
  const { statements } = recorded.get(id);
  const src = fs.readFileSync(
    path.join(repoRoot, "apps/server/src/persistence/Migrations", `${String(id).padStart(3, "0")}_${name}.ts`),
    "utf8",
  );
  const out = [];
  const nonGateParams = () => {
    for (const entry of statements) {
      for (const param of entry.params) {
        if (typeof param !== "string" && typeof param !== "number" && typeof param !== "boolean" && param !== null) {
          throw new Error(`migration ${id} has a non-scalar bound parameter: ${JSON.stringify(param)}`);
        }
      }
    }
  };

  if (id === 108 || id === 121) {
    // Telemetry migrations: stripped from the Blood port (agent_feedback table).
    ops.set(id, out);
    continue;
  }

  if (id === 26) {
    for (const entry of statements) {
      const rewritten = rewriteJsonGroupArray(entry.sql);
      verifyJsonGroupArrayRewrite(entry.sql, rewritten);
      pushSql(out, stripIndexedBy(rewritten));
    }
    ops.set(id, out);
    continue;
  }

  if (id === 50) {
    nonGateParams();
    for (const entry of statements) {
      const sql = sqlOf(entry);
      if (/^SELECT\b/i.test(sql.trim())) pushDataGate(out, entry);
      else if (/^CREATE (UNIQUE )?INDEX\b/i.test(sql.trim())) pushCompatIndex(out, sql);
      else pushSql(out, sql);
    }
    ops.set(id, out);
    continue;
  }

  if (id === 64 || id === 66 || id === 134 || id === 181 || id === 188) {
    for (const entry of statements) {
      if (!/^\s*(SELECT|WITH)\b/i.test(entry.sql)) throw new Error(`unexpected non-gate statement in ${id}`);
      pushDataGate(out, entry);
    }
    ops.set(id, out);
    continue;
  }

  if (id === 133) {
    for (const entry of statements) {
      if (!/^\s*SELECT\b/i.test(entry.sql)) throw new Error(`unexpected non-gate statement in ${id}`);
      pushDataGate(out, entry);
    }
    ops.set(id, out);
    continue;
  }

  if (id === 69) {
    const create = statements[0];
    if (!/^CREATE VIRTUAL TABLE orchestration_v2_message_search USING fts5/i.test(create.sql.trim())) {
      throw new Error("unexpected 069 layout");
    }
    pushFtsCreateOpen(out, "orchestration_v2_message_search", create.sql);
    for (const entry of statements.slice(1)) {
      if (entry.sql.includes("pragma_table_info")) continue;
      pushSql(out, sqlOf(entry));
    }
    pushEnd(out);
    ops.set(id, out);
    continue;
  }

  if (id === 74) {
    pushTableExistsOpen(out, "orchestration_v2_message_search");
    for (const entry of statements) {
      if (entry.sql.includes("pragma_table_info")) continue;
      pushSql(out, sqlOf(entry));
    }
    pushEnd(out);
    ops.set(id, out);
    continue;
  }

  if (id === 81) {
    const alter = statements.find((entry) => /^ALTER TABLE orchestration_v2_projection_messages ADD COLUMN search_text/i.test(entry.sql.trim()));
    if (alter === undefined) throw new Error("unexpected 081 layout");
    pushSql(out, sqlOf(alter));
    pushTableExistsOpen(out, "orchestration_v2_message_search");
    for (const entry of statements) {
      if (entry === alter || entry.sql.includes("pragma_table_info")) continue;
      if (/^\s*SELECT\b/i.test(entry.sql)) continue;
      pushSql(out, sqlOf(entry));
    }
    pushEnd(out);
    for (const entry of statements) {
      if (/^\s*SELECT\b/i.test(entry.sql) && !entry.sql.includes("pragma_table_info")) pushDataGate(out, entry);
    }
    ops.set(id, out);
    continue;
  }

  if (id === 130) {
    pushTableExistsOpen(out, "orchestration_v2_message_search");
    let sawDeleteAll = false;
    for (const entry of statements) {
      const trimmed = entry.sql.trim();
      if (trimmed.includes("pragma_table_info")) continue;
      if (/^SAVEPOINT\b/i.test(trimmed)) continue;
      if (/^DROP TRIGGER\b/i.test(trimmed) || /^CREATE TRIGGER\b/i.test(trimmed)) {
        pushSql(out, sqlOf(entry));
      } else if (/INSERT INTO orchestration_v2_message_search \(orchestration_v2_message_search\)\s+VALUES \('delete-all'\)/i.test(trimmed)) {
        out.push({ kind: "fts_delete_all", table: "orchestration_v2_message_search" });
        sawDeleteAll = true;
      } else if (/^INSERT INTO orchestration_v2_message_search\b/i.test(trimmed)) {
        pushSql(out, sqlOf(entry));
      } else {
        throw new Error(`unexpected statement in 130: ${trimmed.slice(0, 80)}`);
      }
    }
    if (!sawDeleteAll) throw new Error("130 delete-all not found");
    pushEnd(out);
    ops.set(id, out);
    continue;
  }

  if (id === 163) {
    const alter = statements.find((entry) => /^ALTER TABLE orchestration_v2_projection_messages ADD COLUMN cjk_bigrams/i.test(entry.sql.trim()));
    const create = statements.find((entry) => /^CREATE VIRTUAL TABLE orchestration_v2_message_cjk_search/i.test(entry.sql.trim()));
    if (alter === undefined || create === undefined) throw new Error("unexpected 163 layout");
    pushSql(out, sqlOf(alter));
    pushFtsCreateOpen(out, "orchestration_v2_message_cjk_search", create.sql);
    for (const entry of statements) {
      if (entry === alter || entry === create) continue;
      if (/^\s*SELECT\b/i.test(entry.sql)) continue;
      pushSql(out, rewriteCorrelatedTriggers(id, sqlOf(entry)));
    }
    for (const entry of statements) {
      if (/^\s*SELECT\b/i.test(entry.sql)) pushDataGate(out, entry);
    }
    pushEnd(out);
    ops.set(id, out);
    continue;
  }

  if (id === 180) {
    pushTableExistsOpen(out, "orchestration_v2_message_search");
    for (const entry of statements) {
      const trimmed = entry.sql.trim();
      if (trimmed.includes("pragma_table_info")) continue;
      if (/^(?:DROP|CREATE) TRIGGER (?:IF EXISTS )?orchestration_v2_message_search_/i.test(trimmed)) pushSql(out, rewriteCorrelatedTriggers(id, sqlOf(entry)));
    }
    pushEnd(out);
    pushTableExistsOpen(out, "orchestration_v2_message_cjk_search");
    for (const entry of statements) {
      const trimmed = entry.sql.trim();
      if (/^(?:DROP|CREATE) TRIGGER (?:IF EXISTS )?orchestration_v2_message_cjk_search_/i.test(trimmed)) pushSql(out, rewriteCorrelatedTriggers(id, sqlOf(entry)));
    }
    pushEnd(out);
    ops.set(id, out);
    continue;
  }

  // Default: flat SQL with column checks, INDEXED BY stripping, and CompatIndex.
  const tablesChecked = new Set(
    [...src.matchAll(/PRAGMA table_info\(([A-Za-z0-9_]+)\)/g)].map((match) => match[1]),
  );
  const checkedColumns = new Set(
    [...src.matchAll(/column\.name === "([A-Za-z0-9_]+)"/g)].map((match) => match[1]),
  );
  nonGateParams();
  for (const entry of statements) {
    let sql = sqlOf(entry);
    const trimmed = sql.trim();
    if (trimmed.includes("pragma_table_info")) continue;
    sql = rewriteTriggerUpserts(id, sql);
    sql = rewriteCorrelatedTriggers(id, sql);
    if (/^WITH\b/i.test(trimmed) && /\b(UPDATE|INSERT|DELETE)\b/i.test(trimmed)) {
      sql = rewriteCteDml(sql);
      if (id === 44) {
        // bsqlite refuses a correlated NOT EXISTS inside a subquery of an UPDATE; the
        // uncorrelated NOT IN form is equivalent (stream_id is NOT NULL on both sides).
        const notExists = /AND NOT EXISTS \(\s*SELECT 1\s*FROM orchestration_events AS configured\s*WHERE configured\.aggregate_kind = 'project'\s*AND configured\.stream_id = created\.stream_id\s*AND configured\.event_type = 'project\.meta-updated'\s*AND json_type\(configured\.payload_json, '\$\.defaultModelSelection'\) IS NOT NULL\s*\)/;
        if (!notExists.test(sql)) throw new Error("migration 44 NOT EXISTS pattern not found");
        sql = sql.replace(notExists, `AND created.stream_id NOT IN (\n          SELECT configured.stream_id\n          FROM orchestration_events AS configured\n          WHERE configured.aggregate_kind = 'project'\n            AND configured.event_type = 'project.meta-updated'\n            AND json_type(configured.payload_json, '$.defaultModelSelection') IS NOT NULL\n            AND configured.stream_id IS NOT NULL\n        )`);
      }
    }
    if (trimmed.includes("json_group_array")) throw new Error(`unhandled json_group_array in ${id}`);
    if (trimmed.includes("'delete-all'")) throw new Error(`unhandled delete-all in ${id}`);
    if (/^CREATE (UNIQUE )?INDEX\b/i.test(trimmed)) {
      pushCompatIndex(out, sql);
      continue;
    }
    const alterMatch = trimmed.match(/^ALTER TABLE\s+([A-Za-z_][A-Za-z0-9_]*)\s+ADD\s+COLUMN\s+([A-Za-z_][A-Za-z0-9_]*)/i);
    if (
      alterMatch !== null &&
      tablesChecked.has(alterMatch[1]) &&
      checkedColumns.has(alterMatch[2])
    ) {
      pushColumnAbsent(out, alterMatch[1], alterMatch[2], sql);
      continue;
    }
    pushSql(out, sql);
  }
  ops.set(id, out);
}

// ---------------------------------------------------------------------------
// 3. Emit Blood source.
// ---------------------------------------------------------------------------

const rawString = (text) => `r#"${text}"#`;
const quote = (text) => JSON.stringify(text);

function emitOp(op) {
  switch (op.kind) {
    case "sql":
      return `    Step.Sql { sql: ${rawString(op.sql)} },`;
    case "compat_index":
      return `    Step.CompatIndex { sql: ${rawString(op.sql)} },`;
    case "column_absent":
      return `    Step.ColumnAbsent { table: ${quote(op.table)}, column: ${quote(op.column)} },`;
    case "table_exists":
      return `    Step.TableExists { table: ${quote(op.table)} },`;
    case "fts_create":
      return `    Step.FtsCreate { table: ${quote(op.table)}, sql: ${rawString(op.sql)} },`;
    case "fts_delete_all":
      return `    Step.FtsDeleteAll { table: ${quote(op.table)} },`;
    case "data_gate":
      return `    Step.DataGate { sql: ${rawString(op.sql)} },`;
    case "end":
      return `    Step.End,`;
    default:
      throw new Error(`unknown op kind ${op.kind}`);
  }
}

const lines = [];
lines.push("// Generated by blood/apps/server/persistence/fixtures/generate_migrations.mts from");
lines.push("// apps/server/src/persistence/Migrations.ts + Migrations/*.ts (effect/sql Migrator chain).");
lines.push("// Do not edit by hand; run the generator after upstream changes.");
lines.push("//");
lines.push("// Telemetry stripped per project policy: migrations 108_AgentFeedback and");
lines.push("// 121_AgentFeedbackErrorCode stay in the manifest for history compatibility but have no");
lines.push("// steps (the agent_feedback table is stripped from the Blood port).");
lines.push("namespace persistence.migrations_data");
lines.push("");
lines.push("pub enum Step {");
lines.push("    Sql { sql: str },");
lines.push("    CompatIndex { sql: str },");
lines.push("    ColumnAbsent { table: str, column: str },");
lines.push("    TableExists { table: str },");
lines.push("    FtsCreate { table: str, sql: str },");
lines.push("    FtsDeleteAll { table: str },");
lines.push("    DataGate { sql: str },");
lines.push("    End,");
lines.push("}");
lines.push("");
lines.push("pub struct ManifestEntry {");
lines.push("    pub id: u64,");
lines.push("    pub name: str,");
lines.push("    pub stripped: bool,");
lines.push("}");
lines.push("");
lines.push("pub const MIGRATION_HEAD: u64 = 192");
lines.push("pub const V1_HEAD: u64 = 54");
lines.push("pub const V1_SEED_POINT: u64 = 52");
lines.push("pub const FIRST_V2_MIGRATION_ID: u64 = 55");
lines.push("pub const STRIPPED_MIGRATION_IDS: [u64; 2] = [108, 121]");
lines.push("");
lines.push(`pub const MIGRATION_MANIFEST: [ManifestEntry; ${manifest.length}] = [`);
for (const [id, name] of manifest) {
  const stripped = id === 108 || id === 121;
  lines.push(`    ManifestEntry { id: ${id}, name: ${quote(name)}, stripped: ${stripped} },`);
}
lines.push("]");
lines.push("");
lines.push("pub fn manifest_entry(id: u64) -> Option<ManifestEntry> {");
lines.push("    for entry in MIGRATION_MANIFEST {");
lines.push("        if entry.id == id { return .Some(entry.clone()) }");
lines.push("    }");
lines.push("    .None");
lines.push("}");
lines.push("");

const stepConsts = [];
const matchArms = [];
for (const [id] of manifest) {
  const list = ops.get(id);
  if (list.length === 0) continue;
  const constName = `STEPS_${String(id).padStart(3, "0")}`;
  stepConsts.push(`const ${constName}: [Step; ${list.length}] = [`);
  for (const op of list) stepConsts.push(emitOp(op));
  stepConsts.push("]");
  stepConsts.push("");
  matchArms.push(`        ${id} => ${constName}.to_vec(),`);
}
for (const block of stepConsts) lines.push(block);
lines.push("pub fn steps_for(id: u64) -> Vec<Step> {");
lines.push("    match id {");
for (const arm of matchArms) lines.push(arm);
lines.push("        _ => Vec.new<Step>(),");
lines.push("    }");
lines.push("}");
lines.push("");

fs.writeFileSync(outPath, lines.join("\n"));
const totalOps = [...ops.values()].reduce((sum, list) => sum + list.length, 0);
const sqlCount = [...ops.values()].flat().filter((op) => op.kind === "sql" || op.kind === "compat_index" || op.kind === "fts_create" || op.kind === "data_gate").length;
console.log(
  `wrote ${path.relative(repoRoot, outPath)}: ${manifest.length} manifest entries, ${ops.size} step lists, ${totalOps} ops (${sqlCount} SQL), ${lines.length} lines`,
);
