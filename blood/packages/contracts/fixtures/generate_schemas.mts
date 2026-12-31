// Generates tier-2 contracts schema descriptors (Blood source), fixtures, and parity data
// from the real Effect Schema ASTs in packages/contracts/src.
//
// Run through generate.mts (node blood/packages/contracts/fixtures/generate.mts).

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, "..", "..", "..", "..", "packages", "contracts", "src");
const bloodSrcDir = join(here, "..", "src");
const parityDir = join(here, "..", "..", "..", "..", "parity", "goldens", "L1-contracts");

const TARGET_MODULES = [
  "auth",
  "provider",
  "providerInstance",
  "providerRuntime",
  "usage",
  "providerUsageLimits",
  "environment",
  "settings",
  "keybindings",
  "managedPolicy",
  "clientRpcPermissions",
] as const;
const TARGET_MODULE_SET = new Set<string>(TARGET_MODULES);
const EXTRA_ROOT_NAMES = [
  "git.GitPreparePullRequestThreadInput",
  "git.GitRunStackedActionInput",
  "peerLink.PeerLinkLinkPairingInput",
];
const STRIPPED_SCHEMA_NAMES = [
  "settings.AgentFeedbackMode",
  "settings.ObservabilitySettings",
  "settings.TelemetryTier",
];
const STRIPPED_SCHEMA_SET = new Set(STRIPPED_SCHEMA_NAMES);
const STRIPPED_FIELDS: Record<string, string[]> = {
  "settings.ClientSettingsSchema": ["telemetryTier", "telemetryTierUpdatedAt"],
  "settings.ClientServerSettingsPatch": ["agentFeedback", "observability"],
  "settings.ServerSettings": ["agentFeedback", "telemetryTier", "telemetryTierUpdatedAt", "observability"],
  "settings.ServerSettingsFullWire": ["agentFeedback", "telemetryTier", "telemetryTierUpdatedAt", "observability"],
  "settings.ServerSettingsPatch": ["agentFeedback", "telemetryTier", "telemetryTierUpdatedAt", "observability"],
  "settings.ServerSettingsUpdateResult": ["agentFeedback", "telemetryTier", "telemetryTierUpdatedAt", "observability"],
  "environment.ExecutionEnvironmentCapabilities": ["otlpEndpointCheck", "agentFeedback", "telemetryTiers"],
  "managedPolicy.ManagedPolicyLimits": ["telemetry"],
  "managedPolicy.ManagedPolicySummaryLimits": ["telemetry"],
};

function writeJson(name: string, data: unknown) {
  writeFileSync(join(here, name), JSON.stringify(data, null, 2) + "\n");
}

function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`).join(",")}}`;
}

function parseJsonText(text: string): unknown {
  return JSON.parse(text);
}

// ---------------------------------------------------------------------------
// Model conversion for expected decoded/encoded JSON
// ---------------------------------------------------------------------------

function toModelJson(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Object.is(value, -0) ? 0 : value;
  if (typeof value === "bigint") return Number(value);
  if (DateTime.isDateTime(value)) return DateTime.formatIso(value);
  if (Duration.isDuration(value)) return Duration.toMillis(value);
  if (Redacted.isRedacted(value)) return Redacted.value(value);
  if (value instanceof Error) {
    const ownNames = Object.getOwnPropertyNames(value);
    const enumerableKeys = Object.keys(value);
    const structLike =
      ownNames.includes("_tag") || enumerableKeys.some((key) => key !== "stack" && key !== "message");
    if (structLike) {
      const out: Record<string, unknown> = {};
      for (const key of enumerableKeys) {
        const converted = toModelJson((value as any)[key]);
        if (converted !== undefined) out[key] = converted;
      }
      if (ownNames.includes("message") && !("message" in out)) {
        const converted = toModelJson((value as any).message);
        if (converted !== undefined) out.message = converted;
      }
      if (Object.prototype.hasOwnProperty.call(value, "cause") && (value as any).cause !== undefined) {
        out.cause = toModelJson((value as any).cause);
      }
      return out;
    }
    const out: Record<string, unknown> = {
      name: typeof (value as any).name === "string" ? (value as any).name : "Error",
      message: value.message,
    };
    if ((value as any).cause !== undefined) out.cause = toModelJson((value as any).cause);
    return out;
  }
  if (Array.isArray(value)) return value.map((item) => toModelJson(item));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const converted = toModelJson(entry);
      if (converted !== undefined) out[key] = converted;
    }
    return out;
  }
  return String(value);
}

function toModelJsonForAst(value: unknown, ast: any): unknown {
  if (
    value instanceof Error &&
    ast?._tag === "Declaration" &&
    ast.typeParameters?.[0]?._tag === "Objects" &&
    Array.isArray(ast.typeParameters[0].propertySignatures)
  ) {
    const out: Record<string, unknown> = {};
    for (const prop of ast.typeParameters[0].propertySignatures) {
      const name = String(prop.name);
      let raw: unknown;
      if (name === "cause") {
        raw = (value as any).cause;
      } else if (Object.prototype.hasOwnProperty.call(value, name) || (value as any)[name] !== undefined) {
        raw = (value as any)[name];
      }
      if (raw !== undefined) {
        const converted = toModelJson(raw);
        if (converted !== undefined) out[name] = converted;
      }
    }
    return out;
  }
  return toModelJson(value);
}

function stripRootFields(value: unknown, fields: string[] | undefined): unknown {
  if (!fields || fields.length === 0) return value;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!fields.includes(key)) out[key] = entry;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Load all contracts schemas
// ---------------------------------------------------------------------------

type Entry = {
  name: string;
  module: string;
  exportName: string;
  schema: any;
  ast: any;
};

const mods: Record<string, any> = {};
for (const file of readdirSync(srcDir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).sort()) {
  try {
    mods[file] = await import(pathToFileURL(join(srcDir, file)).href);
  } catch (error) {
    console.warn(`skip module ${file}: ${(error as Error).message.slice(0, 100)}`);
  }
}

const allEntries: Entry[] = [];
for (const file of Object.keys(mods).sort()) {
  const moduleName = file.replace(/\.ts$/, "");
  const mod = mods[file];
  for (const [exportName, value] of Object.entries(mod)) {
    let isSchema = false;
    try {
      isSchema = Schema.isSchema(value);
    } catch {
      isSchema = false;
    }
    if (!isSchema) continue;
    const schema = value as any;
    allEntries.push({
      name: `${moduleName}.${exportName}`,
      module: moduleName,
      exportName,
      schema,
      ast: schema.ast,
    });
  }
}
const entryByName = new Map(allEntries.map((entry) => [entry.name, entry]));
for (const required of [...STRIPPED_SCHEMA_NAMES, ...EXTRA_ROOT_NAMES]) {
  if (!entryByName.has(required)) throw new Error(`missing required schema ${required}`);
}

const targetEntries = allEntries
  .filter((entry) => TARGET_MODULE_SET.has(entry.module) && !STRIPPED_SCHEMA_SET.has(entry.name))
  .sort((a, b) => a.name.localeCompare(b.name));
const targetNameSet = new Set(targetEntries.map((entry) => entry.name));
const allTargetExportedEntries = allEntries.filter((entry) => TARGET_MODULE_SET.has(entry.module));

// Canonical exported name per AST: prefer kept target names, then external non-stripped names.
const astCandidates = new Map<any, Entry[]>();
for (const entry of allEntries) {
  const list = astCandidates.get(entry.ast) ?? [];
  list.push(entry);
  astCandidates.set(entry.ast, list);
}
const astCanonicalName = new Map<any, string>();
for (const [ast, candidates] of astCandidates) {
  const rank = (entry: Entry) => {
    if (targetNameSet.has(entry.name)) return 0;
    if (STRIPPED_SCHEMA_SET.has(entry.name)) return 2;
    return 1;
  };
  const sorted = [...candidates].sort((a, b) => {
    const diff = rank(a) - rank(b);
    return diff !== 0 ? diff : a.name.localeCompare(b.name);
  });
  astCanonicalName.set(ast, sorted[0].name);
}

// ---------------------------------------------------------------------------
// AST -> Blood descriptor expressions
// ---------------------------------------------------------------------------

const TRIM = {
  Raw: 0,
  Trimmed: 1,
  TrimmedNonEmpty: 2,
  NonBlank: 3,
  CliArgs: 4,
  GitRef: 5,
  DateTimeUtc: 6,
  Redacted: 7,
} as const;
const STR_CHECK = {
  None: 0,
  NonBlank: 1,
  HttpsUrl: 2,
  UrlHttpNoAuth: 3,
  DeviceHostId: 4,
  McpServerName: 5,
} as const;
const PATTERN = {
  None: 0,
  LowerSlug: 1,
  ScriptId: 2,
  DriverSlug: 3,
  ProviderSlug: 4,
  EnvVarName: 5,
  NoNewlines: 6,
  HttpUrlPrefix: 7,
  LowerId: 8,
  ImageMime: 9,
  PngDataUrl: 10,
  NotImageOrFile: 11,
  AppId: 12,
  AutoCompactWindow: 13,
  GpuAccel: 14,
  McpServerName: 15,
  NoWhitespaceDash: 16,
  HttpUrlExact: 17,
  TimeHm: 18,
  NoControlChars: 19,
  ModelRoute: 20,
  DateDay: 21,
  HttpsUrl: 22,
} as const;
const ARRAY_CHECK = { None: 0, Attachments: 1, SpeechCustomWords: 2, UniqueHostIds: 3 } as const;
const OBJECT_CHECK = {
  None: 0,
  ManagedPolicyRemoteExclusive: 1,
  SnapShotKeyChord: 2,
  EasHostIdle: 3,
  ViewportArea: 4,
  SnapShotAccessibility: 5,
} as const;
const TRANSFORM = {
  Default: 0,
  DefaultKey: 1,
  FcOptional: 2,
  FcNullable: 3,
  FcArray: 4,
  OmittedWhenNull: 5,
  ModelSelection: 6,
  ProviderInstanceEnvVar: 7,
  ChatFileAttachment: 8,
  ProviderOptionSelections: 9,
  ConfirmQuit: 10,
  ReadAloudProvider: 11,
  LegacySourceControlWritingStyle: 12,
  BinaryPathFallback: 13,
  HiddenThreadTags: 14,
  DurationFromMillis: 15,
  SparseServerSettings: 16,
  Defect: 17,
} as const;

const B = (value: unknown) => JSON.stringify(value);
const u64 = (value: number) => `${Math.max(0, Math.trunc(value))}u64`;
const f64 = (value: number) => {
  if (!Number.isFinite(value)) throw new Error(`non-finite f64 ${value}`);
  const text = String(value);
  return text.includes(".") || text.includes("e") || text.includes("E") ? text : `${text}.0`;
};

const PATTERN_SOURCES: Array<[string, number]> = [
  ["^[a-z][a-z0-9-]*$", PATTERN.LowerSlug],
  ["^[a-z0-9][a-z0-9-]*$", PATTERN.ScriptId],
  ["^[a-zA-Z][a-zA-Z0-9_-]*$", PATTERN.DriverSlug],
  ["^[a-zA-Z0-9][a-zA-Z0-9_-]*$", PATTERN.ProviderSlug],
  ["^[a-zA-Z_][a-zA-Z0-9_]*$", PATTERN.EnvVarName],
  ["^[^\\r\\n]+$", PATTERN.NoNewlines],
  ["^https?:\\/\\/", PATTERN.HttpUrlPrefix],
  ["^[a-z0-9_-]+$", PATTERN.LowerId],
  ["^image\\/", PATTERN.ImageMime],
  ["^data:image\\/png;base64,", PATTERN.PngDataUrl],
  ["^(?!(?:image|file)$)", PATTERN.NotImageOrFile],
  ["^[A-Za-z0-9._-]+$", PATTERN.AppId],
  ["^(?:|[1-9]\\d{5}|1000000)$", PATTERN.AutoCompactWindow],
  ["^gpu:.+", PATTERN.GpuAccel],
  ["^[a-z][a-z0-9_-]*$", PATTERN.McpServerName],
  ["^[^\\s-][^\\s]*$", PATTERN.NoWhitespaceDash],
  ["^https?:\\/\\/[^\\s/]+\\/?$", PATTERN.HttpUrlExact],
  ["^([01]\\d|2[0-3]):[0-5]\\d$", PATTERN.TimeHm],
  ["^[^\\p{Cc}]+$", PATTERN.NoControlChars],
  ["^(?!openrouter\\/)[a-z\\d][a-z\\d.-]*\\/[a-z\\d][a-z\\d._-]*$", PATTERN.ModelRoute],
  ["^\\d{4}-\\d{2}-\\d{2}$", PATTERN.DateDay],
];
const PATTERN_SAMPLE: Record<number, string> = {
  [PATTERN.None]: "x",
  [PATTERN.LowerSlug]: "abc",
  [PATTERN.ScriptId]: "abc",
  [PATTERN.DriverSlug]: "abc",
  [PATTERN.ProviderSlug]: "abc",
  [PATTERN.EnvVarName]: "ABC",
  [PATTERN.NoNewlines]: "abc",
  [PATTERN.HttpUrlPrefix]: "https://example.com",
  [PATTERN.LowerId]: "abc",
  [PATTERN.ImageMime]: "image/png",
  [PATTERN.PngDataUrl]: "data:image/png;base64,AAA",
  [PATTERN.NotImageOrFile]: "text",
  [PATTERN.AppId]: "abc",
  [PATTERN.AutoCompactWindow]: "",
  [PATTERN.GpuAccel]: "gpu:0",
  [PATTERN.McpServerName]: "abc",
  [PATTERN.NoWhitespaceDash]: "abc",
  [PATTERN.HttpUrlExact]: "https://example.com",
  [PATTERN.TimeHm]: "09:00",
  [PATTERN.NoControlChars]: "abc",
  [PATTERN.ModelRoute]: "openai/gpt",
  [PATTERN.DateDay]: "2026-01-01",
  [PATTERN.HttpsUrl]: "https://example.com",
};

function srcText(fn: any): string {
  if (!fn) return "";
  if (typeof fn === "function") return String(fn);
  const inner = fn.transform ?? fn.run ?? fn.fn;
  return typeof inner === "function" ? String(inner) : "";
}

