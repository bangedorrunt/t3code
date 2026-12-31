#!/usr/bin/env node
// Porting status and drift report for the t3code -> Blood port.
//
// Reads porting/ledger.json, maps the upstream paths changed in a git range to
// ledger entries, and reports their porting status. Entries marked `ported`
// whose upstream path changed are "drift": the Blood port needs a re-port.
//
// No dependencies beyond git + Node 18+.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const LEDGER_STATUSES = ["unported", "in-progress", "ported", "blocked", "out-of-scope"];
const STATUS_ORDER = ["ported", "in-progress", "blocked", "unported", "out-of-scope", "unmapped"];
const DEFAULT_LEDGER = "porting/ledger.json";
const DEFAULT_SYNC_STATE = "porting/sync-state.json";
const DEFAULT_UPSTREAM_URL = "https://github.com/pingdotgg/t3code.git";
const DEFAULT_UPSTREAM_BRANCH = "main";
const WORKFLOW_PREFIX = ".github/workflows/";

const HELP = `Usage: node scripts/porting-status.mjs [options]

Maps upstream changes in a git range to porting/ledger.json entries and reports
which ported paths drifted (need a re-port).

Range options:
  --range <old>..<new>   Two-dot git range to inspect (tree diff + commit list).
  --from <rev>           Start of range (default: last_synced_sha from
                         porting/sync-state.json, else merge-base with --to).
  --to <rev>             End of range (default: upstream/main if present, else
                         origin/main, else HEAD).

Output options:
  --ledger <file>        Ledger file (default: ${DEFAULT_LEDGER}).
  --ledger-source <txt>  Label for the ledger in reports (default: file path).
  --format <fmt>         text | markdown | json (default: text).
  --output <file>        Write report to a file instead of stdout.
  --drift-only           Only report drift and in-progress entries.
  --max-files <n>        Max changed files listed per entry (default: 8 for
                         markdown, 25 for text, unlimited for json).
  --max-total-files <n>  Max changed files listed across all entries
                         (default: 250 for markdown, unlimited for text/json).
  --max-commits <n>      Max commits listed (default: 15 for markdown/text,
                         unlimited for json).
  --fail-on-drift        Exit 3 when any ported entry changed upstream.

Other:
  --validate-ledger      Validate the ledger file and exit (0 ok, 1 errors).
  -h, --help             Show this help.

Exit codes: 0 ok, 1 ledger validation error, 2 usage/git error, 3 drift found
with --fail-on-drift.`;

function fail(message, code = 2) {
  process.stderr.write(`porting-status: ${message}\n`);
  process.exit(code);
}

function git(args, { allowFail = false } = {}) {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    if (allowFail) return null;
    const stderr = (error.stderr || "").toString().trim();
    fail(`git ${args.join(" ")} failed${stderr ? `: ${stderr}` : ""}`);
  }
}

function parseArgs(argv) {
  const opts = {
    range: null,
    from: null,
    to: null,
    ledger: null,
    ledgerSource: null,
    format: "text",
    output: null,
    driftOnly: false,
    maxFiles: null,
    maxTotalFiles: null,
    maxCommits: null,
    failOnDrift: false,
    validateLedger: false,
    help: false,
  };
  const valueFlags = new Map([
    ["--range", "range"],
    ["--from", "from"],
    ["--to", "to"],
    ["--ledger", "ledger"],
    ["--ledger-source", "ledgerSource"],
    ["--format", "format"],
    ["--output", "output"],
    ["--max-files", "maxFiles"],
    ["--max-total-files", "maxTotalFiles"],
    ["--max-commits", "maxCommits"],
  ]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "--drift-only") {
      opts.driftOnly = true;
    } else if (arg === "--fail-on-drift") {
      opts.failOnDrift = true;
    } else if (arg === "--validate-ledger") {
      opts.validateLedger = true;
    } else if (valueFlags.has(arg)) {
      const key = valueFlags.get(arg);
      const value = argv[i + 1];
      if (value === undefined) fail(`missing value for ${arg}`);
      i += 1;
      if (["maxFiles", "maxTotalFiles", "maxCommits"].includes(key)) {
        const n = Number.parseInt(value, 10);
        if (!Number.isFinite(n) || n < 0) fail(`invalid number for ${arg}: ${value}`);
        opts[key] = n;
      } else {
        opts[key] = value;
      }
    } else if (arg.startsWith("--") && arg.includes("=")) {
      const eq = arg.indexOf("=");
      const flag = arg.slice(0, eq);
      const value = arg.slice(eq + 1);
      if (!valueFlags.has(flag)) fail(`unknown option: ${flag}`);
      const key = valueFlags.get(flag);
      if (["maxFiles", "maxTotalFiles", "maxCommits"].includes(key)) {
        const n = Number.parseInt(value, 10);
        if (!Number.isFinite(n) || n < 0) fail(`invalid number for ${flag}: ${value}`);
        opts[key] = n;
      } else {
        opts[key] = value;
      }
    } else {
      fail(`unknown option: ${arg}\n\n${HELP}`);
    }
  }
  if (opts.format && !["text", "markdown", "json"].includes(opts.format)) {
    fail(`invalid --format: ${opts.format} (expected text, markdown, or json)`);
  }
  return opts;
}

