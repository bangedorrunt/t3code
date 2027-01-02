// Generates Blood descriptors and TS-oracle test vectors for the pinned ACP v1/v2 wire schemas
// (packages/effect-acp/src/_generated/schema.gen.ts and schema-v1.gen.ts).
//
// Run with Node 26 (native TS stripping) from the repo root:
//   node blood/packages/effect-acp/fixtures/generate_schemas.mts
// It imports `effect/Schema` and the upstream generated TS modules; in a checkout without
// node_modules, link packages/effect-acp/node_modules to an install that has effect 4.2.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Schema from "effect/Schema";
import * as V2 from "../../../../packages/effect-acp/src/_generated/schema.gen.ts";
import * as V1 from "../../../../packages/effect-acp/src/_generated/schema-v1.gen.ts";

const here = dirname(fileURLToPath(import.meta.url));
const outSrc = join(here, "..", "src");
const outFixtures = here;

type Ast = any;

function resolve(ast: Ast): Ast {
  let cur = ast;
  while (cur && cur._tag === "Suspend") cur = cur.thunk();
  return cur;
}

function filterPayload(ast: Ast, id: string): any {
  for (const check of ast.checks ?? []) {
    const rep = check.annotations?.representation;
    if (rep?.id === id) return rep.payload;
  }
  return undefined;
}

function stringInfo(ast: Ast): { min: number; max: number; pattern: string } {
  let min = 0;
  let max = 0;
  let pattern = "";
  for (const check of ast.checks ?? []) {
    const rep = check.annotations?.representation;
    if (!rep?.id) continue;
    if (rep.id === "effect/schema/isMinLength") min = rep.payload.minLength;
    else if (rep.id === "effect/schema/isMaxLength") max = rep.payload.maxLength;
    else if (rep.id === "effect/schema/isPattern") pattern = rep.payload.source;
    else throw new Error(`unsupported string check ${rep.id}`);
  }
  return { min, max, pattern };
}

function numberInfo(ast: Ast): { isInt: boolean; finite: boolean; hasMin: boolean; min: number; hasMax: boolean; max: number } {
  let isInt = false;
  let finite = false;
  let hasMin = false;
  let min = 0;
  let hasMax = false;
  let max = 0;
  for (const check of ast.checks ?? []) {
    const rep = check.annotations?.representation;
    if (!rep?.id) continue;
    if (rep.id === "effect/schema/isInt") isInt = true;
    else if (rep.id === "effect/schema/isFinite") finite = true;
    else if (rep.id === "effect/schema/isGreaterThanOrEqualTo") {
      hasMin = true;
      min = rep.payload.minimum;
    } else if (rep.id === "effect/schema/isLessThanOrEqualTo") {
      hasMax = true;
      max = rep.payload.maximum;
    } else throw new Error(`unsupported number check ${rep.id}`);
  }
  return { isInt, finite, hasMin, min, hasMax, max };
}