function classifyLink(link: any): string {
  const tr = link?.transformation;
  if (!tr) return "None";
  if (tr._tag === "Middleware") return "Middleware";
  if (tr.decode?._tag === "Passthrough" && tr.encode?._tag === "Passthrough") return "Passthrough";
  const D = srcText(tr.decode).replace(/\s+/g, "");
  if (D.includes("Option.filter(o,Predicate.isNotUndefined)")) return "Default";
  if (D.includes("Option_.isSome(input)?Effect.succeed(input):fallback")) return "DefaultKey";
  if (D.includes("Option.some(Option.isSome(raw)")) return "OmittedWhenNull";
  if (D.includes("decodeValue(raw.value)")) return "FcOptional";
  if (D.includes("Option.isSome(decodeValue(raw))")) return "FcNullable";
  if ((D.includes("value!==undefined") || D.includes("value!==void0")) && D.includes("filter")) return "FcArray";
  if (D.includes("raw.instanceId??raw.provider")) return "ModelSelection";
  if (D.includes("secret===undefined?variable") || D.includes("secret===void0?variable")) return "ProviderInstanceEnvVar";
  if (D.includes("fullSizeBytes??file.sizeBytes")) return "ChatFileAttachment";
  if (D.includes("coerceLegacyOptionsObjectToArray")) return "ProviderOptionSelections";
  if (D.includes('confirmQuit?"hold":"direct"')) return "ConfirmQuit";
  if (D.includes('value==="chatgpt"||value==="openai"')) return "ReadAloudProvider";
  if (D.includes('mode:value.length>0?"custom"')) return "LegacySourceControlWritingStyle";
  if (D.includes("value||fallback")) return "BinaryPathFallback";
  if (D.includes('typeofvalue==="string"') && D.includes("filter")) return "HiddenThreadTags";
  if (D.includes("hydrateSparseEncodedServerSettings") || D.includes("SparseServerSettings")) return "SparseServerSettings";
  if (D.includes("isJsonError")) return "Defect";
  if (D.includes("trimUnescapedCliArgEdges")) return "TrimCli";
  if (D.includes("trimAsciiWhitespace")) return "TrimGit";
  if (D.includes("trim(value)")) return "Trim";
  if (D.includes("Redacted_.make")) return "RedactedDecl";
  if (D.includes("Duration_.millis")) return "DurationDecl";
  if (D.includes("makeClassTrusted")) return "ClassDecl";
  if (D.includes("isJson(input)")) return "JsonDecl";
  if (D.includes("isTelemetryTier")) return "TelemetryTier";
  if (D.includes("Option.some(t)") && D.includes("()=>")) return "Passthrough";
  return `Unknown(${D.slice(0, 80)})`;
}

function realLinks(ast: any): any[] {
  return (ast.encoding ?? []).filter((link: any) => link?.transformation && link.transformation._tag !== "Middleware");
}

function extractDefault(link: any): unknown {
  const tr = link.transformation;
  const fn = tr.decode?.transform ?? tr.decode?.run;
  if (typeof fn !== "function") throw new Error(`cannot extract default: no decode function`);
  const res = Effect.runSync(fn(Option.none()));
  if (Option.isSome(res)) return res.value;
  throw new Error(`default extraction returned None`);
}

function defaultParamJson(link: any): string {
  const value = extractDefault(link);
  return JSON.stringify(toModelJson(value));
}

const customCheckOf = (ast: any): any[] => (ast.checks ?? []).filter((c: any) => !c.annotations?.representation);

function stringSpec(ast: any) {
  let minLen = 0;
  let maxLen = 0;
  let pattern: number = PATTERN.None;
  let custom: number = STR_CHECK.None;
  for (const check of ast.checks ?? []) {
    const rep = check.annotations?.representation;
    if (!rep) continue;
    if (rep.id === "effect/schema/isMaxLength") {
      const m = rep.payload.maxLength;
      if (maxLen === 0 || m < maxLen) maxLen = m;
    } else if (rep.id === "effect/schema/isMinLength") {
      const m = rep.payload.minLength;
      if (m > minLen) minLen = m;
    } else if (rep.id === "effect/schema/isPattern") {
      const source = rep.payload.source;
      const found = PATTERN_SOURCES.find(([src]) => src === source);
      if (!found) throw new Error(`unknown pattern source ${JSON.stringify(source)} flags=${rep.payload.flags}`);
      pattern = found[1];
    } else {
      throw new Error(`unknown string check ${rep.id}`);
    }
  }
  for (const check of customCheckOf(ast)) {
    const expected = check.annotations?.expected;
    if (expected === "a non-blank string") custom = STR_CHECK.NonBlank;
    else if (expected === "an https URL") custom = STR_CHECK.HttpsUrl;
    else if (expected === undefined) {
      if (pattern === PATTERN.McpServerName && maxLen === 48) custom = STR_CHECK.McpServerName;
      else if (pattern === PATTERN.ProviderSlug && maxLen === 128) custom = STR_CHECK.DeviceHostId;
      else if (maxLen === 2048) custom = STR_CHECK.UrlHttpNoAuth;
      else throw new Error(`unknown custom string check pattern=${pattern} max=${maxLen}`);
    } else {
      throw new Error(`unknown custom string expected ${JSON.stringify(expected)}`);
    }
  }
  return { minLen, maxLen, pattern, custom };
}

function numberSpec(ast: any) {
  let isInt = false;
  let finite = false;
  let min = 0;
  let max = 0;
  let hasMin = false;
  let hasMax = false;
  let minExcl = false;
  let maxExcl = false;
  const applyMin = (value: number, exclusive: boolean) => {
    if (!hasMin || value > min || (value === min && exclusive && !minExcl)) {
      min = value;
      minExcl = exclusive;
      hasMin = true;
    }
  };
  const applyMax = (value: number, exclusive: boolean) => {
    if (!hasMax || value < max || (value === max && exclusive && !maxExcl)) {
      max = value;
      maxExcl = exclusive;
      hasMax = true;
    }
  };
  for (const check of ast.checks ?? []) {
    const rep = check.annotations?.representation;
    if (!rep) continue;
    const p = rep.payload;
    switch (rep.id) {
      case "effect/schema/isInt":
        isInt = true;
        break;
      case "effect/schema/isFinite":
        finite = true;
        break;
      case "effect/schema/isBetween":
        applyMin(p.minimum, false);
        applyMax(p.maximum, false);
        break;
      case "effect/schema/isGreaterThanOrEqualTo":
        applyMin(p.minimum, false);
        break;
      case "effect/schema/isLessThanOrEqualTo":
        applyMax(p.maximum, false);
        break;
      case "effect/schema/isGreaterThan":
        applyMin(p.exclusiveMinimum, true);
        break;
      case "effect/schema/isLessThan":
        applyMax(p.exclusiveMaximum, true);
        break;
      default:
        throw new Error(`unknown number check ${rep.id}`);
    }
  }
  return { isInt, finite, min, max, hasMin, hasMax, minExcl, maxExcl };
}

function arrayCheckOf(ast: any): number {
  for (const check of customCheckOf(ast)) {
    const expected = check.annotations?.expected;
    if (expected === "an array without holes") continue;
    if (expected !== undefined) throw new Error(`unknown array custom expected ${JSON.stringify(expected)}`);
    const elem = ast.rest?.[0]?.type ?? ast.rest?.[0] ?? ast.elements?.[0]?.type ?? ast.elements?.[0];
    const memberProps: string[][] = [];
    if (elem?._tag === "Objects") memberProps.push((elem.propertySignatures ?? []).map((p: any) => String(p.name)));
    if (elem?._tag === "Union") {
      for (const member of elem.types ?? []) {
        if (member._tag === "Objects") memberProps.push((member.propertySignatures ?? []).map((p: any) => String(p.name)));
      }
    }
    if (memberProps.some((props) => props.includes("term") && props.includes("aliases"))) return ARRAY_CHECK.SpeechCustomWords;
    if (memberProps.some((props) => props.includes("id"))) return ARRAY_CHECK.UniqueHostIds;
    return ARRAY_CHECK.Attachments;
  }
  return ARRAY_CHECK.None;
}

function objectCheckOf(ast: any): number {
  for (const check of customCheckOf(ast)) {
    const expected = check.annotations?.expected;
    if (typeof expected === "string" && expected.startsWith("a policy with either")) return OBJECT_CHECK.ManagedPolicyRemoteExclusive;
    if (expected !== undefined) throw new Error(`unknown object custom expected ${JSON.stringify(expected)}`);
    const props = (ast.propertySignatures ?? []).map((p: any) => String(p.name));
    if (props.includes("idleMinutes") && props.includes("maxSessionMinutes")) return OBJECT_CHECK.EasHostIdle;
    if (props.includes("width") && props.includes("height")) return OBJECT_CHECK.ViewportArea;
    if (props.includes("key") && props.includes("metaKey")) return OBJECT_CHECK.SnapShotKeyChord;
    throw new Error(`unknown object custom check props=${props.join(",")}`);
  }
  return OBJECT_CHECK.None;
}

function unionCheckOf(ast: any): number {
  for (const check of customCheckOf(ast)) {
    const expected = check.annotations?.expected;
    if (expected === undefined) return OBJECT_CHECK.SnapShotAccessibility;
    throw new Error(`unknown union custom expected ${JSON.stringify(expected)}`);
  }
  return OBJECT_CHECK.None;
}

function isOptionalFieldAst(ast: any): boolean {
  if (ast?.context?.isOptional === true) return true;
  if (ast?._tag === "Union" && ast.context?.isOptional === true && (ast.types ?? []).some((t: any) => t._tag === "Undefined")) return true;
  return false;
}

function literalExpr(value: unknown): string {
  if (typeof value === "string") return `lit_str(${B(value)})`;
  if (typeof value === "boolean") return `lit_bool(${value ? "true" : "false"})`;
  if (typeof value === "number") return `lit_num(${B(JSON.stringify(value))})`;
  if (value === null) return "lit_null()";
  throw new Error(`unsupported literal ${JSON.stringify(value)}`);
}

type ConvertCtx = {
  rootAst: any;
  rootName: string;
  stripFields: string[];
  stack: Map<any, string>;
};

const descriptorFns = new Map<string, string>(); // key -> fn name
const nameToFn = new Map<string, string>();
const fnCodes = new Map<string, string>();
const neededExternal = new Set<string>();
let fnCounter = 0;

function ensureNeededName(name: string) {
  if (STRIPPED_SCHEMA_SET.has(name)) {
    throw new Error(`kept schema references stripped schema ${name}`);
  }
  neededExternal.add(name);
}

function refExpr(ast: any, ctx: ConvertCtx): string | null {
  if (ast === ctx.rootAst) return null;
  const canonical = astCanonicalName.get(ast);
  if (canonical === undefined) return null;
  if (STRIPPED_SCHEMA_SET.has(canonical)) throw new Error(`references stripped schema ${canonical} from ${ctx.rootName}`);
  ensureNeededName(canonical);
  return `refn(${B(canonical)})`;
}

function convertAst(ast: any, ctx: ConvertCtx, ownerPath: string): string {
  if (!ast || typeof ast !== "object") throw new Error(`invalid AST at ${ownerPath}`);
  const ref = refExpr(ast, ctx);
  if (ref !== null) return ref;

  const stackName = ctx.stack.get(ast) ?? ctx.rootName;
  ctx.stack.set(ast, stackName);
  try {
    return convertAstInner(ast, ctx, ownerPath);
  } finally {
    ctx.stack.delete(ast);
  }
}