function normalizeLedgerPath(p) {
  return p.replace(/^\.\//, "").replace(/\/+$/, "");
}

function loadLedger(file) {
  const errors = [];
  const warnings = [];
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    errors.push(`cannot read ledger ${file}: ${error.message}`);
    return { entries: [], errors, warnings, version: null };
  }
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.entries)) {
    errors.push(`ledger ${file} must be a JSON object with an "entries" array`);
    return { entries: [], errors, warnings, version: raw?.version ?? null };
  }
  const seen = new Map();
  const entries = [];
  raw.entries.forEach((entry, index) => {
    const where = `entries[${index}]`;
    if (!entry || typeof entry !== "object") {
      errors.push(`${where}: must be an object`);
      return;
    }
    if (typeof entry.upstream_path !== "string" || !entry.upstream_path.trim()) {
      errors.push(`${where}: "upstream_path" must be a non-empty string`);
      return;
    }
    const upstreamPath = normalizeLedgerPath(entry.upstream_path.trim());
    if (upstreamPath.startsWith("/") || upstreamPath.split("/").includes("..")) {
      errors.push(`${where}: invalid upstream_path "${entry.upstream_path}"`);
      return;
    }
    if (seen.has(upstreamPath)) {
      errors.push(`${where}: duplicate upstream_path "${upstreamPath}" (also at entries[${seen.get(upstreamPath)}])`);
      return;
    }
    seen.set(upstreamPath, index);
    if (!LEDGER_STATUSES.includes(entry.status)) {
      errors.push(`${where} (${upstreamPath}): invalid status "${entry.status}" (expected one of ${LEDGER_STATUSES.join(", ")})`);
      return;
    }
    let bloodPath = entry.blood_path ?? null;
    if (bloodPath !== null && typeof bloodPath !== "string") {
      errors.push(`${where} (${upstreamPath}): "blood_path" must be a string or null`);
      return;
    }
    if (typeof bloodPath === "string" && !bloodPath.trim()) bloodPath = null;
    const notes = entry.notes ?? "";
    if (typeof notes !== "string") {
      errors.push(`${where} (${upstreamPath}): "notes" must be a string`);
      return;
    }
    if (entry.status === "ported" && !bloodPath) {
      warnings.push(`${upstreamPath}: status is "ported" but blood_path is null`);
    }
    entries.push({ upstream_path: upstreamPath, status: entry.status, blood_path: bloodPath, notes });
  });
  return { entries, errors, warnings, version: raw.version ?? null };
}

function matchEntry(entries, filePath) {
  let best = null;
  for (const entry of entries) {
    const base = entry.upstream_path;
    const matches = filePath === base || filePath.startsWith(`${base}/`);
    if (matches && (!best || base.length > best.upstream_path.length)) best = entry;
  }
  return best;
}

function resolveCommit(rev, label) {
  const out = git(["rev-parse", "--verify", "--quiet", `${rev}^{commit}`], { allowFail: true });
  if (!out) {
    fail(
      `cannot resolve ${label} "${rev}" as a commit (fetch upstream first: git fetch upstream ${DEFAULT_UPSTREAM_BRANCH})`,
    );
  }
  return out.trim();
}

function defaultToRef() {
  for (const ref of [`upstream/${DEFAULT_UPSTREAM_BRANCH}`, `origin/${DEFAULT_UPSTREAM_BRANCH}`, "HEAD"]) {
    if (git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { allowFail: true })) return ref;
  }
  return "HEAD";
}