function buildModule(module: Record<string, any>, prefix: string) {
  const names = Object.keys(module).filter((name) => module[name]?.ast !== undefined).sort();
  const astByName = new Map<string, Ast>();
  const nameByAst = new Map<Ast, string>();
  for (const name of names) {
    const ast = resolve(module[name].ast);
    astByName.set(name, ast);
    if (!nameByAst.has(ast)) nameByAst.set(ast, name);
  }

  const patterns: string[] = [""];
  const patternIndex = new Map<string, number>();
  const patternCode = (source: string): number => {
    if (!source) return 0;
    const found = patternIndex.get(source);
    if (found !== undefined) return found;
    const idx = patterns.length;
    patterns.push(source);
    patternIndex.set(source, idx);
    return idx;
  };

  const emit = (ast: Ast, selfName: string | null): string => {
    ast = resolve(ast);
    if (!ast) throw new Error("missing AST");
    if (selfName !== null) {
      const named = nameByAst.get(ast);
      if (named !== undefined && named !== selfName) return `refn(${js(named)})`;
    }
    switch (ast._tag) {
      case "String": {
        const info = stringInfo(ast);
        return `strn(${info.min}u64, ${info.max}u64, ${patternCode(info.pattern)}u64)`;
      }
      case "Number": {
        const info = numberInfo(ast);
        if (info.isInt) return `intn(${info.hasMin}, ${f64(info.min)}, ${info.hasMax}, ${f64(info.max)})`;
        return `numn(${info.hasMin}, ${f64(info.min)}, ${info.hasMax}, ${f64(info.max)}, ${info.finite})`;
      }
      case "Boolean":
        return "booln()";
      case "Null":
        return "nulln()";
      case "Undefined":
        throw new Error("undefined AST unsupported");
      case "Literal": {
        if (typeof ast.literal === "string") return `lit_str(${js(ast.literal)})`;
        if (typeof ast.literal === "boolean") return `lit_bool(${ast.literal})`;
        if (typeof ast.literal === "number") return `lit_num(${f64(ast.literal)})`;
        throw new Error(`unsupported literal ${typeof ast.literal}`);
      }
      case "Objects": {
        if ((ast.propertySignatures?.length ?? 0) === 0 && (ast.indexSignatures?.length ?? 0) > 0) {
          const index = ast.indexSignatures[0];
          return `recn(${emit(index.parameter, selfName)}, ${emit(index.type, selfName)})`;
        }
        const fields: string[] = [];
        for (const prop of ast.propertySignatures ?? []) {
          const optional = prop.type?.context?.isOptional === true;
          fields.push(`fld(${js(prop.name)}, ${optional}, ${emit(prop.type, selfName)})`);
        }
        const rest = (ast.indexSignatures?.length ?? 0) > 0;
        if (rest) {
          const index = ast.indexSignatures[0];
          const keyAst = resolve(index.parameter);
          if (keyAst._tag !== "String" || resolve(index.type)._tag !== "Declaration") {
            throw new Error("unsupported rest signature");
          }
        }
        return `stn([${fields.join(", ")}], ${rest})`;
      }
      case "Union": {
        const members = (ast.types ?? []).map((t: Ast) => emit(t, selfName));
        return `unin([${members.join(", ")}])`;
      }
      case "Arrays": {
        const elem = ast.rest?.[0] ?? ast.elements?.[0];
        if (!elem) throw new Error("array without element");
        return `arrn(${emit(elem, selfName)})`;
      }
      case "Declaration": {
        const rep = ast.annotations?.representation?.id;
        if (rep === "effect/schema/Json") return "jsonn()";
        throw new Error(`unsupported declaration ${rep}`);
      }
      default:
        throw new Error(`unsupported AST tag ${ast._tag}`);
    }
  };

  const descriptors: string[] = [];
  const bodies: string[] = [];
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!;
    const ast = astByName.get(name)!;
    const body = emit(ast, name);
    bodies.push(`priv fn d_${i}() -> effect_acp.schema_runtime.Node {`);
    bodies.push(`    ${body}`);
    bodies.push(`}`);
    descriptors.push(`        ${js(name)} => .Some(d_${i}()),`);
  }

  const bodyLines: string[] = [];
  bodyLines.push(`// Generated by blood/packages/effect-acp/fixtures/generate_schemas.mts from`);
  bodyLines.push(`// packages/effect-acp/src/_generated/${prefix === "v2" ? "schema.gen.ts" : "schema-v1.gen.ts"}.`);
  bodyLines.push(`// Do not edit by hand.`);
  bodyLines.push(`namespace effect_acp.schema_${prefix}`);
  bodyLines.push("");
  bodyLines.push(`priv fn pat(code: u64) -> str {`);
  bodyLines.push(`    match code {`);
  for (let i = 0; i < patterns.length; i++) bodyLines.push(`        ${i}u64 => ${js(patterns[i])},`);
  bodyLines.push(`        _ => "",`);
  bodyLines.push(`    }`);
  bodyLines.push(`}`);
  bodyLines.push("");
  bodyLines.push(`priv fn strn(min_len: u64, max_len: u64, pat_code: u64) -> effect_acp.schema_runtime.Node {`);
  bodyLines.push(`    effect_acp.schema_runtime.n_str(min_len, max_len, pat(pat_code))`);
  bodyLines.push(`}`);
  bodyLines.push(`priv fn intn(has_min: bool, min: f64, has_max: bool, max: f64) -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.n_int(has_min, min, has_max, max) }`);
  bodyLines.push(`priv fn numn(has_min: bool, min: f64, has_max: bool, max: f64, finite: bool) -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.n_num(has_min, min, has_max, max, finite) }`);
  bodyLines.push(`priv fn booln() -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.n_bool() }`);
  bodyLines.push(`priv fn nulln() -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.n_null() }`);
  bodyLines.push(`priv fn jsonn() -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.n_json() }`);
  bodyLines.push(`priv fn lit_str(value: str) -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.lit_str(value) }`);
  bodyLines.push(`priv fn lit_bool(value: bool) -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.lit_bool(value) }`);
  bodyLines.push(`priv fn lit_num(value: f64) -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.lit_num(value) }`);
  bodyLines.push(`priv fn arrn(elem: effect_acp.schema_runtime.Node) -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.arr(elem) }`);
  bodyLines.push(`priv fn recn(key: effect_acp.schema_runtime.Node, value: effect_acp.schema_runtime.Node) -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.rec(key, value) }`);
  bodyLines.push(`priv fn fld(name: str, optional: bool, node: effect_acp.schema_runtime.Node) -> effect_acp.schema_runtime.Field { effect_acp.schema_runtime.fld(name, optional, node) }`);
  bodyLines.push(`priv fn stn(move fields: Vec<effect_acp.schema_runtime.Field>, rest_json: bool) -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.stn(move fields, rest_json) }`);
  bodyLines.push(`priv fn unin(move members: Vec<effect_acp.schema_runtime.Node>) -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.unin(move members) }`);
  bodyLines.push(`priv fn refn(name: str) -> effect_acp.schema_runtime.Node { effect_acp.schema_runtime.refn(name) }`);
  bodyLines.push("");
  for (const line of bodies) bodyLines.push(line);
  bodyLines.push("");
  bodyLines.push(`pub fn descriptor(name: str) -> Option<effect_acp.schema_runtime.Node> {`);
  bodyLines.push(`    match name {`);
  for (const line of descriptors) bodyLines.push(line);
  bodyLines.push(`        _ => .None,`);
  bodyLines.push(`    }`);
  bodyLines.push(`}`);
  bodyLines.push("");
  return { source: bodyLines.join("\n"), names, astByName, patterns };
}

