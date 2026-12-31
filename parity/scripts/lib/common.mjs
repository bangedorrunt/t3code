import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const repoRoot = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)));
export const parityDir = path.join(repoRoot, "parity");
export const goldensDir = path.join(parityDir, "goldens");

export const SOURCE_TREE_PATHS = [
  "packages/contracts/src",
  "packages/shared/src",
  "packages/client-runtime/stories",
  "packages/client-runtime/src",
  "packages/provider-testing/src",
  "apps/server/src/persistence",
  "apps/server/src/orchestration-v2",
  "apps/server/replays",
  "apps/server/stories",
  "apps/server/testkit",
  "apps/server/src",
];

export function git(args, options = {}) {
  return execFileSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    ...options,
  }).trimEnd();
}

export function gitTry(args) {
  try {
    return git(args);
  } catch {
    return undefined;
  }
}

export function listTrackedFiles() {
  const out = execFileSync("git", ["ls-files", "-z"], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  return out.split("\0").filter(Boolean);
}

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

export function readText(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), "utf8");
}

export function readJson(relPath) {
  return JSON.parse(readText(relPath));
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function writeJson(relPath, value, options = {}) {
  const filePath = path.isAbsolute(relPath) ? relPath : path.join(repoRoot, relPath);
  ensureDir(path.dirname(filePath));
  const pretty = options.pretty ?? false;
  const text = JSON.stringify(value, null, pretty ? 2 : 0) + "\n";
  fs.writeFileSync(filePath, text);
  return { bytes: Buffer.byteLength(text), sha256: sha256(text) };
}

export function writeText(relPath, text) {
  const filePath = path.isAbsolute(relPath) ? relPath : path.join(repoRoot, relPath);
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, text);
  return { bytes: Buffer.byteLength(text), sha256: sha256(text) };
}

export function writeGolden(relPath, value, options = {}) {
  return writeJson(path.join(goldensDir, relPath), value, options);
}

/** Same rule as packages/contracts/src/canonicalDigest.ts canonicalizeJson. */
export function canonicalizeJson(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }
  const record = value;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`).join(",")}}`;
}

export function sourceProvenance() {
  const sourcePaths = SOURCE_TREE_PATHS.filter(
    (p) => gitTry(["rev-parse", "--verify", `HEAD:${p}`]) !== undefined,
  );
  const sourceTrees = {};
  for (const p of sourcePaths) {
    sourceTrees[p] = git(["rev-parse", `HEAD:${p}`]);
  }
  const sourceCommit = gitTry(["log", "-1", "--format=%H", "--", ...sourcePaths]) ?? git(["rev-parse", "HEAD"]);
  const sourceCommitDate =
    gitTry(["log", "-1", "--format=%cI", "--", ...sourcePaths]) ?? git(["show", "-s", "--format=%cI", "HEAD"]);
  return {
    fork: "https://github.com/bangedorrunt/t3code",
    upstream: "https://github.com/pingdotgg/t3code",
    branch: gitTry(["rev-parse", "--abbrev-ref", "HEAD"]) ?? "HEAD",
    sourceCommit,
    sourceCommitDate,
    sourceTrees,
  };
}

export function loadEffectModule(subpath, anchorRel = "packages/contracts/package.json") {
  const require = createRequire(path.join(repoRoot, anchorRel));
  const resolved = require.resolve(subpath);
  return import(pathToFileURL(resolved).href);
}

export async function loadSchema() {
  return await loadEffectModule("effect/Schema");
}

export async function loadContractsModule(relPath) {
  return import(pathToFileURL(path.join(repoRoot, relPath)).href);
}

export function astTag(schema) {
  const ast = schema?.ast;
  if (!ast) return "Unknown";
  return ast._tag ?? "Unknown";
}