function convertAstInner(ast: any, ctx: ConvertCtx, ownerPath: string): string {
  const tag = ast._tag;
  const links = realLinks(ast);
  let node: string;
  let startLink = 0;

  if (tag === "Declaration") {
    const rep = ast.annotations?.representation?.id;
    const ann = ast.annotations ?? {};
    if (rep === "effect/schema/DateTimeUtc") {
      node = `strn(0u64, 0u64, ${PATTERN.None}u64, ${STR_CHECK.None}u64, ${TRIM.DateTimeUtc}u64)`;
    } else if (rep === "effect/schema/Json") {
      node = "n_unknown()";
    } else if (rep === "effect/schema/Duration") {
      const durationLink = links[0];
      if (!durationLink || classifyLink(durationLink) !== "DurationDecl") throw new Error(`unexpected Duration declaration at ${ownerPath}`);
      node = convertAst(durationLink.to, ctx, ownerPath + ">duration");
      startLink = 1;
    } else if (rep === "effect/schema/Redacted") {
      const redactedLink = links[0];
      if (!redactedLink || classifyLink(redactedLink) !== "RedactedDecl") throw new Error(`unexpected Redacted declaration at ${ownerPath}`);
      node = convertAst(redactedLink.to, ctx, ownerPath + ">redacted");
      startLink = 1;
    } else if (typeof ast.run === "function" && String(ast.run).includes("isClassValue") && ast.typeParameters?.[0]) {
      const classLink = links[0];
      if (classLink && classifyLink(classLink) === "ClassDecl") startLink = 1;
      node = convertAst(ast.typeParameters[0], ctx, ownerPath + ">class");
    } else if (ann.toCodecJson !== undefined || (String(ast.run).includes("isJson(input)") && !rep)) {
      node = "n_unknown()";
    } else {
      throw new Error(`unknown Declaration at ${ownerPath}: rep=${rep} run=${String(ast.run).replace(/\s+/g, " ").slice(0, 80)}`);
    }
  } else if (tag === "String") {
    const spec = stringSpec(ast);
    node = `strn(${u64(spec.minLen)}, ${u64(spec.maxLen)}, ${spec.pattern}u64, ${spec.custom}u64, ${TRIM.Raw}u64)`;
  } else if (tag === "Number") {
    const spec = numberSpec(ast);
    if (spec.isInt) {
      node = `intn(${f64(spec.min)}, ${f64(spec.max)}, ${spec.hasMin}, ${spec.hasMax}, ${spec.minExcl}, ${spec.maxExcl})`;
    } else {
      node = `numn(${f64(spec.min)}, ${f64(spec.max)}, ${spec.hasMin}, ${spec.hasMax}, ${spec.minExcl}, ${spec.maxExcl}, ${spec.finite})`;
    }
  } else if (tag === "Boolean") {
    node = "n_bool()";
  } else if (tag === "Null") {
    node = "n_null()";
  } else if (tag === "Undefined") {
    node = "n_undef()";
  } else if (tag === "Unknown") {
    node = "n_unknown()";
  } else if (tag === "Literal") {
    node = literalExpr(ast.literal);
  } else if (tag === "TemplateLiteral") {
    const parts = ast.parts ?? [];
    const ok =
      parts.length === 3 &&
      parts[0]._tag === "Literal" &&
      parts[0].literal === "script." &&
      parts[1]._tag === "String" &&
      parts[2]._tag === "Literal" &&
      parts[2].literal === ".run";
    if (!ok) throw new Error(`unexpected TemplateLiteral at ${ownerPath}`);
    node = "n_template()";
  } else if (tag === "Arrays") {
    const elements = ast.elements ?? [];
    const rest = ast.rest ?? [];
    let minLen = 0;
    let elemAst: any;
    if (elements.length > 0 && rest.length > 0) {
      minLen = 1;
      elemAst = rest[0].type ?? rest[0];
    } else if (elements.length === 0 && rest.length >= 1) {
      elemAst = rest[0].type ?? rest[0];
    } else {
      throw new Error(`unexpected Arrays shape at ${ownerPath}: elements=${elements.length} rest=${rest.length}`);
    }
    let maxLen = 0;
    for (const check of ast.checks ?? []) {
      const rep = check.annotations?.representation;
      if (!rep) continue;
      if (rep.id === "effect/schema/isMaxLength") {
        const m = rep.payload.maxLength;
        if (maxLen === 0 || m < maxLen) maxLen = m;
      } else if (rep.id === "effect/schema/isMinLength") {
        const m = rep.payload.minLength;
        if (m > minLen) minLen = m;
      } else {
        throw new Error(`unknown array check ${rep.id} at ${ownerPath}`);
      }
    }
    const check = arrayCheckOf(ast);
    const elemNode = convertAst(elemAst, ctx, ownerPath + "[]");
    node = `arrn(${elemNode}, ${u64(minLen)}, ${u64(maxLen)}, ${check}u64)`;
  } else if (tag === "Objects") {
    const stripped = ctx.stripFields;
    ctx.stripFields = [];
    try {
      const props = (ast.propertySignatures ?? []).filter((p: any) => !stripped.includes(String(p.name)));
      const indexSigs = ast.indexSignatures ?? [];
      const check = objectCheckOf(ast);
      if (props.length === 0 && indexSigs.length === 1) {
        const idx = indexSigs[0];
        const keyNode = convertAst(idx.parameter, ctx, ownerPath + "[k]");
        const valNode = convertAst(idx.type, ctx, ownerPath + "[]");
        node = `recn(${keyNode}, ${valNode})`;
      } else if (indexSigs.length > 1) {
        throw new Error(`multiple index signatures at ${ownerPath}`);
      } else if (indexSigs.length === 1) {
        const idxType = indexSigs[0].type;
        if (idxType._tag !== "Unknown") throw new Error(`typed index signature alongside props at ${ownerPath}`);
        const fields = props.map((p: any) => {
          const optional = isOptionalFieldAst(p.type);
          const fieldNode = convertAst(p.type, ctx, ownerPath + "." + String(p.name));
          return `fld(${B(String(p.name))}, ${optional}, ${fieldNode})`;
        });
        node = `stn([${fields.join(", ")}], true, ${check}u64)`;
      } else {
        const fields = props.map((p: any) => {
          const optional = isOptionalFieldAst(p.type);
          const fieldNode = convertAst(p.type, ctx, ownerPath + "." + String(p.name));
          return `fld(${B(String(p.name))}, ${optional}, ${fieldNode})`;
        });
        node = `stn([${fields.join(", ")}], false, ${check}u64)`;
      }
    } finally {
      ctx.stripFields = stripped;
    }
  } else if (tag === "Union") {
    const check = unionCheckOf(ast);
    const hasFcOptional = links.some((l: any) => classifyLink(l) === "FcOptional");
    const members: any[] = ast.types ?? [];
    const isPlainOptional =
      ast.context?.isOptional === true &&
      !hasFcOptional &&
      members.some((m: any) => m._tag === "Undefined");
    if (isPlainOptional) {
      const rest = members.filter((m: any) => m._tag !== "Undefined");
      if (rest.length === 1) {
        node = `optn(${convertAst(rest[0], ctx, ownerPath + "|")})`;
      } else {
        const unionMembers = rest.map((m: any) => convertAst(m, ctx, ownerPath + "|"));
        node = `unin([${unionMembers.join(", ")}], ${check}u64)`;
      }
    } else if (hasFcOptional) {
      const valueMember = members.find((m: any) => m._tag !== "Undefined");
      if (!valueMember) throw new Error(`FcOptional union without value member at ${ownerPath}`);
      node = convertAst(valueMember, ctx, ownerPath + "|");
    } else {
      const allLiteral = members.every((m: any) => m._tag === "Literal");
      if (allLiteral && check === OBJECT_CHECK.None && members.every((m: any) => typeof m.literal === "string")) {
        node = `lits([${members.map((m: any) => B(m.literal)).join(", ")}])`;
      } else if (allLiteral && check === OBJECT_CHECK.None) {
        node = `unin([${members.map((m: any) => literalExpr(m.literal)).join(", ")}], 0u64)`;
      } else {
        const hasTemplate = members.some((m: any) => m._tag === "TemplateLiteral");
        if (hasTemplate) {
          const literalValues = members.filter((m: any) => m._tag === "Literal" && typeof m.literal === "string").map((m: any) => m.literal);
          const other = members.filter((m: any) => !(m._tag === "Literal" && typeof m.literal === "string")).map((m: any) => convertAst(m, ctx, ownerPath + "|"));
          const out = [];
          if (literalValues.length > 0) out.push(`lits([${literalValues.map((v: string) => B(v)).join(", ")}])`);
          out.push(...other);
          node = `unin([${out.join(", ")}], ${check}u64)`;
        } else {
          const parts: string[] = [];
          let pendingLiterals: string[] = [];
          const flush = () => {
            if (pendingLiterals.length === 0) return;
            if (pendingLiterals.length === 1) parts.push(`lit_str(${B(pendingLiterals[0])})`);
            else parts.push(`lits([${pendingLiterals.map((v) => B(v)).join(", ")}])`);
            pendingLiterals = [];
          };
          for (const m of members) {
            if (m._tag === "Literal" && typeof m.literal === "string") {
              pendingLiterals.push(m.literal);
            } else {
              flush();
              parts.push(convertAst(m, ctx, ownerPath + "|"));
            }
          }
          flush();
          node = `unin([${parts.join(", ")}], ${check}u64)`;
        }
      }
    }
  } else if (tag === "Suspend") {
    const thunk = ast.thunk();
    const named = astCanonicalName.get(thunk);
    if (named !== undefined) {
      if (STRIPPED_SCHEMA_SET.has(named)) throw new Error(`Suspend to stripped schema ${named} at ${ownerPath}`);
      ensureNeededName(named);
      node = `refn(${B(named)})`;
    } else if (ctx.stack.has(thunk)) {
      node = `refn(${B(ctx.stack.get(thunk)!)})`;
    } else {
      node = convertAst(thunk, ctx, ownerPath + "~");
    }
  } else {
    throw new Error(`unknown AST tag ${tag} at ${ownerPath}`);
  }

  // Apply remaining encoding links in order.
  for (let i = startLink; i < links.length; i += 1) {
    const link = links[i];
    const kind = classifyLink(link);
    switch (kind) {
      case "Passthrough":
        break;
      case "Trim":
      case "TrimCli":
      case "TrimGit": {
        const trimCode = kind === "Trim" ? TRIM.Trimmed : kind === "TrimCli" ? TRIM.CliArgs : TRIM.GitRef;
        const m = node.match(/^strn\((\d+u64), (\d+u64), (\d+u64), (\d+u64), (\d+u64)\)$/);
        if (!m) throw new Error(`trim link on non-Str node at ${ownerPath}: ${node.slice(0, 80)}`);
        node = `strn(${m[1]}, ${m[2]}, ${m[3]}, ${m[4]}, ${trimCode}u64)`;
        break;
      }
      case "Default":
      case "DefaultKey": {
        const param = defaultParamJson(link);
        const kindCode = kind === "Default" ? TRANSFORM.Default : TRANSFORM.DefaultKey;
        node = `trn(${kindCode}u64, [${node}], ${B(param)})`;
        break;
      }
      case "FcOptional": {
        node = `trn(${TRANSFORM.FcOptional}u64, [${node}], "")`;
        break;
      }
      case "FcNullable": {
        node = `trn(${TRANSFORM.FcNullable}u64, [${node}], "")`;
        break;
      }
      case "OmittedWhenNull": {
        node = `trn(${TRANSFORM.OmittedWhenNull}u64, [${node}], "")`;
        break;
      }
      case "FcArray": {
        node = `trn(${TRANSFORM.FcArray}u64, [${node}], "")`;
        break;
      }
      case "HiddenThreadTags": {
        const inner = convertAst(link.to, ctx, ownerPath + ">tags");
        node = `trn(${TRANSFORM.HiddenThreadTags}u64, [${inner}], "")`;
        break;
      }
      case "ModelSelection": {
        const source = convertAst(link.to, ctx, ownerPath + ">source");
        node = `trn(${TRANSFORM.ModelSelection}u64, [${node}, ${source}], "")`;
        break;
      }
      case "ProviderInstanceEnvVar": {
        const stored = convertAst(link.to, ctx, ownerPath + ">stored");
        node = `trn(${TRANSFORM.ProviderInstanceEnvVar}u64, [${node}, ${stored}], "")`;
        break;
      }
      case "ChatFileAttachment": {
        const encoded = convertAst(link.to, ctx, ownerPath + ">encoded");
        node = `trn(${TRANSFORM.ChatFileAttachment}u64, [${node}, ${encoded}], "")`;
        break;
      }
      case "ProviderOptionSelections": {
        const source = convertAst(link.to, ctx, ownerPath + ">source");
        node = `trn(${TRANSFORM.ProviderOptionSelections}u64, [${node}, ${source}], "")`;
        break;
      }
      case "ConfirmQuit": {
        const source = convertAst(link.to, ctx, ownerPath + ">source");
        node = `trn(${TRANSFORM.ConfirmQuit}u64, [${node}, ${source}], "")`;
        break;
      }
      case "ReadAloudProvider": {
        const source = convertAst(link.to, ctx, ownerPath + ">source");
        node = `trn(${TRANSFORM.ReadAloudProvider}u64, [${node}, ${source}], "")`;
        break;
      }
      case "LegacySourceControlWritingStyle": {
        const source = convertAst(link.to, ctx, ownerPath + ">source");
        node = `trn(${TRANSFORM.LegacySourceControlWritingStyle}u64, [${node}, ${source}], "")`;
        break;
      }
      case "BinaryPathFallback": {
        const source = convertAst(link.to, ctx, ownerPath + ">source");
        let fallback: string | undefined;
        for (let j = i + 1; j < links.length; j += 1) {
          if (classifyLink(links[j]) === "Default") {
            const value = extractDefault(links[j]);
            if (typeof value !== "string") throw new Error(`BinaryPathFallback default is not a string at ${ownerPath}`);
            fallback = value;
            break;
          }
        }
        if (fallback === undefined) throw new Error(`BinaryPathFallback without default at ${ownerPath}`);
        node = `trn(${TRANSFORM.BinaryPathFallback}u64, [${node}, ${source}], ${B(fallback)})`;
        break;
      }
      case "DurationDecl":
        if (i !== 0) throw new Error(`DurationDecl link not first at ${ownerPath}`);
        break;
      case "RedactedDecl":
        if (i !== 0) throw new Error(`RedactedDecl link not first at ${ownerPath}`);
        break;
      case "ClassDecl":
        if (i !== 0) throw new Error(`ClassDecl link not first at ${ownerPath}`);
        break;
      case "SparseServerSettings": {
        const defaults = defaultSparseDefaultsJson();
        node = `trn(${TRANSFORM.SparseServerSettings}u64, [${node}], ${B(defaults)})`;
        break;
      }
      case "Defect": {
        node = `trn(${TRANSFORM.Defect}u64, [], "")`;
        break;
      }
      default:
        throw new Error(`unhandled link ${kind} at ${ownerPath}`);
    }
  }
  return node;
}

let sparseDefaultsCache: string | undefined;
function defaultSparseDefaultsJson(): string {
  if (sparseDefaultsCache !== undefined) return sparseDefaultsCache;
  const settingsMod = mods["settings.ts"];
  const defaultsDecoded = Schema.decodeUnknownSync(Schema.toCodecJson(settingsMod.ServerSettings))({});
  const encoded = Schema.encodeSync(Schema.toCodecJson(settingsMod.ServerSettings))(defaultsDecoded);
  const model = stripRootFields(toModelJson(encoded), STRIPPED_FIELDS["settings.ServerSettings"]);
  sparseDefaultsCache = JSON.stringify(model);
  return sparseDefaultsCache;
}

function emitDescriptorForName(name: string, ast: any, stripFields: string[]) {
  const key = `${name}`;
  const existing = nameToFn.get(name);
  if (existing) return existing;
  // Share identical AST+strip descriptors across aliases.
  let sharedKey: string | undefined;
  for (const [k, fn] of descriptorFns) {
    const [astRef, stripRef] = k.split("|||");
    if ((ast as any) === astStore.get(astRef) && stripRef === stripFields.join(",")) {
      sharedKey = k;
      nameToFn.set(name, fn);
      return fn;
    }
  }
  const fnName = `d_${fnCounter}`;
  fnCounter += 1;
  const ctx: ConvertCtx = {
    rootAst: ast,
    rootName: name,
    stripFields: [...stripFields],
    stack: new Map([[ast, name]]),
  };
  const expr = convertAst(ast, ctx, name);
  fnCodes.set(fnName, expr);
  descriptorFns.set(`${name}|||${stripFields.join(",")}`, fnName);
  astStore.set(`${name}|||${stripFields.join(",")}`, ast);
  nameToFn.set(name, fnName);
  return fnName;
}
const astStore = new Map<string, any>();

// Process all target roots, extra roots, then any closure refs.
for (const entry of targetEntries) {
  emitDescriptorForName(entry.name, entry.ast, STRIPPED_FIELDS[entry.name] ?? []);
}
for (const name of EXTRA_ROOT_NAMES) {
  const entry = entryByName.get(name)!;
  emitDescriptorForName(name, entry.ast, []);
}
let progress = true;
while (progress) {
  progress = false;
  for (const name of [...neededExternal]) {
    if (nameToFn.has(name)) continue;
    const entry = entryByName.get(name);
    if (!entry) throw new Error(`needed schema ${name} not found`);
    emitDescriptorForName(name, entry.ast, STRIPPED_FIELDS[name] ?? []);
    progress = true;
  }
}

// ---------------------------------------------------------------------------
// Emit schema_registry.blood
// ---------------------------------------------------------------------------