function js(s: string): string {
  return JSON.stringify(s);
}

function f64(n: number): string {
  if (!Number.isFinite(n)) throw new Error("non-finite number");
  if (Number.isInteger(n)) return `${n}.0`;
  return String(n);
}

// ---------------------------------------------------------------------------
// Sample generation + TS oracle validation
// ---------------------------------------------------------------------------

function sampleAst(ast: Ast, depth: number, stack: Set<Ast>, nameByAst: Map<Ast, string>): any | undefined {
  ast = resolve(ast);
  if (!ast || depth > 24) return undefined;
  switch (ast._tag) {
    case "String": {
      const info = stringInfo(ast);
      let value = "sample";
      if (info.pattern) {
        if (info.pattern.startsWith("^[A-Z]{3}$")) value = "ABC";
        else if (info.pattern.startsWith("^(?!(?:")) {
          const excluded = [...info.pattern.matchAll(/\\x([0-9a-fA-F]{2})|([A-Za-z0-9_]+)/g)].map((m) =>
            m[1] ? String.fromCharCode(parseInt(m[1], 16)) : m[2],
          );
          const blocked = new Set<string>();
          // Extract the literal alternatives between the lookahead and the closing paren.
          const inside = info.pattern.slice("^(?!(?:".length, info.pattern.indexOf(")$"));
          for (const alt of inside.split("|")) {
            const decoded = alt.replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
            blocked.add(decoded);
          }
          value = "custom_value";
          while (blocked.has(value)) value += "_x";
          void excluded;
        } else {
          throw new Error(`unsupported pattern ${info.pattern}`);
        }
      }
      while (value.length < info.min) value += "a";
      if (info.max > 0 && value.length > info.max) value = value.slice(0, info.max);
      return value;
    }
    case "Number": {
      const info = numberInfo(ast);
      if (info.isInt) {
        let n = 1;
        if (info.hasMin && n < info.min) n = Math.ceil(info.min);
        if (info.hasMax && n > info.max) n = Math.floor(info.max);
        if (info.hasMin && n < info.min) return undefined;
        return n;
      }
      let n = 1.5;
      if (info.hasMin && n < info.min) n = info.min;
      if (info.hasMax && n > info.max) n = info.max;
      return n;
    }
    case "Boolean":
      return true;
    case "Null":
      return null;
    case "Literal":
      return ast.literal;
    case "Objects": {
      if ((ast.propertySignatures?.length ?? 0) === 0 && (ast.indexSignatures?.length ?? 0) > 0) {
        return { key: sampleAst(ast.indexSignatures[0].type, depth + 1, stack, nameByAst) ?? null };
      }
      const out: Record<string, any> = {};
      for (const prop of ast.propertySignatures ?? []) {
        const optional = prop.type?.context?.isOptional === true;
        const value = sampleAst(prop.type, depth + 1, stack, nameByAst);
        if (value === undefined) {
          if (optional) continue;
          return undefined;
        }
        out[prop.name] = value;
      }
      return out;
    }
    case "Union": {
      for (const member of ast.types ?? []) {
        const value = sampleAst(member, depth, stack, nameByAst);
        if (value !== undefined) return value;
      }
      return undefined;
    }
    case "Arrays": {
      const elem = ast.rest?.[0] ?? ast.elements?.[0];
      const value = sampleAst(elem, depth + 1, stack, nameByAst);
      return value === undefined ? [] : [value];
    }
    case "Declaration": {
      const rep = ast.annotations?.representation?.id;
      if (rep === "effect/schema/Json") return { meta: "value" };
      throw new Error(`unsupported declaration ${rep}`);
    }
    case "Suspend": {
      return sampleAst(resolve(ast), depth, stack, nameByAst);
    }
    case "Ref": {
      return undefined;
    }
    default:
      throw new Error(`sample unsupported ${ast._tag}`);
  }
}