function readSyncState(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (raw && typeof raw.last_synced_sha === "string" && raw.last_synced_sha.trim()) return raw;
  } catch {
    // no state file (or unreadable); fall back to merge-base
  }
  return null;
}

function getChangedPaths(from, to) {
  const out = git(["diff", "--name-status", "-z", "--no-renames", "--no-color", from, to]);
  const tokens = out.split("\0");
  const changes = [];
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const status = tokens[i];
    const filePath = tokens[i + 1];
    if (!status || !filePath) continue;
    changes.push({ path: filePath, change: status.slice(0, 1) });
  }
  return changes;
}

function getCommits(from, to) {
  const out = git(["log", "--no-color", "--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s", `${from}..${to}`]);
  return out
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const [sha, short, author, date, subject] = line.split("\x1f");
      return { sha, short, author, date, subject };
    });
}

function shortSha(sha) {
  return (sha || "").slice(0, 7);
}

function buildReport({ from, to, ledger, ledgerPath, ledgerSource, opts }) {
  const entriesByPath = new Map();
  for (const entry of ledger.entries) {
    entriesByPath.set(entry.upstream_path, {
      ...entry,
      files: [],
      file_count: 0,
      drift: false,
      changed_while_in_progress: false,
      warnings: [],
    });
  }
  const changes = getChangedPaths(from, to);
  const unmapped = [];
  for (const change of changes) {
    const entry = matchEntry(ledger.entries, change.path);
    if (!entry) {
      unmapped.push(change);
      continue;
    }
    const bucket = entriesByPath.get(entry.upstream_path);
    bucket.files.push(change);
  }
  const touched = [];
  for (const entry of entriesByPath.values()) {
    entry.file_count = entry.files.length;
    if (entry.file_count === 0) continue;
    entry.drift = entry.status === "ported";
    entry.changed_while_in_progress = entry.status === "in-progress";
    if (entry.status === "ported" && !entry.blood_path) {
      entry.warnings.push('status is "ported" but blood_path is null');
    }
    touched.push(entry);
  }
  const byStatus = {};
  for (const status of [...LEDGER_STATUSES, "unmapped"]) {
    byStatus[status] = { entries: 0, files: 0 };
  }
  for (const entry of touched) {
    byStatus[entry.status].entries += 1;
    byStatus[entry.status].files += entry.file_count;
  }
  byStatus.unmapped.files = unmapped.length;

  const order = new Map(STATUS_ORDER.map((s, i) => [s, i]));
  touched.sort((a, b) => {
    const d = order.get(a.status) - order.get(b.status);
    if (d !== 0) return d;
    if (b.file_count !== a.file_count) return b.file_count - a.file_count;
    return a.upstream_path.localeCompare(b.upstream_path);
  });

  const commits = getCommits(from, to);
  const workflowFiles = changes.filter((c) => c.path.startsWith(WORKFLOW_PREFIX));
  const drift = touched.filter((e) => e.drift);
  const inProgress = touched.filter((e) => e.changed_while_in_progress);
  const warnings = [...ledger.warnings];

  return {
    version: 1,
    generated_at: new Date().toISOString(),
    range: {
      from,
      to,
      from_short: shortSha(from),
      to_short: shortSha(to),
      commit_count: commits.length,
    },
    ledger: {
      path: ledgerPath,
      source: ledgerSource || ledgerPath,
      version: ledger.version,
      entry_count: ledger.entries.length,
    },
    summary: {
      changed_paths: changes.length,
      commits: commits.length,
      by_status: byStatus,
      drift_count: drift.length,
      drift_entries: drift.map((e) => e.upstream_path),
      in_progress_changed: inProgress.map((e) => e.upstream_path),
      workflow_files: workflowFiles.map((c) => c.path),
    },
    commits,
    entries: touched,
    unmapped,
    workflow_files: workflowFiles,
    changed_paths: changes.map((c) => ({
      ...c,
      entry: matchEntry(ledger.entries, c.path)?.upstream_path ?? null,
    })),
    warnings,
  };
}

function statusLabel(status, drift = false) {
  if (status === "ported") return drift ? "ported (DRIFT)" : "ported";
  return status;
}