function enumMapper(name: string, variants: string[], enumType: string): string {
  const arms = variants.map((variant, index) => `${index}u64 => .${variant},`).join("\n            ");
  return `priv fn ${name}(code: u64) -> ${enumType} {
    match code {
            ${arms}
            _ => .${variants[0]},
    }
}`;
}

const helpers = `// Generated by blood/packages/contracts/fixtures/generate_schemas.mts from the real
// Effect Schema ASTs in packages/contracts/src. Do not edit by hand.
namespace contracts.schema_registry

${enumMapper("trim_of", ["Raw", "Trimmed", "TrimmedNonEmpty", "NonBlank", "CliArgs", "GitRef", "DateTimeUtc", "Redacted"], "contracts.schema_runtime.TrimKind")}

${enumMapper("str_check_of", ["None", "NonBlank", "HttpsUrl", "UrlHttpNoAuth", "DeviceHostId", "McpServerName"], "contracts.schema_runtime.StrCheck")}

${enumMapper("pattern_of", ["None", "LowerSlug", "ScriptId", "DriverSlug", "ProviderSlug", "EnvVarName", "NoNewlines", "HttpUrlPrefix", "LowerId", "ImageMime", "PngDataUrl", "NotImageOrFile", "AppId", "AutoCompactWindow", "GpuAccel", "McpServerName", "NoWhitespaceDash", "HttpUrlExact", "TimeHm", "NoControlChars", "ModelRoute", "DateDay", "HttpsUrl"], "contracts.schema_runtime.PatternKind")}

${enumMapper("array_check_of", ["None", "Attachments", "SpeechCustomWords", "UniqueHostIds"], "contracts.schema_runtime.ArrayCheck")}

${enumMapper("object_check_of", ["None", "ManagedPolicyRemoteExclusive", "SnapShotKeyChord", "EasHostIdle", "ViewportArea", "SnapShotAccessibility"], "contracts.schema_runtime.ObjectCheck")}

${enumMapper("transform_of", ["Default", "DefaultKey", "FcOptional", "FcNullable", "FcArray", "OmittedWhenNull", "ModelSelection", "ProviderInstanceEnvVar", "ChatFileAttachment", "ProviderOptionSelections", "ConfirmQuit", "ReadAloudProvider", "LegacySourceControlWritingStyle", "BinaryPathFallback", "HiddenThreadTags", "DurationFromMillis", "SparseServerSettings", "Defect"], "contracts.schema_runtime.TransformKind")}

priv fn fld(move name: str, optional: bool, move node: contracts.schema_runtime.Node) -> contracts.schema_runtime.Field {
    contracts.schema_runtime.Field { name: name, optional: optional, node: node }
}

priv fn strn(min_len: u64, max_len: u64, pat: u64, custom: u64, trim: u64) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Str { spec: contracts.schema_runtime.StrSpec { trim: trim_of(trim), min_len: min_len, max_len: max_len, pattern: pattern_of(pat), custom: str_check_of(custom) } }
}

priv fn intn(min: f64, max: f64, has_min: bool, has_max: bool, min_excl: bool, max_excl: bool) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Int { min: min, max: max, has_min: has_min, has_max: has_max, min_excl: min_excl, max_excl: max_excl }
}

priv fn numn(min: f64, max: f64, has_min: bool, has_max: bool, min_excl: bool, max_excl: bool, finite: bool) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Num { min: min, max: max, has_min: has_min, has_max: has_max, min_excl: min_excl, max_excl: max_excl, finite: finite }
}

priv fn n_bool() -> contracts.schema_runtime.Node { contracts.schema_runtime.Node.Bool }
priv fn n_null() -> contracts.schema_runtime.Node { contracts.schema_runtime.Node.Null }
priv fn n_undef() -> contracts.schema_runtime.Node { contracts.schema_runtime.Node.Undefined }
priv fn n_unknown() -> contracts.schema_runtime.Node { contracts.schema_runtime.Node.Unknown }
priv fn n_template() -> contracts.schema_runtime.Node { contracts.schema_runtime.Node.TemplateScriptRun }

priv fn lit_str(move s: str) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Literal { value: std.json.Value.Str { value: s } }
}

priv fn lit_bool(b: bool) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Literal { value: std.json.Value.Bool { value: b } }
}

priv fn lit_num(move text: str) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Literal { value: std.json.Value.Number { value: std.json.Number { text: text } } }
}

priv fn lit_null() -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Literal { value: std.json.Value.Null }
}

priv fn lits(move values: Vec<str>) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Literals { values: values }
}

priv fn arrn(move elem: contracts.schema_runtime.Node, min_len: u64, max_len: u64, check: u64) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Array { elem: [elem], min_len: min_len, max_len: max_len, check: array_check_of(check) }
}

priv fn recn(move key: contracts.schema_runtime.Node, move value: contracts.schema_runtime.Node) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Record { key: [key], value: [value] }
}

priv fn stn(move fields: Vec<contracts.schema_runtime.Field>, rest_unknown: bool, check: u64) -> contracts.schema_runtime.Node {
    let rest: contracts.schema_runtime.RestKind = if rest_unknown { .Unknown } else { .None }
    contracts.schema_runtime.Node.Struct { fields: fields, rest: rest, check: object_check_of(check) }
}

priv fn unin(move members: Vec<contracts.schema_runtime.Node>, check: u64) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Union { members: members, check: object_check_of(check) }
}

priv fn optn(move inner: contracts.schema_runtime.Node) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Optional { inner: [inner] }
}

priv fn refn(move name: str) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Ref { name: name }
}

priv fn trn(kind: u64, move inner: Vec<contracts.schema_runtime.Node>, move param: str) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Transform { kind: transform_of(kind), inner: inner, param: param }
}
`;

const descriptorLines: string[] = [];
for (const [fnName, expr] of [...fnCodes.entries()].sort((a, b) => Number(a[0].slice(2)) - Number(b[0].slice(2)))) {
  descriptorLines.push(`priv fn ${fnName}() -> contracts.schema_runtime.Node {\n    ${expr}\n}`);
}

const matchArms = [...nameToFn.entries()]
  .sort((a, b) => a[0].localeCompare(b[0]))
  .map(([name, fn]) => `        ${B(name)} => .Some(${fn}()),`);

const registrySource = `${helpers}
${descriptorLines.join("\n\n")}

pub fn descriptor(name: str) -> Option<contracts.schema_runtime.Node> {
    match name {
${matchArms.join("\n")}
        _ => .None,
    }
}
`;
writeFileSync(join(bloodSrcDir, "schema_registry.blood"), registrySource);

console.log(`schema_registry.blood: ${nameToFn.size} names, ${fnCodes.size} descriptor functions`);
console.log(`target kept schemas: ${targetEntries.length}, stripped schemas: ${STRIPPED_SCHEMA_NAMES.length}, extra roots: ${EXTRA_ROOT_NAMES.length}`);

// ---------------------------------------------------------------------------
// Schema synthesis for baseline vectors
// ---------------------------------------------------------------------------

type SynthCtx = {
  stack: Set<string>;
  unionTry: number;
};

function utf16Length(s: string): number {
  return s.length;
}

function synthString(ast: any): string {
  const spec = stringSpec(ast);
  const links = realLinks(ast).map((l: any) => classifyLink(l));
  let sample: string;
  if (spec.custom === STR_CHECK.HttpsUrl || spec.custom === STR_CHECK.UrlHttpNoAuth) {
    sample = "https://example.com";
  } else if (spec.custom === STR_CHECK.DeviceHostId || spec.custom === STR_CHECK.McpServerName) {
    sample = "abc";
  } else if (spec.pattern === PATTERN.AutoCompactWindow) {
    sample = spec.custom === STR_CHECK.NonBlank || spec.minLen > 0 || links.includes("TrimmedNonEmpty") ? "123456" : "";
  } else {
    sample = PATTERN_SAMPLE[spec.pattern] ?? "x";
  }
  if ((spec.custom === STR_CHECK.NonBlank || spec.minLen > 0) && sample.length === 0) {
    sample = spec.pattern === PATTERN.AutoCompactWindow ? "123456" : "abc";
  }
  if (sample.length < spec.minLen) {
    if (spec.pattern === PATTERN.None) sample = sample + "x".repeat(spec.minLen - sample.length);
  }
  if (spec.maxLen > 0 && utf16Length(sample) > spec.maxLen) sample = sample.slice(0, spec.maxLen);
  if (spec.custom === STR_CHECK.NonBlank && sample.trim().length === 0) sample = "x";
  return sample;
}

function synthNumber(ast: any): number {
  const spec = numberSpec(ast);
  if (spec.isInt) {
    const lo = spec.hasMin ? (spec.minExcl ? Math.floor(spec.min) + 1 : Math.ceil(spec.min)) : -Infinity;
    const hi = spec.hasMax ? (spec.maxExcl ? Math.ceil(spec.max) - 1 : Math.floor(spec.max)) : Infinity;
    if (lo > hi) throw new Error(`empty integer range ${lo}..${hi}`);
    if (Number.isFinite(lo)) return lo;
    if (Number.isFinite(hi)) return hi >= 0 ? 0 : hi;
    return 0;
  }
  const lo = spec.hasMin ? (spec.minExcl ? spec.min + Number.EPSILON * Math.max(1, Math.abs(spec.min)) : spec.min) : -Infinity;
  const hi = spec.hasMax ? (spec.maxExcl ? spec.max - Number.EPSILON * Math.max(1, Math.abs(spec.max)) : spec.max) : Infinity;
  if (lo > hi) throw new Error(`empty number range ${lo}..${hi}`);
  if (Number.isFinite(lo)) return lo;
  if (Number.isFinite(hi)) return hi >= 0 ? 0 : hi;
  return 0;
}

function synthValue(ast: any, ctx: SynthCtx, ownerPath: string): unknown {
  if (!ast || typeof ast !== "object") return null;
  const tag = ast._tag;
  if (tag === "String") return synthString(ast);
  if (tag === "Number") return synthNumber(ast);
  if (tag === "Boolean") return true;
  if (tag === "Null") return null;
  if (tag === "Undefined") return undefined;
  if (tag === "Unknown") return null;
  if (tag === "Literal") return ast.literal;
  if (tag === "TemplateLiteral") return "script.abc.run";
  if (tag === "Declaration") {
    const rep = ast.annotations?.representation?.id;
    if (rep === "effect/schema/DateTimeUtc") return "2026-01-02T03:04:05.000Z";
    if (rep === "effect/schema/Json") return null;
    if (rep === "effect/schema/Duration") {
      const link = realLinks(ast)[0];
      return synthValue(link.to, ctx, ownerPath + ">duration");
    }
    if (rep === "effect/schema/Redacted") {
      const link = realLinks(ast)[0];
      return synthValue(link.to, ctx, ownerPath + ">redacted");
    }
    if (ast.typeParameters?.[0]) return synthValue(ast.typeParameters[0], ctx, ownerPath + ">class");
    return null;
  }
  if (tag === "Arrays") {
    const elements = ast.elements ?? [];
    const rest = ast.rest ?? [];
    const minLen = elements.length > 0 && rest.length > 0 ? 1 : 0;
    if (minLen === 0) return [];
    const elemAst = rest[0]?.type ?? rest[0] ?? elements[0]?.type ?? elements[0];
    return [synthValue(elemAst, ctx, ownerPath + "[]")];
  }
  if (tag === "Objects") {
    const out: Record<string, unknown> = {};
    const check = objectCheckOf(ast);
    for (const p of ast.propertySignatures ?? []) {
      const name = String(p.name);
      const type = p.type;
      const kinds = realLinks(type).map((l: any) => classifyLink(l));
      if (isOptionalFieldAst(type)) continue;
      if (kinds.some((k: string) => k === "Default" || k === "DefaultKey" || k === "FcOptional")) continue;
      const value = synthValue(type, ctx, ownerPath + "." + name);
      if (value !== undefined) out[name] = value;
    }
    if (check === OBJECT_CHECK.EasHostIdle) {
      out.idleMinutes = 1;
      out.maxSessionMinutes = 60;
    } else if (check === OBJECT_CHECK.ViewportArea) {
      out.width = 1280;
      out.height = 720;
    } else if (check === OBJECT_CHECK.SnapShotKeyChord) {
      out.key = "a";
      out.metaKey = true;
      out.ctrlKey = false;
      out.shiftKey = false;
      out.altKey = false;
      out.modKey = false;
    } else if (check === OBJECT_CHECK.ManagedPolicyRemoteExclusive) {
      if (out.remote !== undefined && (out.settings !== undefined || out.limits !== undefined)) {
        delete out.settings;
        delete out.limits;
      }
    }
    return out;
  }
  if (tag === "Union") {
    const links = realLinks(ast).map((l: any) => classifyLink(l));
    if (links.includes("ConfirmQuit")) return true;
    if (links.includes("LegacySourceControlWritingStyle")) {
      const l = realLinks(ast).find((x: any) => classifyLink(x) === "LegacySourceControlWritingStyle");
      return synthValue(l.to, ctx, ownerPath + ">legacy");
    }
    if (links.includes("ReadAloudProvider")) {
      const l = realLinks(ast).find((x: any) => classifyLink(x) === "ReadAloudProvider");
      return synthValue(l.to, ctx, ownerPath + ">readaloud");
    }
    if (links.includes("FcOptional")) {
      const member = (ast.types ?? []).find((m: any) => m._tag !== "Undefined");
      return synthValue(member, ctx, ownerPath + "|");
    }
    const members: any[] = ast.types ?? [];
    if (members.length === 0) return null;
    const start = Math.min(ctx.unionTry, members.length - 1);
    for (let idx = start; idx < members.length; idx += 1) {
      const member = members[idx];
      if (member._tag === "Undefined") continue;
      try {
        const value = synthValue(member, { ...ctx, unionTry: 0 }, ownerPath + "|" + String(idx));
        if (value !== undefined) return value;
      } catch {
        // try next member
      }
    }
    return null;
  }
  if (tag === "Suspend") {
    const thunk = ast.thunk();
    const canonical = astCanonicalName.get(thunk);
    if (canonical !== undefined && ctx.stack.has(canonical)) {
      if (thunk._tag === "Union") return synthValue(thunk.types?.[0], ctx, ownerPath + "~");
      return null;
    }
    if (canonical !== undefined) {
      ctx.stack.add(canonical);
      try {
        return synthValue(thunk, ctx, ownerPath + "~");
      } finally {
        ctx.stack.delete(canonical);
      }
    }
    return synthValue(thunk, ctx, ownerPath + "~");
  }
  if (tag === "Ref") {
    return null;
  }
  return null;
}