// AST references are inlined in this Effect version (Suspend thunks resolve to shared ASTs),
// so recursion is caught by tracking the resolved AST in the current path.
function sampleNode(ast: Ast, nameByAst: Map<Ast, string>): any | undefined {
  const active = new Set<Ast>();
  const go = (node: Ast, depth: number): any | undefined => {
    node = resolve(node);
    if (!node || depth > 24) return undefined;
    if (active.has(node)) return undefined;
    // For a struct/union that is recursive, try skipping optional fields on re-entry.
    active.add(node);
    try {
      switch (node._tag) {
        case "Objects": {
          if ((node.propertySignatures?.length ?? 0) === 0 && (node.indexSignatures?.length ?? 0) > 0) {
            const inner = go(node.indexSignatures[0].type, depth + 1);
            return inner === undefined ? {} : { key: inner };
          }
          const out: Record<string, any> = {};
          for (const prop of node.propertySignatures ?? []) {
            const optional = prop.type?.context?.isOptional === true;
            const value = go(prop.type, depth + 1);
            if (value === undefined) {
              if (optional) continue;
              return undefined;
            }
            out[prop.name] = value;
          }
          return out;
        }
        case "Union": {
          for (const member of node.types ?? []) {
            const value = go(member, depth);
            if (value !== undefined) return value;
          }
          return undefined;
        }
        case "Arrays": {
          const elem = node.rest?.[0] ?? node.elements?.[0];
          const value = go(elem, depth + 1);
          return value === undefined ? [] : [value];
        }
        case "Declaration": {
          const rep = node.annotations?.representation?.id;
          if (rep === "effect/schema/Json") return {};
          throw new Error(`unsupported declaration ${rep}`);
        }
        default:
          return sampleAst(node, depth, active, nameByAst);
      }
    } finally {
      active.delete(node);
    }
  };
  return go(ast, 0);
}

function parseSchemaError(fn: () => any): { ok: true; value: any } | { ok: false; error: string } {
  try {
    return { ok: true, value: fn() };
  } catch (error: any) {
    return { ok: false, error: error?._tag ?? String(error).slice(0, 80) };
  }
}

function decodeSync(schema: any, input: any): { ok: true; value: any } | { ok: false; error: string } {
  return parseSchemaError(() => Schema.decodeUnknownSync(schema)(input));
}