function renderText(report, opts) {
  const maxFiles = opts.maxFiles ?? 25;
  const maxCommits = opts.maxCommits ?? 15;
  const lines = [];
  const { range, summary } = report;
  lines.push(`Upstream range: ${range.from_short}..${range.to_short} (${range.commit_count} commits, ${summary.changed_paths} changed paths)`);
  lines.push(`Ledger: ${report.ledger.source} (${report.ledger.entry_count} entries)`);
  lines.push("");
  if (summary.changed_paths === 0) {
    lines.push("No upstream path changes in this range.");
  }
  lines.push("Summary:");
  for (const status of STATUS_ORDER) {
    const s = summary.by_status[status];
    if (status === "unmapped") {
      lines.push(`  unmapped      -             ${String(s.files).padStart(4)} files`);
    } else if (s.entries > 0) {
      const driftNote = status === "ported" ? "  <- DRIFT: needs re-port" : "";
      lines.push(`  ${status.padEnd(12)}  ${String(s.entries).padStart(2)} entries  ${String(s.files).padStart(4)} files${driftNote}`);
    }
  }
  const drift = report.entries.filter((e) => e.drift);
  const inProgress = report.entries.filter((e) => e.changed_while_in_progress);
  if (drift.length > 0) {
    lines.push("");
    lines.push("DRIFT - ported upstream paths changed upstream (needs re-port):");
    for (const entry of drift) {
      const blood = entry.blood_path ? ` (blood: ${entry.blood_path})` : " (blood_path missing!)";
      lines.push(`  ${entry.upstream_path}${blood} - ${entry.file_count} changed file(s)`);
      for (const f of entry.files.slice(0, maxFiles)) lines.push(`    ${f.change} ${f.path}`);
      if (entry.file_count > maxFiles) lines.push(`    ... and ${entry.file_count - maxFiles} more`);
    }
  }
  if (inProgress.length > 0) {
    lines.push("");
    lines.push("IN PROGRESS - upstream changed while porting (watch for scope drift):");
    for (const entry of inProgress) {
      const blood = entry.blood_path ? ` (blood: ${entry.blood_path})` : "";
      lines.push(`  ${entry.upstream_path}${blood} - ${entry.file_count} changed file(s)`);
      for (const f of entry.files.slice(0, maxFiles)) lines.push(`    ${f.change} ${f.path}`);
      if (entry.file_count > maxFiles) lines.push(`    ... and ${entry.file_count - maxFiles} more`);
    }
  }
  if (!opts.driftOnly) {
    lines.push("");
    lines.push("Changed paths by ledger entry:");
    for (const entry of report.entries) {
      const blood = entry.blood_path ? `  -> ${entry.blood_path}` : "";
      lines.push(
        `  [${statusLabel(entry.status, entry.drift).padEnd(14)}] ${entry.upstream_path.padEnd(42)} ${String(entry.file_count).padStart(4)} files${blood}`,
      );
    }
    if (report.unmapped.length > 0) {
      lines.push("");
      lines.push("Unmapped changed paths (no ledger entry):");
      for (const f of report.unmapped.slice(0, maxFiles * 2)) lines.push(`  ${f.change} ${f.path}`);
      if (report.unmapped.length > maxFiles * 2) {
        lines.push(`  ... and ${report.unmapped.length - maxFiles * 2} more`);
      }
    }
    if (report.workflow_files.length > 0) {
      lines.push("");
      lines.push("Workflow files changed (token/permission handling applies):");
      for (const f of report.workflow_files) lines.push(`  ${f.change} ${f.path}`);
    }
    lines.push("");
    lines.push(`Commits (${report.commits.length}${report.commits.length > maxCommits ? `, showing ${maxCommits}` : ""}):`);
    for (const c of report.commits.slice(0, maxCommits)) lines.push(`  ${c.short} ${c.subject}`);
    if (report.commits.length > maxCommits) lines.push(`  ... and ${report.commits.length - maxCommits} more`);
  }
  if (report.warnings.length > 0) {
    lines.push("");
    lines.push("Warnings:");
    for (const w of report.warnings) lines.push(`  - ${w}`);
  }
  return `${lines.join("\n")}\n`;
}