function synthRoot(ast: any, rootName: string, unionTry = 0): unknown {
  const ctx: SynthCtx = { stack: new Set([rootName]), unionTry };
  const resolve = (node: any, path: string, depth: number, skipRef = false): unknown => {
    if (!node || typeof node !== "object" || depth > 100) return null;
    if (node._tag === "Suspend") {
      const thunk = node.thunk();
      const named = astCanonicalName.get(thunk);
      if (named !== undefined) {
        if (ctx.stack.has(named)) return synthTerminating(thunk, path, depth + 1);
        ctx.stack.add(named);
        try {
          return resolve(thunk, path + "~", depth + 1, true);
        } finally {
          ctx.stack.delete(named);
        }
      }
      return resolve(thunk, path + "~", depth + 1);
    }
    if (!skipRef && node !== ast) {
      const canonical = astCanonicalName.get(node);
      if (canonical !== undefined) {
        if (ctx.stack.has(canonical)) return synthTerminating(node, path, depth + 1);
        const entry = entryByName.get(canonical);
        if (entry) {
          ctx.stack.add(canonical);
          try {
            return resolve(entry.ast, path + ">ref", depth + 1, true);
          } finally {
            ctx.stack.delete(canonical);
          }
        }
      }
    }
    if (node._tag === "Objects") {
      const out: Record<string, unknown> = {};
      const check = objectCheckOf(node);
      for (const p of node.propertySignatures ?? []) {
        const name = String(p.name);
        const type = p.type;
        const kinds = realLinks(type).map((l: any) => classifyLink(l));
        if (isOptionalFieldAst(type)) continue;
        if (kinds.some((k: string) => k === "Default" || k === "DefaultKey" || k === "FcOptional")) continue;
        const value = resolve(type, path + "." + name, depth + 1);
        if (value !== undefined) out[name] = value;
      }
      if (check === OBJECT_CHECK.EasHostIdle) {
        out.idleMinutes = 1;
        out.maxSessionMinutes = 60;
      } else if (check === OBJECT_CHECK.ViewportArea) {
        out.width = 1280;
        out.height = 720;
      } else if (check === OBJECT_CHECK.SnapShotKeyChord) {
        out.key = "a";
        out.metaKey = true;
        out.ctrlKey = false;
        out.shiftKey = false;
        out.altKey = false;
        out.modKey = false;
      } else if (check === OBJECT_CHECK.ManagedPolicyRemoteExclusive) {
        if (out.remote !== undefined && (out.settings !== undefined || out.limits !== undefined)) {
          delete out.settings;
          delete out.limits;
        }
      }
      return out;
    }
    if (node._tag === "Union") {
      const links = realLinks(node).map((l: any) => classifyLink(l));
      if (links.includes("ConfirmQuit")) return true;
      if (links.includes("LegacySourceControlWritingStyle")) {
        const l = realLinks(node).find((x: any) => classifyLink(x) === "LegacySourceControlWritingStyle");
        return resolve(l.to, path + ">legacy", depth + 1);
      }
      if (links.includes("ReadAloudProvider")) {
        const l = realLinks(node).find((x: any) => classifyLink(x) === "ReadAloudProvider");
        return resolve(l.to, path + ">readaloud", depth + 1);
      }
      if (links.includes("FcOptional")) {
        const member = (node.types ?? []).find((m: any) => m._tag !== "Undefined");
        return resolve(member, path + "|", depth + 1);
      }
      const members: any[] = node.types ?? [];
      if (members.length === 0) return null;
      const start = Math.min(unionTry, members.length - 1);
      for (let idx = start; idx < members.length; idx += 1) {
        const member = members[idx];
        if (member._tag === "Undefined") continue;
        try {
          const value = resolve(member, path + "|" + String(idx), depth + 1);
          if (value !== undefined) return value;
        } catch {
          // next
        }
      }
      return null;
    }
    if (node._tag === "Arrays") {
      const elements = node.elements ?? [];
      const rest = node.rest ?? [];
      const minLen = elements.length > 0 && rest.length > 0 ? 1 : 0;
      if (minLen === 0) return [];
      const elemAst = rest[0]?.type ?? rest[0] ?? elements[0]?.type ?? elements[0];
      return [resolve(elemAst, path + "[]", depth + 1)];
    }
    if (node._tag === "String") return synthString(node);
    if (node._tag === "Number") return synthNumber(node);
    if (node._tag === "Boolean") return true;
    if (node._tag === "Null") return null;
    if (node._tag === "Unknown") return null;
    if (node._tag === "Literal") return node.literal;
    if (node._tag === "TemplateLiteral") return "script.abc.run";
    if (node._tag === "Declaration") {
      const rep = node.annotations?.representation?.id;
      if (rep === "effect/schema/DateTimeUtc") return "2026-01-02T03:04:05.000Z";
      if (rep === "effect/schema/Json") return null;
      if (rep === "effect/schema/Duration") return resolve(realLinks(node)[0].to, path + ">duration", depth + 1);
      if (rep === "effect/schema/Redacted") return resolve(realLinks(node)[0].to, path + ">redacted", depth + 1);
      if (node.typeParameters?.[0]) return resolve(node.typeParameters[0], path + ">class", depth + 1);
      return null;
    }
    return null;
  };
  return resolve(ast, rootName, 0);
}

function synthTerminating(node: any, path: string, depth: number): unknown {
  if (node._tag === "Union") {
    for (const member of node.types ?? []) {
      if (member._tag === "Literal") return member.literal;
      if (member._tag === "Objects") return synthValue(member, { stack: new Set(), unionTry: 0 }, path);
    }
  }
  if (node._tag === "Objects") return synthValue(node, { stack: new Set(), unionTry: 0 }, path);
  return null;
}

// ---------------------------------------------------------------------------
// Vector generation from TS schemas
// ---------------------------------------------------------------------------

const strippedFor = (name: string) => STRIPPED_FIELDS[name];

function tsDecode(schema: any, raw: unknown): unknown {
  return Schema.decodeUnknownSync(Schema.toCodecJson(schema))(raw);
}

function tsEncode(schema: any, decoded: unknown): unknown {
  return Schema.encodeSync(Schema.toCodecJson(schema))(decoded);
}

type ValidVector = {
  schema: string;
  name: string;
  input: string;
  decoded: string;
  encoded: string;
  roundtrip: string;
  note?: string;
};

function makeValidVector(schemaName: string, raw: unknown, name: string, note?: string): ValidVector {
  const entry = entryByName.get(schemaName);
  if (!entry) throw new Error(`vector schema not found: ${schemaName}`);
  const decoded = tsDecode(entry.schema, raw);
  const encoded = tsEncode(entry.schema, decoded);
  const strip = strippedFor(schemaName);
  const modelDecoded = stripRootFields(toModelJsonForAst(decoded, entry.ast), strip);
  const modelEncoded = stripRootFields(toModelJson(encoded), strip);
  const redecoded = tsDecode(entry.schema, encoded);
  const modelRoundtrip = stripRootFields(toModelJsonForAst(redecoded, entry.ast), strip);
  const vector: ValidVector = {
    schema: schemaName,
    name,
    input: JSON.stringify(raw),
    decoded: JSON.stringify(modelDecoded),
    encoded: JSON.stringify(modelEncoded),
    roundtrip: JSON.stringify(modelRoundtrip),
  };
  if (note) vector.note = note;
  return vector;
}

const validVectors: ValidVector[] = [];
const synthFailures: string[] = [];
for (const entry of targetEntries) {
  try {
    const raw = synthRoot(entry.ast, entry.name, 0);
    validVectors.push(makeValidVector(entry.name, raw, "synth"));
  } catch (error) {
    synthFailures.push(`${entry.name}: ${(error as Error).message.split("\n")[0].slice(0, 140)}`);
  }
}

console.log(`synth vectors: ${validVectors.length}/${targetEntries.length}, failures: ${synthFailures.length}`);
for (const line of synthFailures.slice(0, 80)) console.log("  synth fail:", line);

const CURATED_VALID: Array<{ schema: string; name: string; input: unknown }> = [
  { schema: "auth.AuthWebSocketTicketResult", name: "redacted-trim-date", input: { ticket: "  abc  ", expiresAt: "2026-01-02T03:04:05Z" } },
  { schema: "auth.AuthMcpTokenRequest", name: "redacted-keeps-inner", input: { code: "  xyz  " } },
  { schema: "auth.AuthGrantScopes", name: "standard", input: ["orchestration:read", "settings:write"] },
  { schema: "settings.CodexSettings", name: "binary-path-fallback", input: { binaryPath: "   " } },
  { schema: "settings.CodexSettings", name: "binary-path-trim", input: { binaryPath: "  /bin/codex  " } },
  { schema: "settings.ProjectSettingsOverrides", name: "legacy-writing-style", input: { sourceControlWritingStyle: "  hi  " } },
  {
    schema: "settings.ProjectSettingsOverrides",
    name: "writing-style-object",
    input: { sourceControlWritingStyle: { mode: "custom", customInstructions: "x", followChangeRequestTemplates: true } },
  },
  { schema: "settings.ServerSettings", name: "hidden-tags-filter", input: { hiddenThreadTags: ["a", 1, true, "b"] } },
  { schema: "settings.ServerSettings", name: "durations", input: { automaticGitFetchInterval: 12345, providerHealthRefreshInterval: 60000 } },
  {
    schema: "settings.ServerSettings",
    name: "legacy-model-selection-options",
    input: { textGenerationModelSelection: { provider: "codex", model: "gpt", options: { a: " b ", c: true, d: 1, e: "" } } },
  },
  { schema: "settings.ServerSettings", name: "env-icon-invalid-null", input: { environmentIcon: "nope" } },
  {
    schema: "settings.ServerSettingsPatch",
    name: "writing-style-object",
    input: { sourceControlWritingStyle: { mode: "custom", customInstructions: "x", followChangeRequestTemplates: true } },
  },
  {
    schema: "settings.ServerSettingsUpdateResult",
    name: "sparse-envelope",
    input: { _tag: "SparseServerSettings", settings: { worktreesDirectory: "/tmp/w", automaticGitFetchInterval: 45000 } },
  },
  { schema: "settings.ServerSettingsUpdateResult", name: "plain-wire", input: { worktreesDirectory: "/tmp/w" } },
  { schema: "settings.ServerSettingsUpdateResult", name: "sparse-envelope-empty", input: { _tag: "SparseServerSettings", settings: {} } },
  { schema: "settings.ServerSettingsUpdateResult", name: "sparse-wire-flag", input: { worktreesDirectory: "/tmp/w", sparseWire: true } },
  { schema: "providerInstance.ProviderInstanceEnvironmentVariable", name: "trim-name", input: { name: " FOO ", value: "bar" } },
  {
    schema: "providerInstance.ProviderInstanceEnvironmentVariable",
    name: "secret-wire",
    input: { name: "FOO", value: "", sensitive: true, secret: { provider: "1p", reference: "x" } },
  },
  {
    schema: "providerInstance.ProviderInstanceConfig",
    name: "env-secret",
    input: { driver: "codex", environment: [{ name: "FOO", value: "", sensitive: true, secret: { provider: "1p", reference: "x" } }] },
  },
  {
    schema: "usage.UsageReadError",
    name: "defect-object-cause",
    input: { _tag: "UsageReadError", reason: "scanFailed", detail: "d", cause: { name: "Error", message: "x" } },
  },
  { schema: "usage.UsageReadError", name: "defect-string-cause", input: { _tag: "UsageReadError", reason: "scanFailed", detail: "d", cause: "boom" } },
  { schema: "usage.UsageReadError", name: "defect-missing-cause", input: { _tag: "UsageReadError", reason: "scanFailed", detail: "d" } },
  { schema: "keybindings.KeybindingCommand", name: "script-run", input: "script.abc-1.run" },
  { schema: "managedPolicy.ManagedPolicyDocument", name: "minimal", input: { schemaVersion: 1, organization: "Acme" } },
  {
    schema: "managedPolicy.ManagedPolicyDocument",
    name: "remote",
    input: { schemaVersion: 1, organization: "Acme", remote: { url: "https://example.com/policy.jwt", publicKeys: ["key1"] } },
  },
  {
    schema: "settings.ClientSettingsSchema",
    name: "snap-key",
    input: { snapShotShortcut: { key: "a", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, modKey: false } },
  },
  { schema: "settings.ClientSettingsSchema", name: "snap-both-shift", input: { snapShotShortcut: { kind: "both-shift-keys" } } },
  { schema: "settings.ClientSettingsSchema", name: "snap-modifier-pair", input: { snapShotShortcut: { kind: "modifier-pair", modifier: "meta" } } },
  { schema: "environment.ExecutionEnvironmentCapabilities", name: "fc-optional-invalid-dropped", input: { repositoryIdentity: true, serverInstallation: { kind: "future-manager" } } },
];
for (const curated of CURATED_VALID) {
  try {
    validVectors.push(makeValidVector(curated.schema, curated.input, curated.name));
  } catch (error) {
    console.log(`curated valid FAIL ${curated.schema} ${curated.name}: ${(error as Error).message.split("\n")[0].slice(0, 180)}`);
  }
}

const CURATED_INVALID: Array<{ schema: string; name: string; input: unknown }> = [
  { schema: "auth.AuthMcpTokenRequest", name: "redacted-non-string", input: { code: 123 } },
  { schema: "auth.AuthWebSocketTicketResult", name: "date-invalid", input: { ticket: "abc", expiresAt: "not-a-date" } },
  { schema: "providerInstance.ProviderInstanceConfig", name: "bad-driver", input: { driver: "bad driver" } },
  {
    schema: "providerInstance.ProviderInstanceEnvironmentVariable",
    name: "secret-bad-provider",
    input: { name: "FOO", value: "", sensitive: true, secret: { provider: "bad provider", reference: "x" } },
  },
  {
    schema: "settings.ServerSettings",
    name: "eas-idle-gte-max",
    input: { easDeviceHosts: [{ kind: "eas", id: "h", label: "l", appId: "a", accessToken: "t", maxSessionMinutes: 10, idleMinutes: 10 }] },
  },
  { schema: "settings.ServerSettings", name: "bad-enum-cleanup", input: { storageCleanup: { worktreeKeepWhen: "unknown" } } },
  {
    schema: "settings.ClientSettingsSchema",
    name: "snap-no-modifier",
    input: { snapShotShortcut: { key: "a", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, modKey: false } },
  },
  {
    schema: "settings.ProjectSettingsOverrides",
    name: "bad-writing-style",
    input: { sourceControlWritingStyle: { mode: "weird", customInstructions: "x", followChangeRequestTemplates: true } },
  },
  { schema: "usage.UsageReadError", name: "bad-reason", input: { _tag: "UsageReadError", reason: "nope", detail: "d" } },
  { schema: "keybindings.KeybindingCommand", name: "bad-script-id", input: "script.Bad/.run" },
  { schema: "keybindings.KeybindingCommand", name: "too-long-script-id", input: "script." + "a".repeat(25) + ".run" },
  {
    schema: "managedPolicy.ManagedPolicyDocument",
    name: "remote-and-settings",
    input: { schemaVersion: 1, organization: "Acme", remote: { url: "https://example.com/p", publicKeys: ["k"] }, settings: {} },
  },
  {
    schema: "managedPolicy.ManagedPolicyDocument",
    name: "http-remote-url",
    input: { schemaVersion: 1, organization: "Acme", remote: { url: "http://example.com/p", publicKeys: ["k"] } },
  },
  { schema: "managedPolicy.ManagedPolicyDocument", name: "missing-org", input: { schemaVersion: 1 } },
];