function mutateInvalid(ast: Ast, sample: any, nameByAst: Map<Ast, string>): Array<{ input: any; reason: string }> {
  const out: Array<{ input: any; reason: string }> = [];
  const root = resolve(ast);
  if (root._tag === "Objects") {
    const props = root.propertySignatures ?? [];
    const required = props.filter((p: any) => p.type?.context?.isOptional !== true);
    if (required.length > 0 && sample && typeof sample === "object" && !Array.isArray(sample)) {
      const copy = structuredClone(sample);
      delete copy[required[0].name];
      out.push({ input: copy, reason: `missing-${required[0].name}` });
    }
    const first = props[0];
    if (first && sample && typeof sample === "object" && !Array.isArray(sample)) {
      const copy = structuredClone(sample);
      const resolved = resolve(first.type);
      if (resolved._tag === "String") copy[first.name] = 123;
      else if (resolved._tag === "Number") copy[first.name] = "not-a-number";
      else if (resolved._tag === "Boolean") copy[first.name] = "not-a-bool";
      else if (resolved._tag === "Arrays") copy[first.name] = "not-an-array";
      else if (resolved._tag === "Objects") copy[first.name] = "not-an-object";
      else copy[first.name] = { unexpected: true };
      out.push({ input: copy, reason: `wrong-type-${first.name}` });
    }
  } else if (root._tag === "String") {
    const info = stringInfo(root);
    if (info.min > 0) out.push({ input: "", reason: "too-short" });
    if (info.pattern.startsWith("^[A-Z]{3}$")) out.push({ input: "abc", reason: "pattern" });
    if (info.pattern.startsWith("^(?!(?:")) {
      const inside = info.pattern.slice("^(?!(?:".length, info.pattern.indexOf(")$"));
      const first = inside.split("|")[0]!.replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
      out.push({ input: first, reason: "pattern-excluded" });
    }
  } else if (root._tag === "Number") {
    const info = numberInfo(root);
    if (info.isInt) out.push({ input: 1.5, reason: "not-int" });
    if (info.hasMin && info.min >= 0) out.push({ input: -1, reason: "below-min" });
    if (info.hasMax) out.push({ input: info.max + 1, reason: "above-max" });
    if (info.finite) out.push({ input: "not-a-number", reason: "not-number" });
  } else if (root._tag === "Boolean") {
    out.push({ input: "true", reason: "wrong-type" });
  } else if (root._tag === "Union") {
    out.push({ input: 12345, reason: "union-wrong-type" });
  } else if (root._tag === "Arrays") {
    out.push({ input: {}, reason: "array-wrong-type" });
  }
  return out;
}

function generateVectors(module: Record<string, any>, names: string[], astByName: Map<string, Ast>, nameByAst: Map<Ast, string>) {
  const valid: any[] = [];
  const invalid: any[] = [];
  const skipped: string[] = [];
  for (const name of names) {
    const schema = module[name];
    const ast = astByName.get(name)!;
    const sampled = sampleNode(ast, nameByAst);
    let decoded: any;
    if (sampled !== undefined) {
      const res = decodeSync(schema, sampled);
      if (res.ok) decoded = res.value;
    }
    if (sampled === undefined || decoded === undefined) {
      // Try simple fallbacks for schemas our sampler cannot build (e.g. recursive required fields).
      const fallbacks = [{}, [], "sample", 0, true, null, { type: "other" }];
      for (const fb of fallbacks) {
        const res = decodeSync(schema, fb);
        if (res.ok) {
          valid.push({ schema: name, input: JSON.stringify(fb), decoded: JSON.stringify(res.value) });
          break;
        }
      }
      if (!valid.some((v) => v.schema === name)) skipped.push(name);
    } else {
      valid.push({ schema: name, input: JSON.stringify(sampled), decoded: JSON.stringify(decoded) });
    }
    const base = decoded ?? {};
    for (const mut of mutateInvalid(ast, base, nameByAst)) {
      const res = decodeSync(schema, mut.input);
      if (!res.ok) {
        const key = `${name}\n${JSON.stringify(mut.input)}`;
        if (!invalid.some((v) => `${v.schema}\n${v.input}` === key)) {
          invalid.push({ schema: name, input: JSON.stringify(mut.input), reason: mut.reason });
        }
      }
    }
  }
  return { valid, invalid, skipped };
}