function renderMarkdown(report, opts) {
  const maxFiles = opts.maxFiles ?? 8;
  const maxTotalFiles = opts.maxTotalFiles ?? 250;
  const maxCommits = opts.maxCommits ?? 15;
  const { range, summary } = report;
  const lines = [];
  let listedFiles = 0;
  const capFiles = (files, entry) => {
    const remaining = Math.max(0, maxTotalFiles - listedFiles);
    const limit = Math.min(maxFiles, remaining);
    const shown = files.slice(0, limit);
    listedFiles += shown.length;
    const more = files.length - shown.length;
    return { shown, more };
  };
  lines.push(`### Upstream changes \`${range.from_short}\`..\`${range.to_short}\``);
  lines.push("");
  lines.push(`- **Commits:** ${summary.commits}`);
  lines.push(`- **Changed paths:** ${summary.changed_paths}`);
  lines.push(`- **Ledger:** \`${report.ledger.source}\` (${report.ledger.entry_count} entries)`);
  if (summary.changed_paths === 0) {
    lines.push("");
    lines.push("No upstream path changes in this range.");
    return `${lines.join("\n")}\n`;
  }
  lines.push("");
  lines.push("| Status | Entries | Files changed |");
  lines.push("| --- | ---: | ---: |");
  for (const status of STATUS_ORDER) {
    const s = summary.by_status[status];
    if (status === "unmapped") {
      if (s.files > 0) lines.push(`| unmapped | — | ${s.files} |`);
    } else if (s.entries > 0) {
      const label = status === "ported" ? (summary.drift_count > 0 ? "⚠️ ported (drift)" : "ported") : status;
      lines.push(`| ${label} | ${s.entries} | ${s.files} |`);
    }
  }
  const drift = report.entries.filter((e) => e.drift);
  const inProgress = report.entries.filter((e) => e.changed_while_in_progress);
  if (drift.length > 0) {
    lines.push("");
    lines.push("#### ⚠️ Drift — ported upstream paths changed (needs re-port)");
    lines.push("");
    for (const entry of drift) {
      const blood = entry.blood_path ? `\`${entry.blood_path}\`` : "_blood_path missing_";
      lines.push(`- **\`${entry.upstream_path}\`** → blood path: ${blood} — ${entry.file_count} changed file(s)`);
      const { shown, more } = capFiles(entry.files, entry);
      for (const f of shown) lines.push(`  - \`${f.change}\` \`${f.path}\``);
      if (more > 0) lines.push(`  - …and ${more} more (see the workflow run artifact for the full list)`);
    }
  }
  if (inProgress.length > 0) {
    lines.push("");
    lines.push("#### 🔄 In progress — upstream changed while porting");
    lines.push("");
    for (const entry of inProgress) {
      const blood = entry.blood_path ? ` → blood path: \`${entry.blood_path}\`` : "";
      lines.push(`- **\`${entry.upstream_path}\`**${blood} — ${entry.file_count} changed file(s)`);
      const { shown, more } = capFiles(entry.files, entry);
      for (const f of shown) lines.push(`  - \`${f.change}\` \`${f.path}\``);
      if (more > 0) lines.push(`  - …and ${more} more (see the workflow run artifact for the full list)`);
    }
  }
  if (!opts.driftOnly) {
    lines.push("");
    lines.push("#### Changed paths by ledger entry");
    lines.push("");
    lines.push("| Upstream path | Status | Files | Blood path |");
    lines.push("| --- | --- | ---: | --- |");
    for (const entry of report.entries) {
      const blood = entry.blood_path ? `\`${entry.blood_path}\`` : "—";
      const status = entry.drift ? "⚠️ ported (drift)" : entry.status;
      lines.push(`| \`${entry.upstream_path}\` | ${status} | ${entry.file_count} | ${blood} |`);
    }
    if (report.unmapped.length > 0) {
      lines.push("");
      lines.push(`#### Unmapped changed paths (no ledger entry): ${report.unmapped.length}`);
      lines.push("");
      const { shown, more } = capFiles(report.unmapped, null);
      for (const f of shown) lines.push(`- \`${f.change}\` \`${f.path}\``);
      if (more > 0) lines.push(`- …and ${more} more (see the workflow run artifact for the full list)`);
    }
    lines.push("");
    lines.push("<details>");
    lines.push(`<summary>Changed files by ledger entry (${summary.changed_paths} paths)</summary>`);
    lines.push("");
    for (const entry of report.entries) {
      const status = entry.drift ? "⚠️ ported (drift)" : entry.status;
      lines.push(`**\`${entry.upstream_path}\`** — ${status}, ${entry.file_count} file(s)`);
      const { shown, more } = capFiles(entry.files, entry);
      for (const f of shown) lines.push(`- \`${f.change}\` \`${f.path}\``);
      if (more > 0) lines.push(`- …and ${more} more (see the workflow run artifact for the full list)`);
      lines.push("");
    }
    if (report.unmapped.length > 0) {
      lines.push(`**Unmapped** — ${report.unmapped.length} file(s)`);
      const { shown, more } = capFiles(report.unmapped, null);
      for (const f of shown) lines.push(`- \`${f.change}\` \`${f.path}\``);
      if (more > 0) lines.push(`- …and ${more} more (see the workflow run artifact for the full list)`);
      lines.push("");
    }
    lines.push("</details>");
    if (report.workflow_files.length > 0) {
      lines.push("");
      lines.push("#### Workflow files changed upstream");
      lines.push("");
      for (const f of report.workflow_files) lines.push(`- \`${f.change}\` \`${f.path}\``);
    }
    lines.push("");
    lines.push(`#### Upstream commits (${report.commits.length}${report.commits.length > maxCommits ? `, showing ${maxCommits}` : ""})`);
    lines.push("");
    for (const c of report.commits.slice(0, maxCommits)) lines.push(`- \`${c.short}\` ${c.subject}`);
    if (report.commits.length > maxCommits) {
      lines.push(`- …and ${report.commits.length - maxCommits} more`);
    }
  }
  if (report.warnings.length > 0) {
    lines.push("");
    lines.push("#### Warnings");
    lines.push("");
    for (const w of report.warnings) lines.push(`- ${w}`);
  }
  return `${lines.join("\n")}\n`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  const root = git(["rev-parse", "--show-toplevel"]).trim();
  process.chdir(root);

  const ledgerPath = opts.ledger || DEFAULT_LEDGER;
  const ledger = loadLedger(path.resolve(root, ledgerPath));
  if (opts.validateLedger) {
    for (const warning of ledger.warnings) process.stderr.write(`warning: ${warning}\n`);
    if (ledger.errors.length > 0) {
      for (const error of ledger.errors) process.stderr.write(`error: ${error}\n`);
      process.stderr.write(`ledger invalid: ${ledger.errors.length} error(s)\n`);
      process.exit(1);
    }
    process.stdout.write(`ledger ok: ${ledger.entries.length} entries (${ledgerPath})\n`);
    return;
  }
  if (ledger.errors.length > 0) {
    for (const error of ledger.errors) process.stderr.write(`error: ${error}\n`);
    fail(`ledger ${ledgerPath} has ${ledger.errors.length} error(s)`, 1);
  }

  let fromRev = opts.from;
  let toRev = opts.to;
  if (opts.range) {
    const parts = opts.range.split("..");
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      fail(`invalid --range "${opts.range}" (expected <old>..<new>)`);
    }
    if (!fromRev) fromRev = parts[0];
    if (!toRev) toRev = parts[1];
  }
  if (!toRev) toRev = defaultToRef();
  const to = resolveCommit(toRev, "--to");
  if (!fromRev) {
    const state = readSyncState(path.resolve(root, DEFAULT_SYNC_STATE));
    if (state) {
      fromRev = state.last_synced_sha;
    } else {
      const mb = git(["merge-base", "HEAD", to], { allowFail: true });
      if (!mb) fail(`cannot determine a baseline range; pass --from/--range (no ${DEFAULT_SYNC_STATE} and no merge-base with ${to})`);
      fromRev = mb.trim();
    }
  }
  const from = resolveCommit(fromRev, "--from");

  const report = buildReport({
    from,
    to,
    ledger,
    ledgerPath,
    ledgerSource: opts.ledgerSource || ledgerPath,
    opts,
  });

  let output;
  if (opts.format === "json") {
    output = `${JSON.stringify(report, null, 2)}\n`;
  } else if (opts.format === "markdown") {
    output = renderMarkdown(report, opts);
  } else {
    output = renderText(report, opts);
  }
  if (opts.output) {
    fs.mkdirSync(path.dirname(path.resolve(root, opts.output)), { recursive: true });
    fs.writeFileSync(path.resolve(root, opts.output), output);
  } else {
    process.stdout.write(output);
  }
  if (opts.failOnDrift && report.summary.drift_count > 0) {
    process.stderr.write(`drift: ${report.summary.drift_count} ported entr${report.summary.drift_count === 1 ? "y" : "ies"} changed upstream\n`);
    process.exit(3);
  }
}

main();