type InvalidVector = { schema: string; name: string; input: string; note?: string };
const invalidVectors: InvalidVector[] = [];
for (const curated of CURATED_INVALID) {
  const entry = entryByName.get(curated.schema);
  if (!entry) throw new Error(`invalid schema not found ${curated.schema}`);
  let rejected = false;
  try {
    tsDecode(entry.schema, curated.input);
  } catch {
    rejected = true;
  }
  if (!rejected) {
    console.log(`curated invalid NOT REJECTED BY TS ${curated.schema} ${curated.name}`);
  }
  invalidVectors.push({ schema: curated.schema, name: curated.name, input: JSON.stringify(curated.input) });
}

// ---------------------------------------------------------------------------
// Parity cross-check fixtures
// ---------------------------------------------------------------------------

const catalogJson = JSON.parse(readFileSync(join(parityDir, "schema-catalog.json"), "utf8"));
const canonicalJson = JSON.parse(readFileSync(join(parityDir, "canonical-json-fixtures.json"), "utf8"));
const invalidJson = JSON.parse(readFileSync(join(parityDir, "invalid-input-fixtures.json"), "utf8"));
const targetFiles = new Set(TARGET_MODULES.map((m) => `${m}.ts`));
const catalogEntryByPlain = new Map<string, any>();
for (const entry of catalogJson.schemas) {
  if (!targetFiles.has(entry.file)) continue;
  if (!catalogEntryByPlain.has(entry.name)) catalogEntryByPlain.set(entry.name, entry);
}
const canonicalTargetName = (plainName: string): string | undefined => {
  const cat = catalogEntryByPlain.get(plainName);
  if (!cat) return undefined;
  const moduleName = cat.file.replace(/\.ts$/, "");
  const name = `${moduleName}.${plainName}`;
  return targetNameSet.has(name) ? name : undefined;
};

const parityCatalog = {
  counts: {
    targetSchemas: targetEntries.length,
    strippedSchemas: STRIPPED_SCHEMA_NAMES.length,
    targetExportedSchemas: allTargetExportedEntries.length,
  },
  targetSchemas: [] as any[],
  strippedSchemas: [] as any[],
  mixedFields: [] as any[],
  strippedWsMethods: [] as any[],
};
for (const entry of allEntries.filter((e) => TARGET_MODULE_SET.has(e.module)).sort((a, b) => a.name.localeCompare(b.name))) {
  const cat = catalogJson.schemas.find((c: any) => c.file === `${entry.module}.ts` && c.name === entry.exportName);
  const info: any = { name: entry.name, plainName: entry.exportName, file: `${entry.module}.ts`, tag: cat?.tag ?? null };
  if (Array.isArray(cat?.fields)) info.fields = cat.fields;
  if (cat?.status === "stripped") {
    info.status = "stripped";
    info.reason = cat.strippedReason ?? "telemetry stripped";
    parityCatalog.strippedSchemas.push(info);
  } else {
    parityCatalog.targetSchemas.push(info);
  }
}
for (const [plainName, fields] of Object.entries(catalogJson.telemetryStripping.mixedSchemaFields)) {
  if (!catalogEntryByPlain.has(plainName)) continue;
  const cat = catalogEntryByPlain.get(plainName);
  const canonical = `${cat.file.replace(/\.ts$/, "")}.${plainName}`;
  if (!targetNameSet.has(canonical)) continue;
  parityCatalog.mixedFields.push({ schema: canonical, plainName, file: cat.file, fields });
}
parityCatalog.mixedFields.sort((a, b) => a.schema.localeCompare(b.schema));
const strippedWsMethods = ["serverCheckOtlpEndpoint", "serverSetTelemetryTier", "agentFeedbackAnswerRequest"];
parityCatalog.strippedWsMethods = strippedWsMethods;

const parityCases: any[] = [];
const parityInvalidCases: any[] = [];
const skippedParity: string[] = [];
for (const c of canonicalJson.cases) {
  const canonical = canonicalTargetName(c.schema);
  if (!canonical) {
    skippedParity.push(c.id);
    continue;
  }
  try {
    const vector = makeValidVector(canonical, c.decodeInput, `parity:${c.id}`, c.note);
    const expectedEncodedCanonical = canonicalizeJson(c.expectedEncoded);
    const gotCanonical = canonicalizeJson(JSON.parse(vector.encoded));
    if (expectedEncodedCanonical !== gotCanonical) {
      console.log(`parity canonical MISMATCH ${c.id}: expected ${expectedEncodedCanonical.slice(0, 140)} got ${gotCanonical.slice(0, 140)}`);
    }
    validVectors.push(vector);
    parityCases.push({
      id: c.id,
      schema: canonical,
      input: vector.input,
      decoded: vector.decoded,
      encoded: vector.encoded,
      expectedEncoded: JSON.stringify(c.expectedEncoded),
      strippedPaths: c.strippedPaths ?? [],
    });
  } catch (error) {
    console.log(`parity canonical FAIL ${c.id}: ${(error as Error).message.split("\n")[0].slice(0, 180)}`);
  }
}
for (const c of invalidJson.cases) {
  const canonical = canonicalTargetName(c.schema);
  if (!canonical) continue;
  let rejected = false;
  try {
    tsDecode(entryByName.get(canonical)!.schema, c.decodeInput);
  } catch {
    rejected = true;
  }
  if (!rejected) console.log(`parity invalid NOT REJECTED BY TS ${c.id}`);
  const vector = { schema: canonical, name: `parity:${c.id}`, input: JSON.stringify(c.decodeInput), note: c.note };
  invalidVectors.push(vector);
  parityInvalidCases.push({ id: c.id, schema: canonical, input: vector.input, note: c.note });
}
const parityFunctionVectors: any[] = [];
for (const f of canonicalJson.functionVectors) {
  if (f.fn === "sessionGrantsScope") {
    parityFunctionVectors.push({ id: f.id, fn: f.fn, args: f.args, expected: f.expected });
  }
}

writeJson("schema_vectors.json", { vectors: validVectors, invalid: invalidVectors });
writeJson("schema_parity.json", {
  catalog: parityCatalog,
  canonicalCases: parityCases,
  invalidCases: parityInvalidCases,
  functionVectors: parityFunctionVectors,
  skippedOutOfScope: skippedParity,
});
console.log(`vectors: ${validVectors.length} valid, ${invalidVectors.length} invalid; parity: ${parityCases.length} canonical, ${parityInvalidCases.length} invalid, skipped ${skippedParity.length}`);

// ---------------------------------------------------------------------------
// Pure function and constant fixtures
// ---------------------------------------------------------------------------

type PureCase = { fn: string; args: unknown[]; expected: unknown };
type PureModule = { constants: Record<string, unknown>; cases: PureCase[] };
const pureModules: Record<string, PureModule> = {};
function pureModule(moduleName: string): PureModule {
  if (!pureModules[moduleName]) pureModules[moduleName] = { constants: {}, cases: [] };
  return pureModules[moduleName];
}

function fnResult(value: unknown): unknown {
  const model = toModelJson(value);
  return model === undefined ? null : model;
}

function recordConstants(moduleName: string, names: string[]) {
  const mod = mods[`${moduleName}.ts`];
  if (!mod) throw new Error(`module ${moduleName} not loaded`);
  const target = pureModule(moduleName).constants;
  for (const name of names) {
    if (!(name in mod)) throw new Error(`missing constant ${moduleName}.${name}`);
    const value = mod[name];
    if (typeof value === "function" || value === undefined) throw new Error(`constant ${moduleName}.${name} is not a value`);
    target[name] = fnResult(value);
  }
}

function recordCase(
  moduleName: string,
  fnName: string,
  args: unknown[],
  opts: { nullAsUndefined?: boolean } = {},
) {
  const mod = mods[`${moduleName}.ts`];
  const fn = mod?.[fnName];
  if (typeof fn !== "function") throw new Error(`missing function ${moduleName}.${fnName}`);
  const callArgs = opts.nullAsUndefined ? args.map((a) => (a === null ? undefined : a)) : args;
  let result: unknown;
  try {
    result = fn(...callArgs);
  } catch (error) {
    console.log(`pure fn THREW ${moduleName}.${fnName} args=${JSON.stringify(args)}: ${(error as Error).message.split("\n")[0].slice(0, 120)}`);
    return;
  }
  pureModule(moduleName).cases.push({ fn: fnName, args, expected: fnResult(result) });
}

// --- auth ---
recordConstants("auth", [
  "AuthOrchestrationReadScope",
  "AuthOrchestrationOperateScope",
  "AuthSettingsWriteScope",
  "AuthProvidersManageScope",
  "AuthEnvironmentMaintainScope",
  "AuthPreviewOperateScope",
  "AuthDiagnosticsReadScope",
  "AuthTerminalReadScope",
  "AuthTerminalOperateScope",
  "AuthSourceControlWriteScope",
  "AuthFilesystemReadScope",
  "AuthFilesystemWriteScope",
  "AuthAccessReadScope",
  "AuthAccessWriteScope",
  "AuthRelayReadScope",
  "AuthRelayWriteScope",
  "AuthRelayConfigureScope",
  "AuthStandardClientScopes",
  "AuthAdministrativeClientScopes",
  "AuthTokenExchangeGrantType",
  "AuthAccessTokenType",
  "AuthEnvironmentBootstrapTokenType",
  "PAIRING_CODE_ALPHABET",
  "PAIRING_CODE_LENGTH",
  "MCP_PEER_LINK_SOFTWARE_ID",
]);
{
  const A = mods["auth.ts"];
  const allScopes: string[] = A.AuthEnvironmentScope.ast.types.map((t: any) => t.literal);
  recordCase("auth", "authScopeResponse", [[]]);
  recordCase("auth", "authScopeResponse", [["review:write", "filesystem:read", "orchestration:operate"]]);
  recordCase("auth", "authScopeResponse", [allScopes]);
  for (const scope of allScopes) {
    recordCase("auth", "authScopeRequiredResponse", [scope]);
  }
  const sessionCases: Array<[unknown, string]> = [
    [{ authenticated: false, scopes: ["orchestration:operate"] }, "orchestration:operate"],
    [{ authenticated: true, permissions: ["filesystem:read"] }, "filesystem:read"],
    [{ authenticated: true, permissions: ["filesystem:read"] }, "settings:write"],
    [{ authenticated: true, permissions: ["filesystem:read"], scopes: ["settings:write"] }, "settings:write"],
    [{ authenticated: true, scopes: ["orchestration:operate"] }, "orchestration:operate"],
    [{ authenticated: true, scopes: ["orchestration:read"] }, "filesystem:read"],
    [{ authenticated: true, scopes: ["orchestration:operate"] }, "filesystem:read"],
    [{ authenticated: true, scopes: ["orchestration:read"], auth: { serverUpdateScope: "orchestration:operate" } }, "orchestration:operate"],
    [{ authenticated: true, scopes: ["orchestration:read"], auth: {} }, "filesystem:read"],
    [{ authenticated: true, scopes: [] }, "orchestration:read"],
    [{ authenticated: true, scopes: ["relay:write"] }, "relay:configure"],
    [{ authenticated: true, scopes: ["relay:configure"] }, "relay:configure"],
    [{ authenticated: true, scopes: ["terminal:operate"] }, "terminal:read"],
    [{ authenticated: true, scopes: ["terminal:read"] }, "terminal:operate"],
  ];
  for (const [session, scope] of sessionCases) recordCase("auth", "sessionGrantsScope", [session, scope]);
  const legacyPermCases: unknown[] = [
    { authenticated: true, permissions: ["orchestration:read"] },
    { authenticated: true, permissions: ["orchestration:operate", "settings:write"] },
    { authenticated: true, permissions: ["filesystem:read"] },
    { authenticated: true, permissions: ["orchestration:read", "terminal:operate"] },
    { authenticated: true, permissions: [] },
    { authenticated: false, permissions: ["orchestration:read"] },
    { authenticated: true },
    { authenticated: true, permissions: ["relay:write"] },
    { authenticated: true, permissions: ["access:read"] },
  ];
  for (const session of legacyPermCases) recordCase("auth", "sessionHasLegacyPermissions", [session]);
  for (const access of ["read-only", "approval-required", "auto-accept-edits", "auto", "full-access"]) {
    recordCase("auth", "mcpClientScopes", [access]);
    recordCase("auth", "mcpApprovalCode", [access, "ABCDEFGHJKLM"]);
  }
  for (const code of [
    "READ-ABCDEFGHJKLM",
    "read-abcdefghjklm",
    "  AUTO-Q8RZ3NWD5KTC  ",
    "SUPERVISED-23456789ABCD",
    "EDITS-23456789ABCD",
    "FULL-23456789ABCD",
    "BOGUS-23456789ABCD",
    "READ-23456789ABC",
    "READ-23456789ABCDE",
    "READ-23456789ABC0",
    "READ-23456789ABC1",
    "READ-23456789ABCI",
    "READ-23456789ABCO",
    "",
    "   ",
  ]) {
    recordCase("auth", "parseMcpApprovalCode", [code]);
  }
  for (const thumbprint of ["ABCDEFGH", "abcdefgh", "", "abc", "A-B_C.D9", "ZZZZZZZZZZZZ", "01234567", "23456789ABCDEFGH"]) {
    recordCase("auth", "connectDeviceVerificationCode", [thumbprint]);
  }
}