export function tryJsonSchema(schema, Schema) {
  try {
    const doc = Schema.toJsonSchemaDocument(schema);
    const canonical = canonicalizeJson(doc);
    return {
      ok: true,
      sha256: sha256(canonical),
      bytes: Buffer.byteLength(canonical),
      doc,
    };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

export function literalValues(ast) {
  if (!ast) return [];
  if (ast._tag === "Literal") return [ast.literal];
  if (ast._tag === "Literals") return [...ast.literals];
  if (ast._tag === "Union") {
    const children = ast.types ?? ast.members ?? [];
    return children.flatMap((member) => literalValues(member));
  }
  return [];
}

export function unionMembers(schema) {
  if (!schema) return [];
  if (Array.isArray(schema.members)) return schema.members;
  const ast = schema.ast;
  if (ast?._tag === "Union") {
    return (ast.types ?? ast.members ?? []).map((member) => ({ ast: member }));
  }
  return [];
}

export function discriminantValues(schema, fieldName) {
  const ast = schema?.ast;
  if (!ast) return [];
  if (ast._tag === "Union") {
    const members = unionMembers(schema);
    return members.flatMap((member) => discriminantValues(member, fieldName));
  }
  const fields = ast.fields ?? schema?.fields;
  if (!fields) return [];
  const field = fields[fieldName];
  if (!field) return [];
  return literalValues(field.ast ?? field);
}

export function fieldNames(schema) {
  const ast = schema?.ast;
  if (!ast) return [];
  if (ast._tag === "Objects" || ast._tag === "Struct") {
    const fields = ast.fields ?? schema.fields ?? {};
    return Object.keys(fields);
  }
  if (ast._tag === "Union") {
    return [...new Set(unionMembers(schema).flatMap((member) => fieldNames(member)))];
  }
  return [];
}

/** Strip comments from a JS/TS source slice, preserving strings and newlines. */
export function stripComments(source) {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      out += c;
      i++;
      while (i < source.length) {
        const ch = source[i];
        out += ch;
        if (ch === "\\") {
          if (i + 1 < source.length) {
            out += source[i + 1];
            i += 2;
            continue;
          }
        }
        i++;
        if (ch === quote) break;
      }
      continue;
    }
    if (c === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

export function skipString(source, i) {
  const quote = source[i];
  i++;
  while (i < source.length) {
    if (source[i] === "\\") {
      i += 2;
      continue;
    }
    if (source[i] === quote) return i + 1;
    i++;
  }
  return i;
}

export function findMatching(source, start, open, close) {
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    const c = source[i];
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(source, i) - 1;
      continue;
    }
    if (c === "/" && (source[i + 1] === "/" || source[i + 1] === "*")) {
      if (source[i + 1] === "/") {
        while (i < source.length && source[i] !== "\n") i++;
      } else {
        i += 2;
        while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i++;
        i++;
      }
      continue;
    }
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function splitTopLevel(source) {
  const parts = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(source, i) - 1;
      continue;
    }
    if (c === "/" && (source[i + 1] === "/" || source[i + 1] === "*")) {
      if (source[i + 1] === "/") {
        while (i < source.length && source[i] !== "\n") i++;
      } else {
        i += 2;
        while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i++;
        i++;
      }
      continue;
    }
    if ("({[".includes(c)) depth++;
    else if (")}]".includes(c)) depth--;
    else if (c === "," && depth === 0) {
      parts.push(source.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(source.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

export function lineOf(relPath, pattern) {
  const text = readText(relPath);
  const lines = text.split("\n");
  const re = pattern instanceof RegExp ? pattern : new RegExp(pattern);
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) return i + 1;
  }
  return null;
}

export function ensureContractsDeps() {
  const missing = [];
  for (const pkg of ["effect"]) {
    try {
      createRequire(path.join(repoRoot, "packages/contracts/package.json")).resolve(pkg);
    } catch {
      missing.push(pkg);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `Missing contracts dependencies (${missing.join(", ")}). Run:\n` +
        `  corepack pnpm install --filter @t3tools/contracts... --ignore-scripts --frozen-lockfile`,
    );
  }
}