const v2 = buildModule(V2, "v2");
const v1 = buildModule(V1, "v1");
mkdirSync(outSrc, { recursive: true });
writeFileSync(join(outSrc, "schema_v2.blood"), v2.source);
writeFileSync(join(outSrc, "schema_v1.blood"), v1.source);

const vectorsV2 = generateVectors(V2, v2.names, v2.astByName, v2.nameByAst);
const vectorsV1 = generateVectors(V1, v1.names, v1.astByName, v1.nameByAst);

// Curated vectors mirroring the upstream schema tests and the pinned antigravity fixture.
const curated: any[] = [];
const addCurated = (version: string, schemaName: string, input: any, expectValid: boolean) => {
  const mod = version === "v1" ? V1 : V2;
  const res = decodeSync(mod[schemaName], input);
  if (res.ok !== expectValid) throw new Error(`curated vector mismatch ${version}.${schemaName} ${JSON.stringify(input)} expected ${expectValid}`);
  curated.push({ version, schema: schemaName, input: JSON.stringify(input), valid: expectValid, decoded: res.ok ? JSON.stringify(res.value) : null });
};
addCurated("v2", "ContentBlock", { type: "text", text: "hello" }, true);
addCurated("v2", "ContentBlock", { type: "text" }, false);
addCurated("v2", "ContentBlock", { type: "image", data: "aGVsbG8=" }, false);
addCurated("v2", "ContentBlock", { type: "future_content", payload: { value: 1 } }, true);
const titledForm = (anyOf: any[]) => ({
  sessionId: "session-1",
  mode: "form",
  message: "Pick areas",
  requestedSchema: {
    type: "object",
    properties: { areas: { type: "array", minItems: 1, items: { anyOf } } },
    required: ["areas"],
  },
});
for (const version of ["v1", "v2"]) {
  addCurated(
    version,
    "CreateElicitationRequest",
    titledForm([
      { const: "api", title: "API", description: "Server routes" },
      { const: "ui", title: "Interface" },
    ]),
    true,
  );
  addCurated(version, "CreateElicitationRequest", titledForm([{ const: "api" }]), false);
}
for (const type of [undefined, null, "future_tag", 1]) {
  const req: any = { sessionId: "session-1", configId: "model", value: "fast" };
  if (type !== undefined) req.type = type;
  addCurated("v1", "SetSessionConfigOptionRequest", req, true);
}
addCurated("v1", "SetSessionConfigOptionRequest", { sessionId: "session-1", configId: "model", value: "fast", type: "boolean" }, false);
addCurated("v1", "SetSessionConfigOptionRequest", { sessionId: "session-1", configId: "model", value: true, type: "boolean" }, true);
const antigravity = JSON.parse(readFileSync(join(here, "..", "..", "..", "..", "packages", "effect-acp", "test", "fixtures", "antigravity-initialize.json"), "utf8"));
addCurated("v1", "InitializeResponse", antigravity, true);

const fixture = {
  provenance: {
    generator: "blood/packages/effect-acp/fixtures/generate_schemas.mts",
    sources: [
      "packages/effect-acp/src/_generated/schema.gen.ts",
      "packages/effect-acp/src/_generated/schema-v1.gen.ts",
      "packages/effect-acp/test/fixtures/antigravity-initialize.json",
    ],
  },
  counts: {
    v2: { schemas: v2.names.length, valid: vectorsV2.valid.length, invalid: vectorsV2.invalid.length, skipped: vectorsV2.skipped.length },
    v1: { schemas: v1.names.length, valid: vectorsV1.valid.length, invalid: vectorsV1.invalid.length, skipped: vectorsV1.skipped.length },
    curated: curated.length,
  },
  v2: { valid: vectorsV2.valid, invalid: vectorsV2.invalid, skipped: vectorsV2.skipped },
  v1: { valid: vectorsV1.valid, invalid: vectorsV1.invalid, skipped: vectorsV1.skipped },
  curated,
};
writeFileSync(join(outFixtures, "acp_schema_vectors.json"), JSON.stringify(fixture, null, 1) + "\n");
console.log(JSON.stringify(fixture.counts));
if (vectorsV2.skipped.length) console.log("v2 skipped:", vectorsV2.skipped.slice(0, 20));
if (vectorsV1.skipped.length) console.log("v1 skipped:", vectorsV1.skipped.slice(0, 20));