// --- providerInstance ---
for (const value of ["codex", "claudeAgent", "a_b-1", "1bad", "bad driver", "a".repeat(64), "a".repeat(65), "", "Codex", "x", 123, null, {}]) {
  recordCase("providerInstance", "isProviderDriverKind", [value]);
}
recordCase("providerInstance", "withProviderUsageAccess", [{ driver: "codex", enabled: true }, "codex", "allowed"]);
recordCase("providerInstance", "withProviderUsageAccess", [null, "claudeAgent", "denied"]);
recordCase("providerInstance", "withProviderUsageAccess", [{ driver: "codex", usageAccess: "denied", config: {} }, "codex", "allowed"]);
for (const driver of ["codex", "claudeAgent", "a_b-1"]) {
  recordCase("providerInstance", "defaultInstanceIdForDriver", [driver]);
}

// --- providerRuntime ---
for (const value of [
  "command_execution",
  "file_change",
  "mcp_tool_call",
  "dynamic_tool_call",
  "collab_agent_tool_call",
  "web_search",
  "image_view",
  "",
  "command",
  "web-search",
  123,
  null,
]) {
  recordCase("providerRuntime", "isToolLifecycleItemType", [value]);
}

// --- usage ---
recordConstants("usage", ["USAGE_CONTRACT_VERSION", "USAGE_MERGE_COMPATIBLE_SINCE"]);

// --- environment ---
recordConstants("environment", [
  "ORCHESTRATION_PROTOCOL_VERSION",
  "ORCHESTRATION_PROTOCOL_VERSION_TEXT",
  "ORCHESTRATION_PROTOCOL_QUERY_PARAM",
  "ORCHESTRATION_PROTOCOL_HEADER",
  "CLIENT_CAPABILITIES_QUERY_PARAM",
  "SETTINGS_SECRET_REFERENCES_CAPABILITY",
  "HTTP_USAGE_LIMIT_SOURCES_CAPABILITY",
  "ENVIRONMENT_MACHINE_KINDS",
  "ENVIRONMENT_NAME_MAX_LENGTH",
]);
for (const value of ["server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio", "", "Server", "tablet", 1, null]) {
  recordCase("environment", "isEnvironmentMachineKind", [value]);
}
recordCase("environment", "repositoryGroupingKeyOf", [{ canonicalKey: "k1" }]);
recordCase("environment", "repositoryGroupingKeyOf", [{ canonicalKey: "k1", origin: { canonicalKey: "origin-key" } }]);
recordCase("environment", "repositoryGroupingKeyOf", [{ canonicalKey: "k1", origin: null }]);
recordCase("environment", "repositoryGroupingDisplayNameOf", [{ canonicalKey: "k1", displayName: "Top", locator: { provider: "github", remoteName: "r" } }]);
recordCase("environment", "repositoryGroupingDisplayNameOf", [
  { canonicalKey: "k1", displayName: "Top", origin: { canonicalKey: "ok", displayName: "Origin" }, locator: { provider: "github", remoteName: "r" } },
]);
recordCase("environment", "repositoryGroupingDisplayNameOf", [
  { canonicalKey: "k1", displayName: "Top", origin: { canonicalKey: "ok" }, locator: { provider: "github", remoteName: "r" } },
]);
recordCase("environment", "repositoryGroupingDisplayNameOf", [{ canonicalKey: "k1", locator: { provider: "github", remoteName: "r" } }]);
recordCase("environment", "repositoryGroupingDisplayNameOf", [{ canonicalKey: "k1", origin: null, locator: { provider: "github", remoteName: "r" } }]);

// --- keybindings ---
recordConstants("keybindings", [
  "MAX_WHEN_EXPRESSION_DEPTH",
  "MAX_SCRIPT_ID_LENGTH",
  "MAX_KEYBINDINGS_COUNT",
  "THREAD_JUMP_KEYBINDING_COMMANDS",
  "MODEL_PICKER_JUMP_KEYBINDING_COMMANDS",
  "STATIC_KEYBINDING_COMMANDS",
]);

// --- providerPolicy ---
recordConstants("providerPolicy", ["DEFAULT_RUNTIME_MODE", "DEFAULT_PROVIDER_INTERACTION_MODE"]);
for (const mode of ["approval-required", "auto-accept-edits", "auto", "full-access"]) {
  for (const ceiling of [null, "approval-required", "auto-accept-edits", "auto", "full-access"]) {
    recordCase("providerPolicy", "isRuntimeModeAbove", [mode, ceiling], { nullAsUndefined: true });
  }
}

// --- managedPolicy ---
{
  const M = mods["managedPolicy.ts"];
  for (const org of ["Acme", "Example Corp", ""]) {
    recordCase("managedPolicy", "managedUpdatesMessage", [org]);
    recordCase("managedPolicy", "managedNightlyDeniedMessage", [org]);
  }
  const summaries: Array<{ name: string; value: unknown }> = [
    { name: "none", value: null },
    { name: "empty", value: { organization: "Acme", lockedSettings: [] } },
    { name: "locked", value: { organization: "Acme", lockedSettings: ["storageCleanup.logsAfterDays", "defaultRuntimeMode"] } },
    { name: "lockedParent", value: { organization: "Acme", lockedSettings: ["storageCleanup"] } },
    { name: "limitsAuto", value: { organization: "Acme", lockedSettings: [], limits: { maxRuntimeMode: "auto" } } },
    { name: "limitsFull", value: { organization: "Acme", lockedSettings: [], limits: { maxRuntimeMode: "full-access" } } },
    { name: "limitsNoMode", value: { organization: "Acme", lockedSettings: [], limits: { previewTunnel: false } } },
    { name: "limitsRemoteOff", value: { organization: "Acme", lockedSettings: [], limits: { clients: ["desktop"] } } },
    { name: "limitsRemoteOn", value: { organization: "Acme", lockedSettings: [], limits: { clients: ["desktop", "remote"] } } },
    { name: "limitsFalse", value: { organization: "Acme", lockedSettings: [], limits: { connect: false, webhookTasks: false, browserCookieImport: false, previewTunnel: false, worktreeLayoutCommands: false, linkedEnvironments: false, mcpGateway: false } } },
    { name: "limitsTrue", value: { organization: "Acme", lockedSettings: [], limits: { connect: true, webhookTasks: true, previewTunnel: true, clients: ["remote"] } } },
    { name: "providers", value: { organization: "Acme", lockedSettings: [], limits: { providers: { allowedDrivers: ["codex"] } } } },
    { name: "updatesOff", value: { organization: "Acme", lockedSettings: [], limits: { updates: { mode: "off" } } } },
    { name: "updatesAuto", value: { organization: "Acme", lockedSettings: [], limits: { updates: { mode: "auto" } } } },
  ];
  for (const summary of summaries) {
    for (const path of ["storageCleanup.logsAfterDays", "storageCleanup.logsAfterDays.x", "storageCleanup", "other"]) {
      recordCase("managedPolicy", "isManagedSettingPath", [summary.value, path], { nullAsUndefined: true });
    }
  }
  for (const cap of ["remoteClients", "connect", "webhookTasks", "browserCookieImport", "previewTunnel", "worktreeLayoutCommands", "linkedEnvironments", "mcpGateway"]) {
    recordCase("managedPolicy", "managedCapabilityDenial", [null, cap], { nullAsUndefined: true });
    recordCase("managedPolicy", "managedCapabilityDenial", [{ organization: "Acme", lockedSettings: [] }, cap], { nullAsUndefined: true });
    recordCase("managedPolicy", "managedCapabilityDenial", [summaries.find((s) => s.name === "limitsFalse")!.value, cap], { nullAsUndefined: true });
    recordCase("managedPolicy", "managedCapabilityDenial", [summaries.find((s) => s.name === "limitsRemoteOff")!.value, cap], { nullAsUndefined: true });
  }
  for (const mode of ["approval-required", "auto-accept-edits", "auto", "full-access"]) {
    recordCase("managedPolicy", "managedRuntimeModeCeilingMessage", ["Acme", mode]);
    recordCase("managedPolicy", "managedRuntimeModeDenial", [null, mode], { nullAsUndefined: true });
    recordCase("managedPolicy", "managedRuntimeModeDenial", [{ organization: "Acme", lockedSettings: [] }, mode]);
    recordCase("managedPolicy", "managedRuntimeModeDenial", [summaries.find((s) => s.name === "limitsAuto")!.value, mode]);
    recordCase("managedPolicy", "managedRuntimeModeDenial", [summaries.find((s) => s.name === "limitsFull")!.value, mode]);
    recordCase("managedPolicy", "clampManagedRuntimeMode", [null, mode], { nullAsUndefined: true });
    recordCase("managedPolicy", "clampManagedRuntimeMode", [summaries.find((s) => s.name === "limitsAuto")!.value, mode]);
    recordCase("managedPolicy", "clampManagedRuntimeMode", [summaries.find((s) => s.name === "limitsFull")!.value, mode]);
    recordCase("managedPolicy", "clampManagedRuntimeMode", [{ organization: "Acme", lockedSettings: [], limits: { maxRuntimeMode: "approval-required" } }, mode]);
    recordCase("managedPolicy", "clampManagedRuntimeMode", [{ organization: "Acme", lockedSettings: [], limits: { maxRuntimeMode: "approval-required" } }, mode, ["auto-accept-edits", "auto"]]);
    recordCase("managedPolicy", "clampManagedRuntimeMode", [{ organization: "Acme", lockedSettings: [], limits: { maxRuntimeMode: "auto" } }, mode, ["approval-required", "auto"]]);
  }
  recordCase("managedPolicy", "managedPolicyDeniedMessage", ["Acme", "webhook tasks"]);
  recordCase("managedPolicy", "managedPolicyDeniedMessage", ["Example Corp", "T3 Connect"]);
  for (const enable of [true, false]) {
    recordCase("managedPolicy", "allowsPreviewTunnel", [{ settings: { enablePreviewTunnel: enable } }]);
    recordCase("managedPolicy", "allowsPreviewTunnel", [{ settings: { enablePreviewTunnel: enable }, managedPolicy: null }]);
    recordCase("managedPolicy", "allowsPreviewTunnel", [{ settings: { enablePreviewTunnel: enable }, managedPolicy: { organization: "Acme", lockedSettings: [], limits: { previewTunnel: false } } }]);
    recordCase("managedPolicy", "allowsPreviewTunnel", [{ settings: { enablePreviewTunnel: enable }, managedPolicy: { organization: "Acme", lockedSettings: [], limits: { previewTunnel: true } } }]);
  }
  for (const summary of summaries) {
    for (const driver of ["codex", "claudeAgent", "cursor"]) {
      recordCase("managedPolicy", "isManagedDriverAllowed", [summary.value, driver], { nullAsUndefined: true });
    }
    recordCase("managedPolicy", "managedUpdatesDenial", [summary.value], { nullAsUndefined: true });
  }
}

// --- settings ---
recordConstants("settings", [
  "DEFAULT_SIDEBAR_PROJECT_SORT_ORDER",
  "MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS",
  "MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS",
  "MAX_SNOOZE_PRESET_MINUTES",
  "MAX_SNOOZE_PRESETS",
  "DEFAULT_SNOOZE_PRESETS",
  "INDEFINITE_SNOOZE_UNTIL",
  "MIN_GLASS_OPACITY",
  "MAX_GLASS_OPACITY",
  "MIN_APPEARANCE_CONTRAST",
  "MAX_APPEARANCE_CONTRAST",
  "MIN_PANEL_ANIMATION_DURATION_MS",
  "MAX_PANEL_ANIMATION_DURATION_MS",
  "MIN_INTERFACE_FONT_SIZE",
  "MAX_INTERFACE_FONT_SIZE",
  "DEFAULT_INTERFACE_FONT_SIZE",
  "MIN_PROMPT_FONT_SIZE",
  "MAX_PROMPT_FONT_SIZE",
  "DEFAULT_PROMPT_FONT_SIZE",
  "MIN_CODE_FONT_SIZE",
  "MAX_CODE_FONT_SIZE",
  "DEFAULT_CODE_FONT_SIZE",
  "MIN_TERMINAL_FONT_SIZE",
  "MAX_TERMINAL_FONT_SIZE",
  "DEFAULT_ENVIRONMENT_IDENTIFICATION_MODE",
  "SNAP_SHOT_MODIFIERS",
  "DEFAULT_BROWSER_VIEWPORT",
  "DEFAULT_BROWSER_AUTO_SHOW_FLOATING_PREVIEW",
  "DEFAULT_BROWSER_LINK_TARGET",
  "DEFAULT_BROWSER_SEARCH_ENGINE",
  "BROWSER_CUSTOM_SEARCH_URL_MAX_LENGTH",
  "CLIENT_LABS_SETTING_KEYS",
  "IDLE_COMPACTION_MODES",
  "DEFAULT_AUTOMATIC_GIT_FETCH_INTERVAL",
  "DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL",
  "DEFAULT_BACKGROUND_ACTIVITY_PROFILE",
  "PROJECT_SCOPED_SERVER_SETTING_KEYS",
  "DATABASE_COMPACTION_RECOMMENDED_BYTES",
  "DEFAULT_WORKFLOW_SKIPPED_RUNS_KEPT",
  "SERVER_SETTINGS_DEFAULTS_DIGEST",
]);
{
  const S = mods["settings.ts"];
  const shortcuts: unknown[] = [
    { kind: "both-shift-keys" },
    { kind: "modifier-pair", modifier: "meta" },
    { key: "a", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, modKey: false },
  ];
  for (const shortcut of shortcuts) recordCase("settings", "isModifierPairShortcut", [shortcut]);
  recordCase("settings", "snapShotShortcutModifierPair", [{ kind: "both-shift-keys" }]);
  for (const modifier of ["shift", "meta", "control", "alt"]) {
    recordCase("settings", "snapShotShortcutModifierPair", [{ kind: "modifier-pair", modifier }]);
    recordCase("settings", "snapShotModifierPairLabel", [modifier, true]);
    recordCase("settings", "snapShotModifierPairLabel", [modifier, false]);
  }
  const statuses: unknown[] = [
    { databaseBytes: 0, reclaimableBytes: 0, incrementalVacuumEnabled: false, compactCommand: "vacuum" },
    { databaseBytes: 1024 ** 3, reclaimableBytes: 1024 ** 3 - 1, incrementalVacuumEnabled: false, compactCommand: "vacuum" },
    { databaseBytes: 2 * 1024 ** 3, reclaimableBytes: 1024 ** 3, incrementalVacuumEnabled: true, compactCommand: "vacuum", canReclaim: false, canReclaimIncremental: true },
    { databaseBytes: 2 * 1024 ** 3, reclaimableBytes: 1024 ** 3, incrementalVacuumEnabled: true, compactCommand: "vacuum", canReclaim: true, canReclaimIncremental: false },
    { databaseBytes: 2 * 1024 ** 3, reclaimableBytes: 1024 ** 3, incrementalVacuumEnabled: false, compactCommand: "vacuum", canReclaim: true, canReclaimIncremental: true },
    { databaseBytes: 2 * 1024 ** 3, reclaimableBytes: 1024 ** 3, incrementalVacuumEnabled: false, compactCommand: "vacuum", canReclaim: false },
    { databaseBytes: 5 * 1024 ** 3, reclaimableBytes: 0, incrementalVacuumEnabled: false, compactCommand: "vacuum" },
    { databaseBytes: 3 * 1024 ** 3, reclaimableBytes: 0, incrementalVacuumEnabled: false, compactCommand: "vacuum" },
    { databaseBytes: 1.5 * 1024 ** 3, reclaimableBytes: 0, incrementalVacuumEnabled: false, compactCommand: "vacuum" },
    { databaseBytes: 10, reclaimableBytes: 1024 ** 3, incrementalVacuumEnabled: false, compactCommand: "vacuum" },
  ];
  for (const status of statuses) {
    recordCase("settings", "shouldRecommendDatabaseCompaction", [status]);
    recordCase("settings", "canReclaimDatabase", [status]);
    recordCase("settings", "databaseReclaimMinutes", [status]);
  }
  for (const approval of [
    { projectId: "p1", instanceId: "codex", server: "t3-code", tool: "shell" },
    { projectId: "p1", instanceId: "claudeAgent", server: "t3-code-direct", tool: "edit" },
  ]) {
    recordCase("settings", "codexMcpToolApprovalKey", [approval]);
  }
  for (const config of [null, [], "x", 5, {}, { enabled: true }, { enabled: false }, { enabled: "yes" }, { enabled: null }]) {
    recordCase("settings", "providerInstanceConfigEnabledFlag", [config]);
  }
  const instances: unknown[] = [
    { driver: "grok", enabled: true },
    { driver: "codex" },
    { driver: "cursor" },
    { driver: "codex", enabled: false },
    { driver: "codex", enabled: true, config: { enabled: false } },
    { driver: "codex", enabled: true, config: { enabled: true } },
    { driver: "codex", config: { enabled: true } },
    { driver: "codex", config: { enabled: false } },
    { driver: "cursor", enabled: true },
    { driver: "cursor", config: { enabled: true } },
    { driver: "cursor", config: { enabled: "yes" } },
    { driver: "codex", enabled: null, config: null },
    { driver: "grok", enabled: false, config: { enabled: true } },
  ];
  for (const instance of instances) recordCase("settings", "resolveProviderInstanceEnabled", [instance]);
  const projectSettingsCases: Array<[unknown, string | null, string]> = [
    [{ providerInstances: {}, projectSettingsOverrides: {} }, null, "codex"],
    [{ providerInstances: {}, projectSettingsOverrides: {} }, null, "claudeAgent"],
    [{ providerInstances: {}, projectSettingsOverrides: {} }, null, "cursor"],
    [{ providerInstances: {}, projectSettingsOverrides: {} }, "p1", "codex"],
    [{ providerInstances: { codex: { driver: "codex", enabled: false } }, projectSettingsOverrides: {} }, null, "codex"],
    [{ providerInstances: { codex: { driver: "codex", enabled: false } }, projectSettingsOverrides: { p1: { providerInstances: { codex: { enabled: true } } } } }, "p1", "codex"],
    [{ providerInstances: { codex: { driver: "codex", enabled: true } }, projectSettingsOverrides: { p1: { providerInstances: { codex: { enabled: false } } } } }, "p1", "codex"],
    [{ providerInstances: { codex: { driver: "codex", enabled: false } }, projectSettingsOverrides: { p1: { providerInstances: { codex: { enabled: true } } } } }, null, "codex"],
    [{ providerInstances: { grok: { driver: "grok", enabled: true } }, projectSettingsOverrides: { p1: { providerInstances: { grok: { enabled: true } } } } }, "p1", "grok"],
    [{ providerInstances: { custom: { driver: "cursor" } }, projectSettingsOverrides: {} }, null, "custom"],
    [{ providerInstances: { custom: { driver: "cursor", enabled: true } }, projectSettingsOverrides: {} }, null, "custom"],
  ];
  for (const [settings, projectId, instanceId] of projectSettingsCases) {
    recordCase("settings", "resolveProjectProviderInstanceEnabled", [settings, projectId, instanceId]);
  }
  const reportedProviders: unknown[] = [
    { instanceId: "codex", driver: "codex", enabled: true, installed: true, auth: { status: "ok" } },
    { instanceId: "grok", driver: "grok", enabled: true, installed: true, auth: { status: "ok" } },
    { instanceId: "grok", driver: "grok", enabled: true, installed: true, availability: "available", auth: { status: "unknown" } },
    { instanceId: "grok", driver: "grok", enabled: true, installed: true, availability: "unavailable", auth: { status: "ok" } },
    { instanceId: "grok", driver: "grok", enabled: true, installed: true, auth: { status: "unauthenticated" } },
    { instanceId: "grok", driver: "grok", enabled: false, installed: true, auth: { status: "ok" } },
    { instanceId: "grok", driver: "grok", enabled: true, installed: false, auth: { status: "ok" } },
    { instanceId: "custom", driver: "cursor", enabled: true, installed: true, auth: { status: "ok" } },
  ];
  for (const provider of reportedProviders) {
    recordCase("settings", "resolveReportedProviderEnabled", [{ providerInstances: {}, projectSettingsOverrides: {} }, null, provider]);
    recordCase("settings", "resolveReportedProviderEnabled", [{ providerInstances: {}, projectSettingsOverrides: { p1: { providerInstances: { codex: { enabled: false }, grok: { enabled: false } } } } }, "p1", provider]);
  }
  recordCase("settings", "resolveReportedProviderEnabled", [
    { providerInstances: { grok: { driver: "grok", enabled: false } }, projectSettingsOverrides: {} },
    null,
    { instanceId: "grok", driver: "grok", enabled: true, installed: true, auth: { status: "ok" } },
  ]);
  recordCase("settings", "resolveReportedProviderEnabled", [
    { providerInstances: { grok: { driver: "grok", config: { enabled: false } } }, projectSettingsOverrides: {} },
    null,
    { instanceId: "grok", driver: "grok", enabled: true, installed: true, auth: { status: "ok" } },
  ]);
  for (const settings of [
    { textGenerators: { tg1: { enabled: true, provider: "openai", baseUrl: "https://x" } } },
    { textGenerators: { tg1: { enabled: false } } },
    { textGenerators: {} },
  ]) {
    recordCase("settings", "textGeneratorForSelection", [settings, "tg1"]);
    recordCase("settings", "textGeneratorForSelection", [settings, "toString"]);
  }
  const selectionSettingsCases: Array<[unknown, string | null, string]> = [
    [{ providerInstances: {}, projectSettingsOverrides: {}, textGenerators: { tg1: { enabled: true } } }, null, "tg1"],
    [{ providerInstances: {}, projectSettingsOverrides: {}, textGenerators: { tg1: { enabled: false } } }, null, "tg1"],
    [{ providerInstances: { codex: { driver: "codex", enabled: true } }, projectSettingsOverrides: {}, textGenerators: {} }, null, "codex"],
    [{ providerInstances: { codex: { driver: "codex", enabled: false } }, projectSettingsOverrides: {}, textGenerators: { codex: { enabled: true } } }, null, "codex"],
    [{ providerInstances: {}, projectSettingsOverrides: {}, textGenerators: {} }, null, "cursor"],
  ];
  for (const [settings, projectId, instanceId] of selectionSettingsCases) {
    recordCase("settings", "resolveTextGenerationSelectionEnabled", [settings, projectId, instanceId]);
  }
  const idleSettings: unknown[] = [
    { compactIdleThreads: false },
    { compactIdleThreads: true },
    { compactIdleThreads: "off" },
    { compactIdleThreads: "beforeCacheExpires" },
    { compactIdleThreads: "onReturn" },
    { compactIdleThreads: false, idleCompaction: "off" },
    { compactIdleThreads: true, idleCompaction: "beforeCacheExpires" },
  ];
  for (const settings of idleSettings) {
    recordCase("settings", "globalIdleCompaction", [settings]);
    recordCase("settings", "readsIdleCompactionModes", [settings]);
    for (const mode of ["onReturn", "beforeCacheExpires", "off"]) {
      recordCase("settings", "withIdleCompaction", [settings, mode]);
      recordCase("settings", "idleCompactionPatch", [settings, mode]);
    }
  }
  recordCase("settings", "withIdleCompaction", [{ compactIdleThreads: false, other: 1 }, "off"]);
  recordCase("settings", "disallowedProviderMessage", [null, "Codex"], { nullAsUndefined: true });
  recordCase("settings", "disallowedProviderMessage", ["Acme", "Codex"]);
  recordCase("settings", "disallowedProviderMessage", ["Example Corp", "Claude"]);
  const projectScopedKeys: string[] = S.PROJECT_SCOPED_SERVER_SETTING_KEYS;
  for (const key of projectScopedKeys) recordCase("settings", "isNullableProjectSettingsOverride", [key]);
  const patchCases: unknown[] = [
    {},
    { requireConnectDeviceApproval: true },
    { enablePreviewTunnel: true },
    { providers: {} },
    { providerInstances: {} },
    { usageLimitSources: {} },
    { textGenerators: {} },
    { secretProviders: {} },
    { autoUpdateProviders: {} },
    { mcpServers: {} },
    { worktreesDirectory: "/x" },
    { providers: {}, worktreesDirectory: "/x" },
    { requireConnectDeviceApproval: true, providers: {} },
    { secretProviders: { a: null } },
    { defaultProjectScripts: [] },
    { projectScriptOverrides: { p: [] } },
    { projectScriptOverrides: { p: null } },
    { projectSettingsOverrides: { p: { defaultProjectScripts: [] } } },
    { projectSettingsOverrides: { p: { mcpServers: { s: { transport: { type: "stdio", command: "x" } } } } } },
    { projectSettingsOverrides: { p: { mcpServers: { s: { enabled: true } } } } },
    { textGenerators: { a: { provider: "openai", baseUrl: "https://x" } } },
    { providerInstances: { codex: { config: { apiKey: { provider: "personal", reference: "x" } } } } },
    { secretProviders: { personal: { driver: "1password", reference: "x" } } },
    { requireConnectDeviceApproval: true, providers: {}, defaultProjectScripts: [] },
  ];
  for (const patch of patchCases) {
    recordCase("settings", "requiredScopesForServerSettingsPatch", [patch]);
  }
  for (const mutation of [
    { type: "project.delete" },
    { type: "project.update" },
    { type: "project.update", scripts: [] },
    { type: "project.create", scripts: [{ name: "dev", command: "npm run dev" }] },
  ]) {
    recordCase("settings", "requiredScopesForProjectMutation", [mutation]);
  }
}

// --- clientRpcPermissions ---
{
  const CR = mods["clientRpcPermissions.ts"];
  const R = mods["rpc.ts"];
  const table: Record<string, string> = {};
  const strippedTable: Record<string, string> = {};
  const strippedMethodNames = new Set<string>(["serverCheckOtlpEndpoint", "serverSetTelemetryTier", "agentFeedbackAnswerRequest"]);
  for (const [method, scope] of Object.entries(CR.CLIENT_GUARDED_RPC_SCOPES)) {
    const stripped = [...strippedMethodNames].some((key) => R.WS_METHODS[key] === method);
    if (stripped) strippedTable[method] = scope as string;
    else table[method] = scope as string;
  }
  pureModule("clientRpcPermissions").constants = { CLIENT_GUARDED_RPC_SCOPES: table, strippedTable };
  const m = R.WS_METHODS;
  const calls: Array<[string, unknown?]> = [
    [m.providerAuthRemoveMethod],
    [m.previewClose],
    [m.serverRunStorageCleanup],
    [m.unknownMethod ?? "unknown.method"],
    ["unknown.method", { a: 1 }],
    [m.guestShareCreate],
    [m.guestShareCreate, {}],
    [m.serverCheckSecretSource],
    [m.serverCheckSecretSource, { provider: "personal", reference: "x" }],
    [m.gitPreparePullRequestThread, { cwd: "/repo", reference: "main", mode: "worktree", threadId: "t" }],
    [m.gitPreparePullRequestThread, { cwd: "/repo", reference: "main", mode: "worktree" }],
    [m.gitPreparePullRequestThread, { cwd: "/repo", reference: "main", mode: "local" }],
    [m.gitPreparePullRequestThread, { cwd: "/repo", reference: "main", mode: "local", threadId: "t" }],
    [m.gitRunStackedAction, { actionId: "a1", cwd: "/repo", action: "create_pr", threadId: "t" }],
    [m.gitRunStackedAction, { actionId: "a1", cwd: "/repo", action: "commit_push_pr", threadId: "t" }],
    [m.gitRunStackedAction, { actionId: "a1", cwd: "/repo", action: "commit_push", threadId: "t" }],
    [m.gitRunStackedAction, { actionId: "a1", cwd: "/repo", action: "create_pr" }],
    [m.peerLinksPairLink, { environmentId: "env-1", access: "read-only" }],
    [m.peerLinksPairLink, { environmentId: "env-1", access: "full-access" }],
    [m.peerLinksPairLink, { environmentId: "env-1", access: "auto" }],
    [m.peerLinksPairLink, { environmentId: "env-1", access: "auto-accept-edits" }],
  ];
  for (const call of calls) {
    const [method, input] = call;
    const hasInput = call.length > 1;
    let result: unknown;
    try {
      result = hasInput ? CR.clientRpcRequiredScopes(method, input) : CR.clientRpcRequiredScopes(method, undefined);
    } catch (error) {
      console.log(`clientRpcRequiredScopes THREW ${method}: ${(error as Error).message.slice(0, 100)}`);
      continue;
    }
    pureModule("clientRpcPermissions").cases.push({
      fn: "clientRpcRequiredScopes",
      args: hasInput ? [method, input] : [method],
      expected: fnResult(result),
    });
  }
}

writeJson("pure_functions.json", pureModules);
console.log(`pure_functions.json: ${Object.keys(pureModules).length} modules, ${Object.values(pureModules).reduce((n, m) => n + m.cases.length, 0)} cases`);
