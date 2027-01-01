// Generates tier-2 contracts schema descriptors (Blood source), fixtures, and parity data
// from the real Effect Schema ASTs in packages/contracts/src.
//
// Run through generate.mts (node blood/packages/contracts/fixtures/generate.mts).

import { createHash } from "node:crypto";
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
  "orchestrationV2",
  "applicationEvent",
  "project",
  "projectClone",
  "git",
  "filesystem",
  "vcs",
  "terminal",
  "sourceControl",
  "issue",
  "pullRequest",
  "pullRequestReviewGuide",
  "review",
  "model",
  "modelSelection",
  "agentSessions",
  "agentTools",
  "assets",
  "chatAttachment",
  "checkpointDiff",
  "composerContext",
  "composerContextClipboard",
  "device",
  "editor",
  "scheduledTask",
  "workflow",
  "workspaceFolders",
  "threadMetadataMcp",
  "threadPullRequest",
  "threadSearch",
  "threadTags",
  "threadTitle",
  "secretReference",
  "secretRequest",
  "environmentHttp",
  "environmentConnectHttp",
  "providerSetup",
  "usageLimitSourceId",
  "milestones",
  "background",
  "wrapped",
  "homeWidget",
  "preview",
  "previewAutomation",
  "previewCapture",
  "guestShare",
  "guestStream",
  "peerLink",
  "relay",
  "relayClient",
  "relayHostRequests",
  "server",
  "settingsSecretValue",
  "speech",
  "readAloud",
  "browserImport",
  "browserProfile",
  "desktopAppActivation",
  "desktopBootstrap",
  "desktopBrowser",
  "ipc",
  "mcpApps",
  "acpRegistry",
  "orchestrationDispatch",
  "orchestrationProject",
  "orchestratorMcp",
  "worktreeMcp",
  "worktreeSetup",
  "t3ProjectFile",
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
  "relay.RelayMobileTelemetrySignal",
  "server.ClientErrorSource",
  "server.OtlpEndpointCheckInput",
  "server.OtlpEndpointCheckResult",
  "server.OtlpEndpointSource",
  "server.OtlpSignal",
  "server.ServerReportClientErrorInput",
  "server.ServerSetTelemetryTierInput",
  "server.ServerTelemetryStatus",
  "server.TelemetryLockSource",
  "server.TelemetryLockedError",
];
// Whole telemetry schemas from parity/goldens/L1-contracts/schema-catalog.json (20 total).
// STRIPPED_SCHEMA_NAMES above counts the 14 stripped schemas in target modules; the set covers
// every catalog-stripped schema so closure never pulls telemetry contracts into the registry.
const ADDITIONAL_STRIPPED_SCHEMA_NAMES = [
  "agentFeedback.AgentFeedbackAnswerInput",
  "agentFeedback.AgentFeedbackKind",
  "agentFeedback.AgentFeedbackPreview",
  "agentFeedback.AgentFeedbackRequestError",
  "agentFeedback.AgentFeedbackRequestStatus",
  "agentFeedback.AgentFeedbackTrace",
];
const STRIPPED_SCHEMA_SET = new Set([...STRIPPED_SCHEMA_NAMES, ...ADDITIONAL_STRIPPED_SCHEMA_NAMES]);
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
  "desktopBootstrap.DesktopBackendBootstrap": [
    "otlpTracesUrl",
    "otlpMetricsUrl",
    "otlpLogsUrl",
    "desktopTelemetryFd",
    "desktopTelemetryControlFd",
  ],
  "resourceTelemetry.ShellEnvironmentPatch": ["DO_NOT_TRACK", "T3CODE_TELEMETRY_ENABLED", "T3CODE_TELEMETRY_TIER"],
  "server.ServerConfigSettingsUpdatedPayload": ["telemetry", "relayTracingAllowed"],
  "server.ServerObservability": [
    "otlpTracesUrl",
    "otlpTracesSource",
    "otlpTracesVariable",
    "otlpTracesEnabled",
    "otlpMetricsUrl",
    "otlpMetricsSource",
    "otlpMetricsVariable",
    "otlpMetricsEnabled",
    "otlpLogsUrl",
    "otlpLogsSource",
    "otlpLogsVariable",
    "otlpLogsEnabled",
    "relayTracingAllowed",
    "telemetry",
  ],
};

// Nested telemetry fields (dotted paths rooted at a descriptor name) not covered by the
// catalog's root-level mixed-field map. server.ServerConfigStreamSettingsPatchedEvent spreads
// TelemetryStatusPush into its payload, which is not a named schema of its own.
const STRIPPED_PATHS: string[] = [
  "server.ServerConfigStreamSettingsPatchedEvent.payload.telemetry",
  "server.ServerConfigStreamSettingsPatchedEvent.payload.relayTracingAllowed",
  "server.CompactServerConfig.settings.agentFeedback",
  "server.CompactServerConfig.settings.telemetryTier",
  "server.CompactServerConfig.settings.telemetryTierUpdatedAt",
  "server.CompactServerConfig.settings.observability",
];
const STRIPPED_VARIANT_FIELDS: Record<string, string[]> = {
  feedback_request: ["preview", "conversationTrace", "feedbackStatus"],
  "feedback_request.record": ["preview", "conversationTrace", "feedbackStatus"],
};

function stripTelemetryVariants(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => stripTelemetryVariants(item));
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  const strip = typeof record.type === "string" ? STRIPPED_VARIANT_FIELDS[record.type] : undefined;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (strip && strip.includes(key)) continue;
    out[key] = stripTelemetryVariants(entry);
  }
  return out;
}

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
  if (Option.isOption(value)) {
    return Option.isSome(value) ? { _tag: "Some", value: toModelJson(value.value) } : { _tag: "None" };
  }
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

function findErrorStructAst(ast: any, tag: string, depth = 0): any | undefined {
  if (!ast || typeof ast !== "object" || depth > 60) return undefined;
  if (ast._tag === "Objects") {
    const tagProp = (ast.propertySignatures ?? []).find((p: any) => String(p.name) === "_tag");
    if (tagProp?.type?._tag === "Literal" && tagProp.type.literal === tag) return ast;
  }
  if (ast._tag === "Declaration") {
    const tp = ast.typeParameters?.[0];
    if (tp?._tag === "Objects") {
      const tagProp = (tp.propertySignatures ?? []).find((p: any) => String(p.name) === "_tag");
      if (tagProp?.type?._tag === "Literal" && tagProp.type.literal === tag) return tp;
    }
  }
  if (ast._tag === "Suspend") return findErrorStructAst(ast.thunk(), tag, depth + 1);
  for (const key of ["types", "propertySignatures", "rest", "elements", "typeParameters"]) {
    const arr = ast[key];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        const found = findErrorStructAst(item?.type ?? item, tag, depth + 1);
        if (found) return found;
      }
    }
  }
  return undefined;
}

function toModelJsonForAst(value: unknown, ast: any): unknown {
  if (value instanceof Error) {
    const tag = (value as any)._tag;
    const struct = typeof tag === "string" ? findErrorStructAst(ast, tag) : undefined;
    if (struct && Array.isArray(struct.propertySignatures)) {
      const out: Record<string, unknown> = {};
      for (const prop of struct.propertySignatures) {
        const name = String(prop.name);
        let raw: unknown;
        if (name === "cause") {
          raw = (value as any).cause;
        } else if (Object.prototype.hasOwnProperty.call(value, name) || (value as any)[name] !== undefined) {
          raw = (value as any)[name];
        }
        if (raw !== undefined) {
          const converted = toModelJsonForAst(raw, prop.type);
          if (converted !== undefined) out[name] = converted;
        }
      }
      return out;
    }
  }
  return toModelJson(value);
}

function unwrapSchemaItem(item: any): any {
  return item && typeof item === "object" && item._tag === undefined && item.type ? item.type : item;
}

function matchUnionBranch(value: unknown, ast: any): any {
  const members = (ast.types ?? []).filter((m: any) => m?._tag !== "Undefined");
  if (members.length === 0) return undefined;
  if (members.length === 1) return members[0];
  const memberObjects = (m: any): any => {
    if (m?._tag === "Objects") return m;
    if (m?._tag === "Declaration") {
      if (m.typeParameters?.[0]?._tag === "Objects") return m.typeParameters[0];
      const link = (m.links ?? [])[0];
      if (link?.to?._tag === "Objects") return link.to;
    }
    return undefined;
  };
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of ["_tag", "type", "kind", "event", "mode"]) {
      if (typeof record[key] !== "string") continue;
      for (const m of members) {
        const obj = memberObjects(m);
        if (!obj) continue;
        const prop = (obj.propertySignatures ?? []).find((p: any) => String(p.name) === key);
        if (prop?.type?._tag === "Literal" && prop.type.literal === record[key]) return m;
      }
    }
    for (const m of members) {
      const obj = memberObjects(m);
      if (!obj) continue;
      let matched = false;
      let mismatch = false;
      for (const prop of obj.propertySignatures ?? []) {
        if (prop.type?._tag !== "Literal") continue;
        const name = String(prop.name);
        if (!(name in record)) continue;
        if (record[name] === prop.type.literal) matched = true;
        else mismatch = true;
      }
      if (matched && !mismatch) return m;
    }
    return undefined;
  }
  for (const m of members) {
    if (m._tag === "Literal" && m.literal === value) return m;
    if (m._tag === "Null" && value === null) return m;
    if (m._tag === "Boolean" && typeof value === "boolean") return m;
    if (m._tag === "String" && typeof value === "string") return m;
    if (m._tag === "Number" && typeof value === "number") return m;
  }
  return undefined;
}

function stripModelByAst(
  value: unknown,
  ast: any,
  ownerPath: string,
  rootAst: any,
  rootName: string,
  isRoot = false,
): unknown {
  if (!ast || typeof ast !== "object") return value;
  if (value === undefined) return value;
  let canonical: string | undefined;
  if (isRoot) canonical = rootName;
  else if (ast !== rootAst) {
    canonical = astCanonicalName.get(ast);
    if (canonical === undefined && ast._tag === "Suspend") {
      const thunk = ast.thunk();
      canonical = astCanonicalName.get(thunk);
    }
  }
  const path = canonical ?? ownerPath;
  const stripFields = canonical ? STRIPPED_FIELDS[canonical] ?? [] : [];
  const tag = ast._tag;
  if (tag === "Suspend") {
    const thunk = ast.thunk();
    return stripModelByAst(value, thunk, path, rootAst, rootName, false);
  }
  if (tag === "Declaration") {
    const rep = ast.annotations?.representation?.id;
    if (rep === "effect/schema/Option") {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const record = value as Record<string, unknown>;
        if (record._tag === "Some" && "value" in record) {
          return { ...record, value: stripModelByAst(record.value, ast.typeParameters?.[0], path + ">option", rootAst, rootName) };
        }
      }
      return value;
    }
    if (rep === "effect/schema/DateTimeUtc" || rep === "effect/schema/Json" || rep === "effect/schema/Duration" || rep === "effect/schema/Redacted") {
      return value;
    }
    const links = (ast.links ?? []).filter((l: any) => l && l._tag !== undefined);
    const unknownLink = links.find((l: any) => l.to?._tag === "Objects" && String(l.source ?? "").length >= 0 && l.to !== ast.typeParameters?.[0]);
    const inner = ast.typeParameters?.[0] ?? links[0]?.to;
    if (!inner) return value;
    if (stripFields.length > 0 && value && typeof value === "object" && !Array.isArray(value)) {
      const filtered: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        if (!stripFields.includes(key)) filtered[key] = entry;
      }
      return stripModelByAst(filtered, inner, path, rootAst, rootName);
    }
    return stripModelByAst(value, inner, path, rootAst, rootName);
  }
  if (tag === "Union") {
    if (ast.context?.isOptional === true && value === undefined) return value;
    const branch = matchUnionBranch(value, ast);
    if (!branch) return value;
    return stripModelByAst(value, branch, path, rootAst, rootName);
  }
  if (tag === "Arrays") {
    if (!Array.isArray(value)) return value;
    const elements = ast.elements ?? [];
    const rest = ast.rest ?? [];
    if (elements.length > 0 && rest.length === 0) {
      return value.map((item, i) => stripModelByAst(item, unwrapSchemaItem(elements[i]), path, rootAst, rootName));
    }
    const elemAst = elements.length > 0 ? unwrapSchemaItem(elements[0]) : unwrapSchemaItem(rest[0]);
    return value.map((item) => stripModelByAst(item, elemAst, path + "[]", rootAst, rootName));
  }
  if (tag === "Objects") {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
    const record = value as Record<string, unknown>;
    const propTypes = new Map<string, any>();
    for (const prop of ast.propertySignatures ?? []) propTypes.set(String(prop.name), prop.type);
    const indexType = ast.indexSignatures?.[0]?.type;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      if (stripFields.includes(key)) continue;
      if (STRIPPED_PATHS.includes(`${path}.${key}`)) continue;
      const propAst = propTypes.get(key) ?? indexType;
      out[key] = propAst ? stripModelByAst(entry, propAst, `${path}.${key}`, rootAst, rootName) : entry;
    }
    return out;
  }
  return value;
}

function stripModelForSchema(model: unknown, schemaName: string, ast: any): unknown {
  return stripModelByAst(model, ast, schemaName, ast, schemaName, true);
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
// RPC definitions (packages/contracts/src/rpc.ts)
// ---------------------------------------------------------------------------

function stripTsComments(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      out += c;
      i += 1;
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
        i += 1;
        if (ch === quote) break;
      }
      continue;
    }
    if (c === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i += 1;
      }
      i += 2;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function findTsMatching(source: string, start: number, open: string, close: string): number {
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    const c = source[i];
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      i += 1;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === quote) break;
        i += 1;
      }
      continue;
    }
    if (c === "/" && (source[i + 1] === "/" || source[i + 1] === "*")) {
      if (source[i + 1] === "/") {
        while (i < source.length && source[i] !== "\n") i += 1;
      } else {
        i += 2;
        while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
        i += 1;
      }
      continue;
    }
    if (c === open) depth += 1;
    else if (c === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTsTopLevel(source: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i];
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      i += 1;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === quote) break;
        i += 1;
      }
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth += 1;
    else if (c === ")" || c === "]" || c === "}") depth -= 1;
    else if (c === "," && depth === 0) {
      parts.push(source.slice(start, i));
      start = i + 1;
    }
  }
  const tail = source.slice(start);
  if (tail.trim().length > 0) parts.push(tail);
  return parts;
}

function parseTsStringMap(source: string, marker: string): Record<string, string> {
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`Could not find ${marker}`);
  const open = source.indexOf("{", start);
  const close = findTsMatching(source, open, "{", "}");
  const inner = stripTsComments(source.slice(open + 1, close));
  const out: Record<string, string> = {};
  for (const part of splitTsTopLevel(inner)) {
    const match = part.trim().match(/^([A-Za-z_$][\w$]*)\s*:\s*"((?:[^"\\]|\\.)*)"$/);
    if (!match) throw new Error(`Unparsed entry in ${marker}: ${part.slice(0, 80)}`);
    out[match[1]] = JSON.parse(`"${match[2]}"`);
  }
  return out;
}

type ParsedRpcCall = { rpcVar: string | null; methodExpr: string; options: Record<string, string> };

function parseRpcCalls(source: string): ParsedRpcCall[] {
  const clean = stripTsComments(source);
  const calls: ParsedRpcCall[] = [];
  let index = 0;
  while ((index = clean.indexOf("Rpc.make(", index)) !== -1) {
    const open = clean.indexOf("(", index);
    const close = findTsMatching(clean, open, "(", ")");
    const args = splitTsTopLevel(clean.slice(open + 1, close));
    const before = clean.slice(Math.max(0, index - 200), index);
    const nameMatch = before.match(/const\s+([A-Za-z0-9_$]+)\s*=\s*$/);
    const rpcVar = nameMatch ? nameMatch[1] : null;
    const methodExpr = args[0].replace(/\s+/g, " ").trim();
    const options: Record<string, string> = {};
    if (args[1]?.trim().startsWith("{")) {
      const inner = args[1].trim().slice(1, -1);
      for (const part of splitTsTopLevel(inner)) {
        const match = part.match(/^\s*([A-Za-z_$][\w$]*)\s*:\s*([\s\S]*)$/);
        if (!match) continue;
        options[match[1]] = match[2].replace(/\s+/g, " ").trim();
      }
    }
    calls.push({ rpcVar, methodExpr, options });
    index = close;
  }
  return calls;
}

const IDENT_RE = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/;
const STRIPPED_RPC_METHODS: Record<string, string> = {
  "agentFeedback.answerRequest": "agent-feedback telemetry",
  "server.checkOtlpEndpoint": "OTLP tracing/export",
  "server.setTelemetryTier": "telemetry tier / fleet sync",
  "server.reportClientError": "crash reporting",
};
const rpcSource = readFileSync(join(srcDir, "rpc.ts"), "utf8");
const wsMethodTable = parseTsStringMap(rpcSource, "export const WS_METHODS = {");
const orchRpcSource = readFileSync(join(srcDir, "orchestrationV2.ts"), "utf8");
const orchMethodTable = parseTsStringMap(orchRpcSource, "export const ORCHESTRATION_V2_WS_METHODS = {");
const parsedRpcCalls = parseRpcCalls(rpcSource);
const rpcModule = mods["rpc.ts"];
const rpcGroup = rpcModule?.WsRpcGroup;
if (!rpcGroup?.requests) throw new Error("WsRpcGroup.requests not available");
const parsedRpcByMethod = new Map<string, ParsedRpcCall & { key: string; table: string; method: string }>();
for (const call of parsedRpcCalls) {
  let key: string | null = null;
  let table: Record<string, string> | null = null;
  let tableName = "";
  let m = call.methodExpr.match(/^WS_METHODS\.([A-Za-z_$][\w$]*)$/);
  if (m) {
    key = m[1];
    table = wsMethodTable;
    tableName = "wsMethods";
  } else {
    m = call.methodExpr.match(/^ORCHESTRATION_V2_WS_METHODS\.([A-Za-z_$][\w$]*)$/);
    if (m) {
      key = m[1];
      table = orchMethodTable;
      tableName = "orchestrationV2Methods";
    }
  }
  if (!key || !table) throw new Error(`Unrecognized Rpc.make method expression: ${call.methodExpr}`);
  if (!(key in table)) throw new Error(`Unknown method key ${key} in ${call.methodExpr}`);
  const method = table[key];
  if (parsedRpcByMethod.has(method)) throw new Error(`Duplicate Rpc.make for ${method}`);
  parsedRpcByMethod.set(method, { ...call, key, table: tableName, method });
}

type RpcFieldEntry = {
  field: "payload" | "success" | "error";
  expr: string;
  inline: boolean;
  schema: any;
  rawSchema: any;
  ast: any;
  descriptor: string;
  inlineRoot: boolean;
};
type RpcEntry = {
  key: string;
  method: string;
  rpcVar: string | null;
  table: "wsMethods" | "orchestrationV2Methods";
  stream: boolean;
  stripped: boolean;
  strippedReason?: string;
  payload: RpcFieldEntry;
  success: RpcFieldEntry;
  error: RpcFieldEntry;
};

function buildRpcEntries(table: Record<string, string>, tableName: "wsMethods" | "orchestrationV2Methods"): RpcEntry[] {
  return Object.entries(table).map(([key, method]) => {
    const call = parsedRpcByMethod.get(method);
    if (!call) throw new Error(`No Rpc.make call found for ${tableName}.${key} (${method})`);
    const rpc = rpcGroup.requests.get(method);
    if (!rpc) throw new Error(`Method ${method} is missing from WsRpcGroup`);
    const stream = call.options.stream === "true";
    const fieldEntry = (field: "payload" | "success" | "error"): RpcFieldEntry => {
      const rawExpr = call.options[field];
      const expr = rawExpr !== undefined ? rawExpr.replace(/\s+/g, " ").trim() : "Schema.Void";
      const inline = rawExpr !== undefined && !IDENT_RE.test(expr);
      // Streaming RPCs in Effect wrap success/error in RpcSchema.StreamSchema and leave
      // errorSchema as Schema.Never; the wire schemas live on successSchema.success/error.
      const wrapped = field === "payload" ? rpc.payloadSchema : stream ? rpc.successSchema?.[field] : rpc[`${field}Schema`];
      const schema = field === "payload" ? rpc.payloadSchema : stream ? rpc.successSchema?.[field] : rpc[`${field}Schema`];
      if (!schema?.ast) throw new Error(`RPC ${method} has no ${field} schema`);
      return { field, expr, inline, schema, ast: schema.ast, descriptor: "", inlineRoot: false, rawSchema: rpc[`${field}Schema`] };
    };
    const stripped = method in STRIPPED_RPC_METHODS;
    return {
      key,
      method,
      rpcVar: call.rpcVar,
      table: tableName,
      stream,
      stripped,
      strippedReason: stripped ? STRIPPED_RPC_METHODS[method] : undefined,
      payload: fieldEntry("payload"),
      success: fieldEntry("success"),
      error: fieldEntry("error"),
    };
  });
}

const rpcEntries: RpcEntry[] = [
  ...buildRpcEntries(wsMethodTable, "wsMethods"),
  ...buildRpcEntries(orchMethodTable, "orchestrationV2Methods"),
];
for (const method of Object.keys(STRIPPED_RPC_METHODS)) {
  if (!rpcEntries.some((entry) => entry.method === method)) {
    throw new Error(`strip list names unknown RPC method ${method}`);
  }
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
  NoControlChars: 6,
  IsoWithOffset: 7,
  WebhookDedupeTemplate: 8,
  Uuid: 9,
  Trimmed: 10,
  NonEmpty: 11,
  SingleLineName: 12,
  PairedSurrogates: 13,
  HttpUrlValid: 14,
  UuidV4: 15,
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
  GoogleVerificationUrl: 23,
  IdChars: 24,
  KebabSlug: 25,
  Monogram: 26,
  ContextKind: 27,
  UnknownComposerContextKind: 28,
  ImageFileExtension: 29,
  HexColor: 30,
  ThemeId: 31,
  HtmlPreviewColor: 32,
  GitMergeBase: 33,
  NpmSpec: 34,
  TimeHmOptionalHourZero: 35,
  WebhookPathExpression: 36,
  WebhookPathPrefix: 37,
  CssVarName: 38,
  CsvItem: 39,
  Sha256Hex: 40,
  AcpAgentId: 41,
  ErrorTag: 42,
  AssetApiPath: 43,
  AttachmentUploadPath: 44,
  LocalOAuthCallback: 45,
  HttpsNoSpace: 46,
  OaiAppClientId: 47,
  HexDash: 48,
  Hex16: 49,
  SecretFieldName: 50,
  HostRequestId: 51,
  CloudSpeechApiKey: 52,
} as const;
const ARRAY_CHECK = {
  None: 0,
  Attachments: 1,
  SpeechCustomWords: 2,
  UniqueHostIds: 3,
  ProviderAttachmentLimits: 4,
  UniqueContextIds: 5,
  UniqueFieldNames: 6,
} as const;
const OBJECT_CHECK = {
  None: 0,
  ManagedPolicyRemoteExclusive: 1,
  SnapShotKeyChord: 2,
  EasHostIdle: 3,
  ViewportArea: 4,
  SnapShotAccessibility: 5,
  TerminalLineRange: 6,
  LimitRecoveryUpdate: 7,
  IndexRange: 8,
  AssistantCitation: 9,
  TurnDiffRange: 10,
  TerminalWriteAbortPair: 11,
  CompactServerConfig: 12,
  PreviewOpenTabReuse: 13,
  PreviewExactlyOneUrlTarget: 14,
  PreviewResizeMode: 15,
  PreviewSinglePointerTarget: 16,
  PreviewExactlyOneSelectorLocator: 17,
  PreviewAtMostOneSelectorLocator: 18,
  PreviewScrollTarget: 19,
  PreviewWaitForCondition: 20,
  RelayDeviceRegistration: 21,
  ThreadMetadataRenameTitle: 22,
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
  BackgroundTaskSubagent: 18,
  BackgroundCommandKind: 19,
  KindUnionFallback: 20,
  UnknownUnionMember: 21,
  ProjectIconLegacy: 22,
  CompactShellWire: 23,
  RecordIdTable: 24,
  FcUnionArray: 25,
  ProjectedTurnItemArray: 26,
  UnknownThreadStreamEvent: 27,
  DeviceHostSplit: 28,
  ClampMax: 29,
  FromJsonString: 30,
  RecordToSelections: 31,
  SpeechBenchmark: 32,
  SpeechBenchmarkTier: 33,
  DropOptional: 34,
  BoundedJson: 35,
  Uint8Array: 36,
} as const;

const B = (value: unknown) => JSON.stringify(value).replace(/\$/g, () => "$$");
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
  ["^https:\\/\\/accounts\\.google\\.com\\/(?:v3\\/)?signin\\/continue\\?[^\\s\\p{Cc}\\\\#]+$", PATTERN.GoogleVerificationUrl],
  ["^[a-zA-Z0-9_-]+$", PATTERN.IdChars],
  ["^[a-z0-9]+(?:-[a-z0-9]+)*$", PATTERN.KebabSlug],
  ["^[\\p{L}\\p{N}][\\p{L}\\p{N}\\p{M}\\u200c\\u200d]*$", PATTERN.Monogram],
  ["^[a-z][a-z0-9-]{0,39}$", PATTERN.ContextKind],
  ["^(?!(?:image|file|terminal|element|preview-annotation|review-comment|mention|skill|thread|environment|response)$)", PATTERN.UnknownComposerContextKind],
  ["\\.(?:avif|gif|icns|ico|jpe?g|png|svg|webp)$", PATTERN.ImageFileExtension],
  ["^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$", PATTERN.HexColor],
  ["^(?!(?:system|light|dark)$)[a-z0-9](?:[a-z0-9-]{0,47})$", PATTERN.ThemeId],
  ["^(?:#[\\da-f]{3,8}|[a-z]+|(?:rgba?|hsla?|oklch|oklab|lch|lab|hwb|color)\\([a-z\\d.,%+ /-]+\\))$", PATTERN.HtmlPreviewColor],
  ["^(?:[0-9a-f]{40}|[0-9a-f]{64}|HEAD)$", PATTERN.GitMergeBase],
  ["^(?:latest|nightly|\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?)$", PATTERN.NpmSpec],
  ["^([01]?\\d|2[0-3]):([0-5]\\d)$", PATTERN.TimeHmOptionalHourZero],
  ["^(body|headers|query)(\\.\\s*[^.\\s][^.]*)*$", PATTERN.WebhookPathExpression],
  ["^(body|headers|query)(\\.|$)", PATTERN.WebhookPathPrefix],
  ["^--[a-z0-9-]{1,40}$", PATTERN.CssVarName],
  ["^[A-Za-z_][A-Za-z0-9_]*$", PATTERN.EnvVarName],
  ["^[^,\\s](?:[^,]*[^,\\s])?$", PATTERN.CsvItem],
  ["^[a-f0-9]{64}$", PATTERN.Sha256Hex],
  ["^[a-z0-9][a-z0-9._-]*$", PATTERN.AcpAgentId],
  ["^[a-zA-Z][a-zA-Z0-9]{0,63}$", PATTERN.ErrorTag],
  ["^\\/api\\/assets\\/(?!\\.{1,2}\\/)[\\w.-]+\\/(?!(?:\\.|%2[eE]){1,2}$)[^/\\\\?#\\s]+$", PATTERN.AssetApiPath],
  ["^\\/api\\/attachments\\/upload\\/(?!\\.{1,2}$)[\\w.-]+$", PATTERN.AttachmentUploadPath],
  ["^http:\\/\\/(?:127\\.0\\.0\\.1|localhost):[1-9]\\d{0,4}\\/auth\\/callback$", PATTERN.LocalOAuthCallback],
  ["^https:\\/\\/\\S+$", PATTERN.HttpsNoSpace],
  ["^oaiapp_[\\w-]+$", PATTERN.OaiAppClientId],
  ["^[a-f0-9-]+$", PATTERN.HexDash],
  ["^[a-f0-9]{16}$", PATTERN.Hex16],
  ["^[A-Za-z][A-Za-z0-9_]{0,31}$", PATTERN.SecretFieldName],
  ["^hr_[A-Za-z0-9_-]{16,64}$", PATTERN.HostRequestId],
  ["^(?![a-z][a-z\\d+.-]*:\\/\\/)[!-~]+$", PATTERN.CloudSpeechApiKey],
  ["^[A-Za-z_][A-Za-z0-9_]*$", PATTERN.EnvVarName],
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
  [PATTERN.GoogleVerificationUrl]: "https://accounts.google.com/signin/continue?x",
  [PATTERN.IdChars]: "abc",
  [PATTERN.KebabSlug]: "abc",
  [PATTERN.Monogram]: "abc",
  [PATTERN.ContextKind]: "abc",
  [PATTERN.UnknownComposerContextKind]: "future-kind",
  [PATTERN.ImageFileExtension]: "a.png",
  [PATTERN.HexColor]: "#aabbcc",
  [PATTERN.ThemeId]: "abc",
  [PATTERN.HtmlPreviewColor]: "#aabbcc",
  [PATTERN.GitMergeBase]: "HEAD",
  [PATTERN.NpmSpec]: "latest",
  [PATTERN.TimeHmOptionalHourZero]: "09:00",
  [PATTERN.WebhookPathExpression]: "body.id",
  [PATTERN.WebhookPathPrefix]: "body",
  [PATTERN.CssVarName]: "--abc",
  [PATTERN.CsvItem]: "abc",
  [PATTERN.Sha256Hex]: "a".repeat(64),
  [PATTERN.AcpAgentId]: "abc",
  [PATTERN.ErrorTag]: "TypeError",
  [PATTERN.AssetApiPath]: "/api/assets/x/y.png",
  [PATTERN.AttachmentUploadPath]: "/api/attachments/upload/x",
  [PATTERN.LocalOAuthCallback]: "http://127.0.0.1:1234/auth/callback",
  [PATTERN.HttpsNoSpace]: "https://example.com",
  [PATTERN.OaiAppClientId]: "oaiapp_abc",
  [PATTERN.HexDash]: "a1-b2",
  [PATTERN.Hex16]: "0123456789abcdef",
  [PATTERN.SecretFieldName]: "Field_1",
  [PATTERN.HostRequestId]: "hr_0123456789abcdef",
  [PATTERN.CloudSpeechApiKey]: "sk-abc123",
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
  if (D.includes("easHosts") && D.includes("simlockHosts") && D.includes("state.hosts")) return "DeviceHostSplit";
  if (D.includes('typeofvalue==="string"') && D.includes("filter")) return "HiddenThreadTags";
  if (D.includes("hydrateSparseEncodedServerSettings") || D.includes("SparseServerSettings")) return "SparseServerSettings";
  if (D.includes("isJsonError")) return "Defect";
  if (D.includes("trimUnescapedCliArgEdges")) return "TrimCli";
  if (D.includes("trimAsciiWhitespace")) return "TrimGit";
  if (D.includes("trim(value)")) return "Trim";
  if (D.includes("self=>self.trim()")) return "Trim";
  if (D.includes("Math.min(value,maximum)")) return "ClampMax";
  if (D.includes("JSON.parse(input") && srcText(tr.encode).replace(/\s+/g, "").includes("JSON.stringify")) return "FromJsonString";
  if (D.includes("Object.entries(record).map(([id,value])=>({id,value}))")) return "RecordToSelections";
  if (D.includes("secondsPer30s:typeofsecondsPer30s")) return "SpeechBenchmark";
  if (D.includes("benchmarkTier:status.benchmarkTier??")) return "SpeechBenchmarkTier";
  if (D === "()=>option.none") return "DropOptional";
  if (D.includes("Redacted_.make")) return "RedactedDecl";
  if (D.includes("Duration_.millis")) return "DurationDecl";
  if (D.includes("makeClassTrusted")) return "ClassDecl";
  if (D.includes("isJson(input)")) return "JsonDecl";
  if (D.includes("isTelemetryTier")) return "TelemetryTier";
  if (D.includes("Option.some(t)") && D.includes("()=>")) return "Passthrough";
  if (D.includes("avalidUTCDateTimestring")) return "DateTimeDecl";
  if (D.includes('kind:"subagent"') && D.includes("childThreadId") && srcText(tr.encode).replace(/\s+/g, "").includes('work:"subagent"')) return "BackgroundTaskSubagent";
  if (D === "()=>to" && srcText(tr.encode).replace(/\s+/g, "") === "()=>literal") return "BackgroundCommandKind";
  if (D.includes('kind:"background_task"') && srcText(tr.encode).replace(/\s+/g, "").includes("Effect.fail")) return "KindUnionFallback";
  if (D.includes("newUnknownUnionMember(")) return "UnknownUnionMember";
  if (D.includes("fromLegacyMonogram") || D.includes('icon.kind!=="lucide"')) return "ProjectIconLegacy";
  if (D.includes("raw.compactShell===true") && D.includes("expandSnapshotStrings")) return "CompactShellWire";
  if (D.includes("expandRecordIds") && D.includes("raw.ids")) return "RecordIdTable";
  if (D.includes("values.filter((value)=>!isUnknownUnionMember(value))")) return "FcUnionArray";
  if (D.includes("rows.filter((projected)=>!isUnknownUnionMember((projected).item)")) return "ProjectedTurnItemArray";
  if (D === "functionNumber(){[nativecode]}") return "JsonNumber";
  if (D.includes('kind:"unknown-event"') && D.includes("eventType")) return "UnknownThreadStreamEvent";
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

function stringSpec(ast: any, allowBareFilter = false, ownerPath = "") {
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
      if (!found) throw new Error(`unknown pattern source ${JSON.stringify(source)} flags=${rep.payload.flags} at ${ownerPath}`);
      pattern = found[1];
    } else if (rep.id === "effect/schema/isUUID") {
      custom = rep.payload?.version === 4 ? STR_CHECK.UuidV4 : STR_CHECK.Uuid;
    } else if (rep.id === "effect/schema/isTrimmed") {
      custom = STR_CHECK.Trimmed;
    } else {
      throw new Error(`unknown string check ${rep.id} at ${ownerPath}`);
    }
  }
  for (const check of customCheckOf(ast)) {
    const expected = check.annotations?.expected;
    const description = check.annotations?.description;
    if (allowBareFilter && check._tag === "Filter" && check.annotations === undefined) continue;
    if (expected === "a non-blank string") custom = STR_CHECK.NonBlank;
    else if (expected === "an https URL") custom = STR_CHECK.HttpsUrl;
    else if (expected === "an http(s) URL") custom = STR_CHECK.HttpUrlValid;
    else if (expected === "a non-empty string") custom = STR_CHECK.NonEmpty;
    else if (expected === undefined) {
      const tail = ownerPath.replace(/\|+$/, "");
      if (description === "a single line of text") custom = STR_CHECK.SingleLineName;
      else if (description === "Reuse it to retry the same call. A new call gets a new key." || description === "Stable idempotency key to reuse when retrying this mutation.") custom = STR_CHECK.PairedSurrogates;
      else if (ownerPath.startsWith("environmentHttp.EnvironmentPreviewOpenUrl")) custom = STR_CHECK.HttpUrlValid;
      else if (tail.endsWith(".runAt")) custom = STR_CHECK.IsoWithOffset;
      else if (tail.endsWith(".replayKey") || tail.endsWith(".coalesceKey")) custom = STR_CHECK.WebhookDedupeTemplate;
      else if (pattern === PATTERN.McpServerName && maxLen === 48) custom = STR_CHECK.McpServerName;
      else if (pattern === PATTERN.ProviderSlug && maxLen === 128) custom = STR_CHECK.DeviceHostId;
      else if (maxLen === 2048) custom = STR_CHECK.UrlHttpNoAuth;
      else if (maxLen === 64) custom = STR_CHECK.NoControlChars;
      else throw new Error(`unknown custom string check pattern=${pattern} max=${maxLen} desc=${JSON.stringify(description)} at ${ownerPath}`);
    } else {
      throw new Error(`unknown custom string expected ${JSON.stringify(expected)} at ${ownerPath}`);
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
    const collectProps = (node: any, depth: number) => {
      if (!node || typeof node !== "object" || depth > 4) return;
      if (node._tag === "Objects") {
        memberProps.push((node.propertySignatures ?? []).map((p: any) => String(p.name)));
      } else if (node._tag === "Union") {
        for (const member of node.types ?? []) collectProps(member, depth + 1);
      } else if (node._tag === "Suspend") {
        try { collectProps(node.thunk(), depth + 1); } catch {}
      }
    };
    collectProps(elem, 0);
    if (memberProps.some((props) => props.includes("term") && props.includes("aliases"))) return ARRAY_CHECK.SpeechCustomWords;
    if (memberProps.some((props) => props.includes("dataUrl") && props.includes("sizeBytes") && props.includes("mimeType"))) {
      return ARRAY_CHECK.ProviderAttachmentLimits;
    }
    if (memberProps.some((props) => props.includes("contextId"))) return ARRAY_CHECK.UniqueContextIds;
    if (memberProps.some((props) => props.includes("name") && props.includes("label") && props.includes("placeholder") && props.includes("secret") && props.includes("optional"))) {
      return ARRAY_CHECK.UniqueFieldNames;
    }
    if (memberProps.some((props) => props.includes("id"))) return ARRAY_CHECK.UniqueHostIds;
    return ARRAY_CHECK.Attachments;
  }
  return ARRAY_CHECK.None;
}

function objectCheckOf(ast: any, allowBareFilter = false): number {
  for (const check of customCheckOf(ast)) {
    const expected = check.annotations?.expected;
    if (check.annotations?.identifier === "OrchestrationTurnDiffRange") return OBJECT_CHECK.TurnDiffRange;
    if (allowBareFilter && check._tag === "Filter" && check.annotations === undefined) {
      const p = (ast.propertySignatures ?? []).map((x: any) => String(x.name));
      if (p.includes("type") && p.includes("payload")) continue;
    }
    if (typeof expected === "string" && expected.startsWith("a policy with either")) return OBJECT_CHECK.ManagedPolicyRemoteExclusive;
    if (expected !== undefined) throw new Error(`unknown object custom expected ${JSON.stringify(expected)}`);
    const props = (ast.propertySignatures ?? []).map((p: any) => String(p.name));
    if (props.includes("tabId") && props.includes("reuseExistingTab")) return OBJECT_CHECK.PreviewOpenTabReuse;
    if (props.includes("tabId") && props.includes("url") && props.includes("target")) return OBJECT_CHECK.PreviewExactlyOneUrlTarget;
    if (props.includes("tabId") && props.includes("mode") && props.includes("preset")) return OBJECT_CHECK.PreviewResizeMode;
    if (props.includes("selector") && props.includes("locator") && props.includes("x") && props.includes("y")) return OBJECT_CHECK.PreviewSinglePointerTarget;
    if (props.includes("tabId") && props.includes("selector") && props.includes("locator") && props.includes("values")) return OBJECT_CHECK.PreviewExactlyOneSelectorLocator;
    if (props.includes("tabId") && props.includes("selector") && props.includes("locator") && props.includes("paths")) return OBJECT_CHECK.PreviewAtMostOneSelectorLocator;
    if (props.includes("tabId") && props.includes("selector") && props.includes("locator") && props.includes("text") && props.includes("urlIncludes")) return OBJECT_CHECK.PreviewWaitForCondition;
    if (props.includes("tabId") && props.includes("selector") && props.includes("locator") && props.includes("text")) return OBJECT_CHECK.PreviewAtMostOneSelectorLocator;
    if (props.includes("tabId") && props.includes("selector") && props.includes("locator") && props.includes("deltaX")) return OBJECT_CHECK.PreviewScrollTarget;
    if (props.includes("deviceId") && props.includes("platform") && props.includes("iosMajorVersion")) return OBJECT_CHECK.RelayDeviceRegistration;
    if (props.includes("threadId") && props.includes("action") && props.includes("title")) return OBJECT_CHECK.ThreadMetadataRenameTitle;
    if (props.includes("idleMinutes") && props.includes("maxSessionMinutes")) return OBJECT_CHECK.EasHostIdle;
    if (props.includes("width") && props.includes("height")) return OBJECT_CHECK.ViewportArea;
    if (props.includes("key") && props.includes("metaKey")) return OBJECT_CHECK.SnapShotKeyChord;
    if (props.includes("lineStart") && props.includes("lineEnd")) return OBJECT_CHECK.TerminalLineRange;
    if (props.includes("resetAt") && props.includes("autoResume") && props.includes("snooze")) return OBJECT_CHECK.LimitRecoveryUpdate;
    if (props.includes("startIndex") && props.includes("endIndex")) return OBJECT_CHECK.IndexRange;
    if (props.includes("start") && props.includes("end") && props.includes("prefix") && props.includes("suffix")) return OBJECT_CHECK.AssistantCitation;
    if (props.includes("data") && props.includes("plainWrite")) return OBJECT_CHECK.TerminalWriteAbortPair;
    if (props.includes("settings") && props.includes("sparseSettings") && props.includes("modelCapabilityProfiles")) return OBJECT_CHECK.CompactServerConfig;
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
  variantStrip: Record<string, string[]>;
  allowBareFilter: boolean;
  unknownTag: { tag: string; knownKinds: string[] } | undefined;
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

function findUnknownTag(ast: any, depth = 0): string | undefined {
  if (!ast || typeof ast !== "object" || depth > 8) return undefined;
  if (ast._tag === "Declaration") {
    for (const l of realLinks(ast)) {
      if (classifyLink(l) === "UnknownUnionMember" && l.to?._tag === "Objects") {
        const p = (l.to.propertySignatures ?? [])[0];
        if (p) return String(p.name);
      }
    }
  }
  for (const key of ["types", "rest", "propertySignatures"]) {
    const arr = ast[key];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        const found = findUnknownTag(item?.type ?? item, depth + 1);
        if (found !== undefined) return found;
      }
    }
  }
  return undefined;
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
      if (links[0] && classifyLink(links[0]) === "DateTimeDecl") startLink = 1;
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
    } else if (links[0] && classifyLink(links[0]) === "UnknownUnionMember") {
      const prevAllow = ctx.allowBareFilter;
      ctx.allowBareFilter = true;
      try {
        node = convertAst(links[0].to, ctx, ownerPath + ">unknown");
      } finally {
        ctx.allowBareFilter = prevAllow;
      }
    } else if (rep === "effect/schema/Option") {
      // Schema.Option JSON codec is a tagged union: { _tag: "Some", value } | { _tag: "None" }.
      const inner = convertAst(ast.typeParameters[0], ctx, ownerPath + ">option");
      node = `unin([stn([fld("_tag", false, lit_str("Some")), fld("value", false, ${inner})], false, 0u64), stn([fld("_tag", false, lit_str("None"))], false, 0u64)], 0u64)`;
    } else if (typeof ast.run === "function" && String(ast.run).includes("isClassValue") && ast.typeParameters?.[0]) {
      const classLink = links[0];
      if (classLink && classifyLink(classLink) === "ClassDecl") startLink = 1;
      node = convertAst(ast.typeParameters[0], ctx, ownerPath + ">class");
    } else if (rep === "effect/schema/Uint8Array") {
      node = `trn(${TRANSFORM.Uint8Array}u64, [], "")`;
    } else if (ann.toCodecJson !== undefined || (String(ast.run).includes("isJson(input)") && !rep)) {
      node = "n_unknown()";
    } else {
      throw new Error(`unknown Declaration at ${ownerPath}: rep=${rep} run=${String(ast.run).replace(/\s+/g, " ").slice(0, 80)}`);
    }
  } else if (tag === "String") {
    const spec = stringSpec(ast, ctx.allowBareFilter, ownerPath);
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
  } else if (tag === "Void") {
    // Effect Schema.Void has a JSON codec that accepts only null and encodes undefined as null;
    // the fixture model maps undefined to JSON null, so it is identical to Null on the wire.
    node = "n_null()";
  } else if (tag === "Never") {
    node = "n_never()";
  } else if (tag === "Undefined") {
    node = "n_undef()";
  } else if (tag === "Unknown") {
    if (customCheckOf(ast).length > 0) {
      node = `trn(${TRANSFORM.BoundedJson}u64, [n_unknown()], "64000")`;
    } else {
      node = "n_unknown()";
    }
  } else if (tag === "Any") {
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
    if (elements.length > 0 && rest.length === 0) {
      const elemNodes = elements.map((e: any, i: number) => convertAst(e, ctx, ownerPath + "[" + String(i) + "]"));
      node = `tupn([${elemNodes.join(", ")}])`;
    } else {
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
    }
  } else if (tag === "Objects") {
    const stripped = ctx.stripFields;
    ctx.stripFields = [];
    try {
      let variantFields: string[] = [];
      const typeProp = (ast.propertySignatures ?? []).find((p: any) => String(p.name) === "type");
      if (typeProp && typeProp.type?._tag === "Literal" && typeof typeProp.type.literal === "string") {
        variantFields = ctx.variantStrip[typeProp.type.literal] ?? [];
      }
      const stripAll = [...stripped, ...variantFields];
      const props = (ast.propertySignatures ?? []).filter(
        (p: any) => !stripAll.includes(String(p.name)) && !STRIPPED_PATHS.includes(`${ownerPath}.${String(p.name)}`),
      );
      const indexSigs = ast.indexSignatures ?? [];
      if (props.length === 0 && indexSigs.length === 1) {
        const idx = indexSigs[0];
        let maxProps = 0;
        for (const check of ast.checks ?? []) {
          const rep = check.annotations?.representation;
          if (rep?.id === "effect/schema/isMaxProperties") {
            const m = rep.payload.maxProperties;
            if (maxProps === 0 || m < maxProps) maxProps = m;
          }
        }
        if (maxProps === 0) {
          const keyAst = idx.parameter;
          const valAst = idx.type;
          const keyPattern = (keyAst.checks ?? []).find((c: any) => c.annotations?.representation?.id === "effect/schema/isPattern")?.annotations?.representation?.payload?.source;
          const valPattern = (valAst.checks ?? []).find((c: any) => c.annotations?.representation?.id === "effect/schema/isPattern")?.annotations?.representation?.payload?.source;
          const hasBareFilter = customCheckOf(ast).some((c: any) => c._tag === "Filter" && c.annotations === undefined);
          if (hasBareFilter && keyPattern === "^--[a-z0-9-]{1,40}$" && valPattern?.includes("rgba?")) {
            maxProps = 48;
          }
        }
        const keyNode = convertAst(idx.parameter, ctx, ownerPath + "[k]");
        const valNode = convertAst(idx.type, ctx, ownerPath + "[]");
        node = `recn(${keyNode}, ${valNode}, ${u64(maxProps)})`;
      } else if (indexSigs.length > 1) {
        throw new Error(`multiple index signatures at ${ownerPath}`);
      } else if (indexSigs.length === 1) {
        const idxType = indexSigs[0].type;
        if (idxType._tag !== "Unknown") throw new Error(`typed index signature alongside props at ${ownerPath}`);
        const check = objectCheckOf(ast, ctx.allowBareFilter);
        const fields = props.map((p: any) => {
          const optional = isOptionalFieldAst(p.type);
          const fieldNode = convertAst(p.type, ctx, ownerPath + "." + String(p.name));
          return `fld(${B(String(p.name))}, ${optional}, ${fieldNode})`;
        });
        node = `stn([${fields.join(", ")}], true, ${check}u64)`;
      } else {
        const check = objectCheckOf(ast, ctx.allowBareFilter);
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
    const unknownMemberSet = new Set<any>();
    let unknownTagName: string | undefined;
    let unknownKnownKinds: string[] = [];
    for (const m of members) {
      if (m._tag !== "Declaration") continue;
      const ml = realLinks(m).find((l: any) => classifyLink(l) === "UnknownUnionMember");
      if (!ml || ml.to?._tag !== "Objects") continue;
      const tagProp = (ml.to.propertySignatures ?? [])[0];
      if (!tagProp) continue;
      unknownMemberSet.add(m);
      unknownTagName = String(tagProp.name);
    }
    if (unknownTagName !== undefined) {
      const known: string[] = [];
      for (const m of members) {
        if (unknownMemberSet.has(m)) continue;
        if (m._tag !== "Objects") continue;
        const kp = (m.propertySignatures ?? []).find((p: any) => String(p.name) === unknownTagName);
        if (kp?.type?._tag === "Literal" && typeof kp.type.literal === "string") known.push(kp.type.literal);
      }
      unknownKnownKinds = known;
    }
    const convertMember = (m: any, path: string): string => {
      if (unknownMemberSet.has(m)) {
        const prev = ctx.unknownTag;
        ctx.unknownTag = { tag: unknownTagName!, knownKinds: unknownKnownKinds };
        try {
          return convertAst(m, ctx, path);
        } finally {
          ctx.unknownTag = prev;
        }
      }
      return convertAst(m, ctx, path);
    };
    const isPlainOptional =
      ast.context?.isOptional === true &&
      !hasFcOptional &&
      members.some((m: any) => m._tag === "Undefined");
    if (isPlainOptional) {
      const rest = members.filter((m: any) => m._tag !== "Undefined");
      if (rest.length === 1) {
        node = `optn(${convertAst(rest[0], ctx, ownerPath + "|")})`;
      } else {
        const unionMembers = rest.map((m: any) => convertMember(m, ownerPath + "|"));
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
          const other = members.filter((m: any) => !(m._tag === "Literal" && typeof m.literal === "string")).map((m: any) => convertMember(m, ownerPath + "|"));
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
              parts.push(convertMember(m, ownerPath + "|"));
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
        const paramObj: Record<string, number> = {};
        const sources: any[] = [];
        if (link.to) sources.push(link.to);
        for (const other of links) {
          if (other !== link && other.to?._tag === "Arrays") sources.push(other.to);
        }
        for (const srcAst of sources) {
          for (const check of srcAst?.checks ?? []) {
            const rep = check.annotations?.representation;
            if (rep?.id === "effect/schema/isMaxLength") paramObj.max_len = rep.payload.maxLength;
            if (rep?.id === "effect/schema/isMinLength") paramObj.min_len = rep.payload.minLength;
          }
          if (customCheckOf(srcAst).some((c: any) => c.annotations === undefined)) paramObj.serialized_limit = 16000000;
        }
        const param = Object.keys(paramObj).length > 0 ? B(JSON.stringify(paramObj)) : '""';
        node = `trn(${TRANSFORM.FcArray}u64, [${node}], ${param})`;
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
      case "DateTimeDecl":
        throw new Error(`DateTimeDecl link not consumed at ${ownerPath}`);
      case "JsonNumber":
        break;
      case "UnknownUnionMember": {
        if (!ctx.unknownTag) throw new Error(`UnknownUnionMember link outside union at ${ownerPath}`);
        const param = JSON.stringify(ctx.unknownTag);
        node = `trn(${TRANSFORM.UnknownUnionMember}u64, [${node}], ${B(param)})`;
        break;
      }
      case "ProjectIconLegacy": {
        const encoded = convertAst(link.to, ctx, ownerPath + ">encoded");
        node = `trn(${TRANSFORM.ProjectIconLegacy}u64, [${node}, ${encoded}], "")`;
        break;
      }
      case "DeviceHostSplit": {
        const encoded = convertAst(link.to, ctx, ownerPath + ">encoded");
        node = `trn(${TRANSFORM.DeviceHostSplit}u64, [${node}, ${encoded}], "")`;
        break;
      }
      case "CompactShellWire": {
        const targetMap: Record<string, string> = {
          "orchestrationV2.OrchestrationV2ShellHttpSnapshot": "shell_http_snapshot",
          "orchestrationV2.OrchestrationV2ArchivedShellSnapshot": "archived_shell_snapshot",
          "orchestrationV2.OrchestrationV2ThreadFamily": "thread_family",
          "orchestrationV2.OrchestrationV2OlderSettledThreadsPage": "older_settled_threads_page",
          "orchestrationV2.OrchestrationV2ShellStreamItem": "shell_stream_item",
        };
        const target = targetMap[ctx.rootName];
        if (!target) throw new Error(`CompactShellWire target unknown for ${ctx.rootName} at ${ownerPath}`);
        node = `trn(${TRANSFORM.CompactShellWire}u64, [${node}], ${B(target)})`;
        break;
      }
      case "UnknownThreadStreamEvent": {
        const prevAllow = ctx.allowBareFilter;
        ctx.allowBareFilter = true;
        let encoded: string;
        try {
          encoded = convertAst(link.to, ctx, ownerPath + ">encoded");
        } finally {
          ctx.allowBareFilter = prevAllow;
        }
        const knownEventTypes: string[] = [];
        const dom = entryByName.get("orchestrationV2.OrchestrationV2DomainEvent");
        for (const m of dom?.ast?.types ?? []) {
          if (m._tag !== "Objects") continue;
          const tp = (m.propertySignatures ?? []).find((p: any) => String(p.name) === "type");
          if (!tp) continue;
          if (tp.type?._tag === "Literal" && typeof tp.type.literal === "string") knownEventTypes.push(tp.type.literal);
          if (tp.type?._tag === "Union") {
            for (const t of tp.type.types ?? []) if (t._tag === "Literal" && typeof t.literal === "string") knownEventTypes.push(t.literal);
          }
        }
        const knownTurnItemTypes: string[] = [];
        const ti = entryByName.get("orchestrationV2.OrchestrationV2TurnItem");
        for (const m of ti?.ast?.types ?? []) {
          if (m._tag !== "Objects") continue;
          const tp = (m.propertySignatures ?? []).find((p: any) => String(p.name) === "type");
          if (tp?.type?._tag === "Literal" && typeof tp.type.literal === "string") knownTurnItemTypes.push(tp.type.literal);
        }
        const param = JSON.stringify({ knownEventTypes, knownTurnItemTypes });
        node = `trn(${TRANSFORM.UnknownThreadStreamEvent}u64, [${node}, ${encoded}], ${B(param)})`;
        break;
      }
      case "FcUnionArray":
      case "ProjectedTurnItemArray": {
        const tag = findUnknownTag(link.to);
        if (!tag) throw new Error(`${kind} link without unknown member tag at ${ownerPath}`);
        const encoded = convertAst(link.to, ctx, ownerPath + ">encoded");
        const code = kind === "FcUnionArray" ? TRANSFORM.FcUnionArray : TRANSFORM.ProjectedTurnItemArray;
        node = `trn(${code}u64, [${node}, ${encoded}], ${B(JSON.stringify({ tag }))})`;
        break;
      }
      case "RecordIdTable": {
        const containerMap: Record<string, string> = {
          "orchestrationV2.OrchestrationV2ThreadBoundedSnapshot": "projection",
          "orchestrationV2.OrchestrationV2ThreadHistoryPage": "top",
          "orchestrationV2.OrchestrationV2ThreadStreamItem": "stream_item",
        };
        const container = containerMap[ctx.rootName];
        if (!container) throw new Error(`RecordIdTable container unknown for ${ctx.rootName} at ${ownerPath}`);
        node = `trn(${TRANSFORM.RecordIdTable}u64, [${node}], ${B(container)})`;
        break;
      }
      case "BackgroundTaskSubagent": {
        const encoded = convertAst(link.to, ctx, ownerPath + ">encoded");
        node = `trn(${TRANSFORM.BackgroundTaskSubagent}u64, [${node}, ${encoded}], "")`;
        break;
      }
      case "BackgroundCommandKind": {
        const encoded = convertAst(link.to, ctx, ownerPath + ">encoded");
        node = `trn(${TRANSFORM.BackgroundCommandKind}u64, [${node}, ${encoded}], "")`;
        break;
      }
      case "KindUnionFallback": {
        const memberAsts: any[] = ast.types ?? [];
        const knownKinds: string[] = [];
        for (const m of memberAsts) {
          let kind: string | undefined;
          for (const ml of realLinks(m)) {
            const to = ml.to;
            if (to?._tag === "Literal" && typeof to.literal === "string") { kind = to.literal; break; }
            if (to?._tag === "Objects") {
              const kp = (to.propertySignatures ?? []).find((p: any) => String(p.name) === "kind");
              if (kp?.type?._tag === "Literal" && typeof kp.type.literal === "string") { kind = kp.type.literal; break; }
            }
          }
          if (kind === undefined && m._tag === "Objects") {
            const kp = (m.propertySignatures ?? []).find((p: any) => String(p.name) === "kind");
            if (kp?.type?._tag === "Literal" && typeof kp.type.literal === "string") kind = kp.type.literal;
          }
          if (kind === undefined) throw new Error(`KindUnionFallback member without kind at ${ownerPath}`);
          knownKinds.push(kind);
        }
        const D = srcText(link.transformation.decode).replace(/\s+/g, "");
        const copyFields = D.includes("taskId") && D.includes("parentTaskId") ? ["taskId", "runId", "description", "parentTaskId"] : [];
        const prevAllow = ctx.allowBareFilter;
        ctx.allowBareFilter = true;
        let encoded: string;
        try {
          encoded = convertAst(link.to, ctx, ownerPath + ">unknown");
        } finally {
          ctx.allowBareFilter = prevAllow;
        }
        const param = JSON.stringify({ kind: "background_task", copyFields, knownKinds });
        node = `trn(${TRANSFORM.KindUnionFallback}u64, [${node}, ${encoded}], ${B(param)})`;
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
      case "ClampMax": {
        const lte = (ast.checks ?? []).find(
          (c: any) => c.annotations?.representation?.id === "effect/schema/isLessThanOrEqualTo",
        );
        const maximum = lte?.annotations?.representation?.payload?.maximum;
        if (typeof maximum !== "number") throw new Error(`ClampMax without maximum at ${ownerPath}`);
        const source = convertAst(link.to, ctx, ownerPath + ">source");
        node = `trn(${TRANSFORM.ClampMax}u64, [${node}, ${source}], ${B(JSON.stringify(maximum))})`;
        break;
      }
      case "FromJsonString": {
        const source = convertAst(link.to, ctx, ownerPath + ">source");
        node = `trn(${TRANSFORM.FromJsonString}u64, [${node}, ${source}], "")`;
        break;
      }
      case "RecordToSelections": {
        const source = convertAst(link.to, ctx, ownerPath + ">source");
        node = `trn(${TRANSFORM.RecordToSelections}u64, [${node}, ${source}], "")`;
        break;
      }
      case "SpeechBenchmark": {
        const source = convertAst(link.to, ctx, ownerPath + ">source");
        node = `trn(${TRANSFORM.SpeechBenchmark}u64, [${node}, ${source}], "")`;
        break;
      }
      case "SpeechBenchmarkTier": {
        const source = convertAst(link.to, ctx, ownerPath + ">source");
        node = `trn(${TRANSFORM.SpeechBenchmarkTier}u64, [${node}, ${source}], "")`;
        break;
      }
      case "DropOptional": {
        const source = convertAst(link.to, ctx, ownerPath + ">source");
        node = `trn(${TRANSFORM.DropOptional}u64, [${node}, ${source}], "")`;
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
    variantStrip: STRIPPED_VARIANT_FIELDS,
    allowBareFilter: false,
    unknownTag: undefined,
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
const syntheticRoots = new Map<string, { ast: any; schema: any; stripFields: string[] }>();
const syntheticNameByAst = new Map<any, string>();

// Process all target roots, extra roots, RPC roots, then any closure refs.
for (const entry of targetEntries) {
  emitDescriptorForName(entry.name, entry.ast, STRIPPED_FIELDS[entry.name] ?? []);
}
for (const name of EXTRA_ROOT_NAMES) {
  const entry = entryByName.get(name)!;
  emitDescriptorForName(name, entry.ast, []);
}

// Register every parity RPC payload/success/error root before emitting descriptors so inline
// roots that repeat (or match an exported schema) resolve to the same descriptor name.
for (const entry of rpcEntries) {
  if (entry.stripped) continue;
  for (const field of [entry.payload, entry.success, entry.error]) {
    const canonical = astCanonicalName.get(field.ast);
    if (canonical !== undefined) {
      if (STRIPPED_SCHEMA_SET.has(canonical)) {
        throw new Error(`RPC ${entry.method} ${field.field} references stripped schema ${canonical}`);
      }
      field.descriptor = canonical;
      continue;
    }
    const existing = syntheticNameByAst.get(field.ast);
    if (existing !== undefined) {
      field.descriptor = existing;
      field.inlineRoot = true;
      continue;
    }
    const base = entry.rpcVar ?? entry.method.replace(/[^A-Za-z0-9_]+/g, "_");
    const name = `rpc.${base}.${field.field}`;
    syntheticNameByAst.set(field.ast, name);
    syntheticRoots.set(name, { ast: field.ast, schema: field.schema, stripFields: [] });
    astCanonicalName.set(field.ast, name);
    field.descriptor = name;
    field.inlineRoot = true;
  }
}
for (const entry of rpcEntries) {
  if (entry.stripped) continue;
  for (const field of [entry.payload, entry.success, entry.error]) {
    if (nameToFn.has(field.descriptor)) continue;
    const synth = syntheticRoots.get(field.descriptor);
    if (synth) {
      emitDescriptorForName(field.descriptor, synth.ast, synth.stripFields);
      continue;
    }
    const named = entryByName.get(field.descriptor);
    if (!named) throw new Error(`RPC descriptor ${field.descriptor} not found`);
    emitDescriptorForName(field.descriptor, named.ast, STRIPPED_FIELDS[field.descriptor] ?? []);
  }
}

function rootInfo(name: string): { schema: any; ast: any; strip: string[] | undefined } | undefined {
  const entry = entryByName.get(name);
  if (entry) return { schema: entry.schema, ast: entry.ast, strip: STRIPPED_FIELDS[name] };
  const synth = syntheticRoots.get(name);
  if (synth) return { schema: synth.schema, ast: synth.ast, strip: synth.stripFields.length > 0 ? synth.stripFields : undefined };
  return undefined;
}

let progress = true;
while (progress) {
  progress = false;
  for (const name of [...neededExternal]) {
    if (nameToFn.has(name)) continue;
    const info = rootInfo(name);
    if (!info) throw new Error(`needed schema ${name} not found`);
    emitDescriptorForName(name, info.ast, STRIPPED_FIELDS[name] ?? []);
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

${enumMapper("str_check_of", ["None", "NonBlank", "HttpsUrl", "UrlHttpNoAuth", "DeviceHostId", "McpServerName", "NoControlChars", "IsoWithOffset", "WebhookDedupeTemplate", "Uuid", "Trimmed", "NonEmpty", "SingleLineName", "PairedSurrogates", "HttpUrlValid", "UuidV4"], "contracts.schema_runtime.StrCheck")}

${enumMapper("pattern_of", ["None", "LowerSlug", "ScriptId", "DriverSlug", "ProviderSlug", "EnvVarName", "NoNewlines", "HttpUrlPrefix", "LowerId", "ImageMime", "PngDataUrl", "NotImageOrFile", "AppId", "AutoCompactWindow", "GpuAccel", "McpServerName", "NoWhitespaceDash", "HttpUrlExact", "TimeHm", "NoControlChars", "ModelRoute", "DateDay", "HttpsUrl", "GoogleVerificationUrl", "IdChars", "KebabSlug", "Monogram", "ContextKind", "UnknownComposerContextKind", "ImageFileExtension", "HexColor", "ThemeId", "HtmlPreviewColor", "GitMergeBase", "NpmSpec", "TimeHmOptionalHourZero", "WebhookPathExpression", "WebhookPathPrefix", "CssVarName", "CsvItem", "Sha256Hex", "AcpAgentId", "ErrorTag", "AssetApiPath", "AttachmentUploadPath", "LocalOAuthCallback", "HttpsNoSpace", "OaiAppClientId", "HexDash", "Hex16", "SecretFieldName", "HostRequestId", "CloudSpeechApiKey"], "contracts.schema_runtime.PatternKind")}

${enumMapper("array_check_of", ["None", "Attachments", "SpeechCustomWords", "UniqueHostIds", "ProviderAttachmentLimits", "UniqueContextIds", "UniqueFieldNames"], "contracts.schema_runtime.ArrayCheck")}

${enumMapper("object_check_of", ["None", "ManagedPolicyRemoteExclusive", "SnapShotKeyChord", "EasHostIdle", "ViewportArea", "SnapShotAccessibility", "TerminalLineRange", "LimitRecoveryUpdate", "IndexRange", "AssistantCitation", "TurnDiffRange", "TerminalWriteAbortPair", "CompactServerConfig", "PreviewOpenTabReuse", "PreviewExactlyOneUrlTarget", "PreviewResizeMode", "PreviewSinglePointerTarget", "PreviewExactlyOneSelectorLocator", "PreviewAtMostOneSelectorLocator", "PreviewScrollTarget", "PreviewWaitForCondition", "RelayDeviceRegistration", "ThreadMetadataRenameTitle"], "contracts.schema_runtime.ObjectCheck")}

${enumMapper("transform_of", ["Default", "DefaultKey", "FcOptional", "FcNullable", "FcArray", "OmittedWhenNull", "ModelSelection", "ProviderInstanceEnvVar", "ChatFileAttachment", "ProviderOptionSelections", "ConfirmQuit", "ReadAloudProvider", "LegacySourceControlWritingStyle", "BinaryPathFallback", "HiddenThreadTags", "DurationFromMillis", "SparseServerSettings", "Defect", "BackgroundTaskSubagent", "BackgroundCommandKind", "KindUnionFallback", "UnknownUnionMember", "ProjectIconLegacy", "CompactShellWire", "RecordIdTable", "FcUnionArray", "ProjectedTurnItemArray", "UnknownThreadStreamEvent", "DeviceHostSplit", "ClampMax", "FromJsonString", "RecordToSelections", "SpeechBenchmark", "SpeechBenchmarkTier", "DropOptional", "BoundedJson", "Uint8Array"], "contracts.schema_runtime.TransformKind")}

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
priv fn n_never() -> contracts.schema_runtime.Node { contracts.schema_runtime.Node.Never }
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

priv fn tupn(move elems: Vec<contracts.schema_runtime.Node>) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Tuple { elems: elems }
}

priv fn recn(move key: contracts.schema_runtime.Node, move value: contracts.schema_runtime.Node, max_props: u64) -> contracts.schema_runtime.Node {
    contracts.schema_runtime.Node.Record { key: [key], value: [value], max_props: max_props }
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
// RPC definitions (generated Blood source + fixtures + golden cross-check)
// ---------------------------------------------------------------------------

function canonicalJsonForFingerprint(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJsonForFingerprint).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJsonForFingerprint(record[key])}`).join(",")}}`;
}

function jsonSchemaFingerprint(schema: any): { sha256: string; bytes: number } {
  const canonical = canonicalJsonForFingerprint(Schema.toJsonSchemaDocument(schema));
  return { sha256: createHash("sha256").update(canonical).digest("hex"), bytes: canonical.length };
}

const wsMethodsGolden = JSON.parse(readFileSync(join(parityDir, "ws-methods.json"), "utf8"));
const goldenEntries: any[] = [...wsMethodsGolden.wsMethods.entries, ...wsMethodsGolden.orchestrationV2Methods.entries];
const goldenByMethod = new Map<string, any>(goldenEntries.map((entry) => [entry.method, entry]));
if (goldenEntries.length !== rpcEntries.length) {
  throw new Error(`golden ws-methods count ${goldenEntries.length} != rpc.ts Rpc.make count ${rpcEntries.length}`);
}
const goldenMismatches: any[] = [];
const goldenMethods: any[] = [];
const goldenStripped: any[] = [];
let goldenRefsMatch = true;
let goldenStreamMatch = true;
let goldenNamesMatch = true;
let goldenStrippedMatch = true;

for (const entry of rpcEntries) {
  const golden = goldenByMethod.get(entry.method);
  if (!golden) throw new Error(`method ${entry.method} missing from ws-methods golden`);
  if (golden.key !== entry.key || golden.rpc !== entry.rpcVar) {
    goldenNamesMatch = false;
    goldenMismatches.push({ method: entry.method, field: "name", golden: [golden.key, golden.rpc], actual: [entry.key, entry.rpcVar] });
  }
  if (Boolean(golden.stream) !== entry.stream) {
    goldenStreamMatch = false;
    goldenMismatches.push({ method: entry.method, field: "stream", golden: golden.stream, actual: entry.stream });
  }
  const goldenIsStripped = golden.status === "stripped";
  if (goldenIsStripped !== entry.stripped) {
    goldenStrippedMatch = false;
    goldenMismatches.push({ method: entry.method, field: "status", golden: golden.status ?? "parity", actual: entry.stripped ? "stripped" : "parity" });
  }
  if (entry.stripped) {
    goldenStripped.push({
      key: entry.key,
      method: entry.method,
      rpc: entry.rpcVar,
      reason: entry.strippedReason,
      goldenReason: golden.strippedReason ?? null,
      stream: entry.stream,
    });
    continue;
  }
  for (const field of ["payload", "success", "error"] as const) {
    const fe = entry[field];
    const gfield = golden[field];
    if (gfield?.ref !== fe.expr) {
      goldenRefsMatch = false;
      goldenMismatches.push({ method: entry.method, field: `${field}.ref`, golden: gfield?.ref, actual: fe.expr });
    }
    const actual = jsonSchemaFingerprint(fe.rawSchema);
    if (gfield?.jsonSchemaSha256 !== actual.sha256 || gfield?.jsonSchemaBytes !== actual.bytes) {
      goldenMismatches.push({
        method: entry.method,
        field,
        reason: "schema fingerprint differs from golden (source commit drift or stream wrapper)",
        goldenSha256: gfield?.jsonSchemaSha256,
        goldenBytes: gfield?.jsonSchemaBytes,
        actualSha256: actual.sha256,
        actualBytes: actual.bytes,
      });
    }
  }
  goldenMethods.push({
    key: entry.key,
    method: entry.method,
    rpc: entry.rpcVar,
    table: entry.table,
    stream: entry.stream,
    payload: { ref: golden.payload.ref, inline: golden.payload.inline === true },
    success: { ref: golden.success.ref, inline: golden.success.inline === true },
    error: { ref: golden.error.ref, inline: golden.error.inline === true },
  });
}

const parityEntries = rpcEntries.filter((entry) => !entry.stripped);
const descriptorRoots = new Set<string>();
for (const entry of parityEntries) {
  descriptorRoots.add(entry.payload.descriptor);
  descriptorRoots.add(entry.success.descriptor);
  descriptorRoots.add(entry.error.descriptor);
}
const inlineRootCount = [...descriptorRoots].filter((name) => syntheticRoots.has(name)).length;

const rpcDefinitionSource = (() => {
  const lines: string[] = [];
  lines.push("// Generated by blood/packages/contracts/fixtures/generate_schemas.mts from packages/contracts/src/rpc.ts.");
  lines.push("// Do not edit by hand; run the generator after upstream changes.");
  lines.push(`// Telemetry stripped per project policy: ${goldenStripped.map((e: any) => e.method).join(", ")}.`);
  lines.push("namespace contracts.rpc_definitions");
  lines.push("");
  lines.push("@derive(Eq, Show)");
  lines.push("pub struct RpcDefinition {");
  lines.push("    pub key: str,");
  lines.push("    pub method: str,");
  lines.push("    pub rpc: str,");
  lines.push("    pub table: str,");
  lines.push("    pub stream: bool,");
  lines.push("    pub payload: str,");
  lines.push("    pub success: str,");
  lines.push("    pub error: str,");
  lines.push("}");
  lines.push("");
  lines.push("@derive(Eq, Show)");
  lines.push("pub struct StrippedRpcMethod {");
  lines.push("    pub method: str,");
  lines.push("    pub reason: str,");
  lines.push("}");
  lines.push("");
  lines.push(`pub const RPC_DEFINITIONS: [RpcDefinition; ${parityEntries.length}] = [`);
  for (const entry of parityEntries) {
    lines.push(
      `    RpcDefinition { key: ${B(entry.key)}, method: ${B(entry.method)}, rpc: ${B(entry.rpcVar)}, table: ${B(entry.table)}, stream: ${entry.stream ? "true" : "false"}, payload: ${B(entry.payload.descriptor)}, success: ${B(entry.success.descriptor)}, error: ${B(entry.error.descriptor)} },`,
    );
  }
  lines.push("];");
  lines.push("");
  lines.push(`pub const STRIPPED_RPC_METHODS: [StrippedRpcMethod; ${goldenStripped.length}] = [`);
  for (const entry of goldenStripped) {
    lines.push(`    StrippedRpcMethod { method: ${B(entry.method)}, reason: ${B(entry.reason)} },`);
  }
  lines.push("];");
  lines.push("");
  lines.push("pub fn definition(method: str) -> Option<RpcDefinition> {");
  lines.push("    match method {");
  for (const entry of parityEntries) {
    lines.push(
      `        ${B(entry.method)} => .Some(RpcDefinition { key: ${B(entry.key)}, method: ${B(entry.method)}, rpc: ${B(entry.rpcVar)}, table: ${B(entry.table)}, stream: ${entry.stream ? "true" : "false"}, payload: ${B(entry.payload.descriptor)}, success: ${B(entry.success.descriptor)}, error: ${B(entry.error.descriptor)} }),`,
    );
  }
  lines.push("        _ => .None,");
  lines.push("    }");
  lines.push("}");
  lines.push("");
  return lines.join("\n");
})();
writeFileSync(join(bloodSrcDir, "rpc_definitions.blood"), rpcDefinitionSource);

const rpcMethodsFixture = {
  schemaVersion: 1,
  source: "packages/contracts/src/rpc.ts",
  golden: "parity/goldens/L1-contracts/ws-methods.json",
  counts: {
    rpcDefinitions: parityEntries.length,
    wsMethods: parityEntries.filter((e) => e.table === "wsMethods").length,
    orchestrationV2Methods: parityEntries.filter((e) => e.table === "orchestrationV2Methods").length,
    streaming: parityEntries.filter((e) => e.stream).length,
    strippedMethods: goldenStripped.length,
    upstreamRpcMethods: rpcEntries.length,
    goldenMethods: goldenMethods.length,
    goldenStrippedMethods: goldenStripped.length,
    descriptorRoots: descriptorRoots.size,
    namedRoots: descriptorRoots.size - inlineRootCount,
    inlineRoots: inlineRootCount,
  },
  goldenCrossCheck: {
    namesMatch: goldenNamesMatch,
    refsMatch: goldenRefsMatch,
    streamMatch: goldenStreamMatch,
    strippedMatch: goldenStrippedMatch,
    schemaFingerprintMismatches: goldenMismatches.filter((m: any) => m.field === "payload" || m.field === "success" || m.field === "error"),
    mismatches: goldenMismatches,
  },
  methods: parityEntries.map((entry) => ({
    key: entry.key,
    method: entry.method,
    rpc: entry.rpcVar,
    table: entry.table,
    stream: entry.stream,
    payload: { ref: entry.payload.expr, inline: entry.payload.inline, descriptor: entry.payload.descriptor },
    success: { ref: entry.success.expr, inline: entry.success.inline, descriptor: entry.success.descriptor },
    error: { ref: entry.error.expr, inline: entry.error.inline, descriptor: entry.error.descriptor },
  })),
  stripped: goldenStripped,
  goldenMethods,
  goldenStripped,
};
writeJson("rpc_methods.json", rpcMethodsFixture);
console.log(
  `rpc_definitions.blood: ${parityEntries.length} definitions (${parityEntries.filter((e) => e.stream).length} streaming), ${goldenStripped.length} stripped; descriptor roots ${descriptorRoots.size} (${inlineRootCount} inline); golden mismatches ${goldenMismatches.length}`,
);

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
  } else if (spec.custom === STR_CHECK.IsoWithOffset) {
    sample = "2026-01-02T03:04:05Z";
  } else if (spec.custom === STR_CHECK.WebhookDedupeTemplate) {
    sample = "{{body.id}}";
  } else if (spec.custom === STR_CHECK.Uuid) {
    sample = "00000000-0000-0000-0000-000000000000";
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
  if (tag === "Void") return null;
  if (tag === "Never") return undefined;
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
    if (rep === "effect/schema/Option") {
      return { _tag: "Some", value: synthValue(ast.typeParameters[0], ctx, ownerPath + ">option") };
    }
    if (ast.typeParameters?.[0]) return synthValue(ast.typeParameters[0], ctx, ownerPath + ">class");
    return null;
  }
  if (tag === "Arrays") {
    const elements = ast.elements ?? [];
    const rest = ast.rest ?? [];
    if (elements.length > 0 && rest.length === 0) {
      return elements.map((e: any, i: number) => synthValue(e, ctx, ownerPath + "[" + String(i) + "]"));
    }
    const minLenCheck = (ast.checks ?? []).find((c: any) => c.annotations?.representation?.id === "effect/schema/isMinLength")?.annotations?.representation?.payload?.minLength ?? 0;
    const minLen = elements.length > 0 && rest.length > 0 ? 1 : minLenCheck;
    if (minLen === 0) return [];
    const elemAst = rest[0]?.type ?? rest[0] ?? elements[0]?.type ?? elements[0];
    return [synthValue(elemAst, ctx, ownerPath + "[]")];
  }
  if (tag === "Objects") {
    const out: Record<string, unknown> = {};
    const isRecord = (ast.propertySignatures ?? []).length === 0 && (ast.indexSignatures ?? []).length === 1;
    const check = isRecord ? OBJECT_CHECK.None : objectCheckOf(ast);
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
        const entry = rootInfo(canonical);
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
      const isRecord = (node.propertySignatures ?? []).length === 0 && (node.indexSignatures ?? []).length === 1;
      const check = isRecord ? OBJECT_CHECK.None : objectCheckOf(node);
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
      if (elements.length > 0 && rest.length === 0) {
        const out: unknown[] = [];
        for (let i = 0; i < elements.length; i += 1) out.push(resolve(elements[i], path + "[" + String(i) + "]", depth + 1));
        return out;
      }
      const minLenCheck = (node.checks ?? []).find((c: any) => c.annotations?.representation?.id === "effect/schema/isMinLength")?.annotations?.representation?.payload?.minLength ?? 0;
      const minLen = elements.length > 0 && rest.length > 0 ? 1 : minLenCheck;
      if (minLen === 0) return [];
      const elemAst = rest[0]?.type ?? rest[0] ?? elements[0]?.type ?? elements[0];
      return [resolve(elemAst, path + "[]", depth + 1)];
    }
    if (node._tag === "String") return synthString(node);
    if (node._tag === "Number") return synthNumber(node);
    if (node._tag === "Boolean") return true;
    if (node._tag === "Null") return null;
    if (node._tag === "Void") return null;
    if (node._tag === "Never") return undefined;
    if (node._tag === "Unknown") return null;
    if (node._tag === "Literal") return node.literal;
    if (node._tag === "TemplateLiteral") return "script.abc.run";
    if (node._tag === "Declaration") {
      const rep = node.annotations?.representation?.id;
      if (rep === "effect/schema/DateTimeUtc") return "2026-01-02T03:04:05.000Z";
      if (rep === "effect/schema/Json") return null;
      if (rep === "effect/schema/Duration") return resolve(realLinks(node)[0].to, path + ">duration", depth + 1);
      if (rep === "effect/schema/Redacted") return resolve(realLinks(node)[0].to, path + ">redacted", depth + 1);
      if (rep === "effect/schema/Option") return { _tag: "Some", value: resolve(node.typeParameters[0], path + ">option", depth + 1) };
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
  const entry = rootInfo(schemaName);
  if (!entry) throw new Error(`vector schema not found: ${schemaName}`);
  const decoded = tsDecode(entry.schema, raw);
  const encoded = tsEncode(entry.schema, decoded);
  const strip = entry.strip;
  const modelDecoded = stripTelemetryVariants(stripModelForSchema(toModelJsonForAst(decoded, entry.ast), schemaName, entry.ast)) ?? null;
  const modelEncoded = stripTelemetryVariants(stripModelForSchema(toModelJson(encoded), schemaName, entry.ast)) ?? null;
  const redecoded = tsDecode(entry.schema, encoded);
  const modelRoundtrip = stripTelemetryVariants(stripModelForSchema(toModelJsonForAst(redecoded, entry.ast), schemaName, entry.ast)) ?? null;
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
  { schema: "orchestrationV2.OrchestrationV2LimitRecoveryUpdate", name: "auto-resume", input: { runId: "run-1", resetAt: "2026-01-01T00:00:00Z", autoResume: true } },
  { schema: "orchestrationV2.OrchestrationV2LimitRecoveryUpdate", name: "snooze", input: { runId: "run-1", resetAt: "2026-01-01T00:00:00Z", snooze: false } },
  { schema: "orchestrationV2.OrchestrationV2TurnItemJson", name: "feedback-request-stripped", input: { id: "ti-1", threadId: "thread-1", runId: null, nodeId: null, providerThreadId: null, providerTurnId: null, nativeItemRef: null, parentItemId: null, ordinal: 0, status: "completed", title: null, startedAt: null, completedAt: null, updatedAt: "2026-01-01T00:00:00.000Z", type: "feedback_request", preview: { kind: "bug", subject: "s", expected: "e", actual: "a", workaround: "w", trace: null }, feedbackStatus: "pending" } },
  { schema: "orchestrationV2.OrchestrationV2PendingBackgroundTask", name: "unknown-kind-fallback", input: { kind: "future_kind", taskId: "task-1", description: "d" } },
  { schema: "orchestrationV2.OrchestrationV2NotificationSource", name: "legacy-background-task", input: { kind: "background_task", work: "subagent", childThreadId: "thread-1" } },
  { schema: "orchestrationV2.OrchestrationV2NotificationSource", name: "legacy-background-command", input: { kind: "background_command", commandCount: 2 } },
  { schema: "composerContext.ResponseContextRecord", name: "citation-range", input: { version: 1, contextId: "abc", label: "x", kind: "response", citation: { version: 1, environmentId: "x", threadId: "x", messageId: "x", text: "x", start: 0, end: 1, prefix: "x", suffix: "x" }, itemId: "x" } },
  { schema: "ipc.DesktopAppleSpeechTranscribeInputSchema", name: "base64-pcm", input: { locale: "x", pcm: "AQID" } },
  { schema: "ipc.DesktopMediaReadSchema", name: "base64-data", input: { status: 0, mimeType: "x", data: "AQID" } },
  { schema: "ipc.DesktopPreviewRecordingSaveInputSchema", name: "base64-data", input: { tabId: "x", mimeType: "x", data: "AQID" } },
  { schema: "ipc.DesktopThreadNotification", name: "uuid-v4", input: { id: "00000000-0000-4000-8000-000000000000", environmentId: "x", threadId: "x", sideChatParentId: "x", visitedAtMs: 0, completion: true, tag: "0123456789abcdef", title: "x", body: "x" } },
  { schema: "ipc.DesktopThreadNotificationTarget", name: "uuid-v4", input: { id: "00000000-0000-4000-8000-000000000000", environmentId: "x", threadId: "x", sideChatParentId: "x" } },
  { schema: "previewAutomation.PreviewAutomationClickInput", name: "selector", input: { selector: "#a" } },
  { schema: "previewAutomation.PreviewAutomationHoverInput", name: "selector", input: { selector: "#a" } },
  { schema: "previewAutomation.PreviewAutomationNavigateInput", name: "url", input: { url: "https://example.com" } },
  { schema: "previewAutomation.PreviewAutomationScrollInput", name: "delta-y", input: { deltaY: 100 } },
  { schema: "previewAutomation.PreviewAutomationSelectInput", name: "selector", input: { selector: "#a", values: [] } },
  { schema: "previewAutomation.PreviewAutomationWaitForInput", name: "text", input: { text: "hello" } },
  { schema: "relay.RelayDeviceRegistrationRequest", name: "ios", input: { deviceId: "x", label: "x", platform: "ios", iosMajorVersion: 18, preferences: { liveActivitiesEnabled: true, notificationsEnabled: true, notifyOnApproval: true, notifyOnInput: true, notifyOnCompletion: true, notifyOnFailure: true } } },
  { schema: "relay.RelayMintKeyReadinessRequest", name: "two-keys", input: { generation: 1, keys: ["key-1", "key-2"] } },
  { schema: "server.CompactServerConfig", name: "sparse-settings", input: { environment: { environmentId: "x", label: "x", platform: { os: "darwin", arch: "arm64" }, serverVersion: "x", capabilities: {} }, auth: { policy: "desktop-managed-local", bootstrapMethods: [], sessionMethods: [], sessionCookieName: "x" }, cwd: "x", keybindingsConfigPath: "x", keybindings: [], issues: [], providers: [], availableEditors: [], observability: { logsDirectoryPath: "x", localTracingEnabled: true, otlpTracesEnabled: true, otlpMetricsEnabled: true }, sparseSettings: {} } },
  { schema: "server.ServerConfigStreamCompactSnapshotEvent", name: "sparse-settings", input: { version: 1, type: "compactSnapshot", config: { environment: { environmentId: "x", label: "x", platform: { os: "darwin", arch: "arm64" }, serverVersion: "x", capabilities: {} }, auth: { policy: "desktop-managed-local", bootstrapMethods: [], sessionMethods: [], sessionCookieName: "x" }, cwd: "x", keybindingsConfigPath: "x", keybindings: [], issues: [], providers: [], availableEditors: [], observability: { logsDirectoryPath: "x", localTracingEnabled: true, otlpTracesEnabled: true, otlpMetricsEnabled: true }, sparseSettings: {} } } },
  { schema: "threadMetadataMcp.ThreadMetadataMcpUpdateInput", name: "rename", input: { action: "rename", title: "New title" } },
  { schema: "threadMetadataMcp.ThreadMetadataMcpUpdateInput", name: "regenerate-title", input: { action: "regenerate_title" } },
  { schema: "ipc.DesktopMediaReadSchema", name: "base64-empty", input: { status: 0, mimeType: "x", data: "" } },
  { schema: "ipc.DesktopSnapShotId", name: "hex-dash-uppercase", input: "A1-B2" },
  { schema: "speech.EnvironmentSpeechModel", name: "benchmark-scalar-wire", input: { id: "x", name: "x", description: "x", size: 0, languages: [], accuracy: 0, speed: 0, benchmark: { accuracy: { en: { grade: "A", errorPercent: 1 } }, secondsPer30s: 12.5, cpuSecondsPer30s: 20 }, recommended: true, supportsStreaming: true, supportsLanguageDetection: true, supportsTranslation: true, active: true, state: "downloadable" } },
  { schema: "speech.EnvironmentSpeechModel", name: "benchmark-object-wire", input: { id: "x", name: "x", description: "x", size: 0, languages: [], accuracy: 0, speed: 0, benchmark: { accuracy: { en: { grade: "A", errorPercent: 1 } }, secondsPer30s: { cpu: 20, accelerated: 12.5 } }, recommended: true, supportsStreaming: true, supportsLanguageDetection: true, supportsTranslation: true, active: true, state: "downloadable" } },
  { schema: "speech.EnvironmentSpeechStatus", name: "tier-auto-empty-gpu", input: { supported: true, state: "ready", modelId: "m", model: "x", size: 1, supportsStreaming: true, supportsTranslation: true, acceleration: "auto", modelUnloadTimeout: "never", gpuDevices: [] } },
  { schema: "speech.EnvironmentSpeechStatus", name: "tier-auto-with-gpu", input: { supported: true, state: "ready", modelId: "m", model: "x", size: 1, supportsStreaming: true, supportsTranslation: true, acceleration: "auto", modelUnloadTimeout: "never", gpuDevices: [{ id: "g", name: "GPU" }] } },
  { schema: "speech.EnvironmentSpeechStatus", name: "tier-preset", input: { supported: true, state: "ready", modelId: "m", model: "x", size: 1, supportsStreaming: true, supportsTranslation: true, acceleration: "cpu", benchmarkTier: "accelerated", modelUnloadTimeout: "never", gpuDevices: [] } },
  { schema: "orchestratorMcp.OrchestratorMcpThreadListInput", name: "limit-clamp", input: { limit: 500 } },
  { schema: "orchestratorMcp.OrchestratorMcpScheduleTaskInput", name: "json-schedule", input: { prompt: "x", schedule: "{\"type\":\"interval\",\"everyMs\":60000}" } },
  { schema: "orchestratorMcp.OrchestratorMcpTargetOptions", name: "record-object", input: { " a ": "x", b: true } },
  { schema: "orchestratorMcp.OrchestratorMcpRequestSecretInput", name: "http-url", input: { label: "x", reason: "y", url: "https://example.com/setup", fields: [{ name: "API_KEY", label: "API key" }] } },
  { schema: "orchestratorMcp.OrchestratorMcpRequestSecretInput", name: "http-url-percent", input: { label: "x", reason: "y", url: "http://%41.com" } },
  { schema: "composerContext.OrchestrationMessageContext", name: "unknown-record", input: { version: 1, records: [{ version: 1, contextId: "a", label: "x", kind: "future", payload: {} }] } },
  { schema: "threadMetadataMcp.ThreadMetadataMcpUpdateInput", name: "paired-surrogate", input: { action: "regenerate_title", clientRequestId: "a😀b" } },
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
  { schema: "orchestrationV2.OrchestrationV2LimitRecoveryUpdate", name: "no-auto-resume-or-snooze", input: { runId: "run-1", resetAt: "2026-01-01T00:00:00Z" } },
  { schema: "orchestrationV2.ThreadGroup", name: "bad-id-chars", input: { id: "bad id", name: "Group" } },
  { schema: "orchestrationV2.OrchestrationV2ProviderFailure", name: "bad-verification-url", input: { class: "provider_error", message: "m", code: null, retryable: null, verificationUrl: "https://evil.example/x" } },
  { schema: "orchestrationV2.OrchestrationV2PendingBackgroundTask", name: "known-kind-broken", input: { kind: "subagent", taskId: "task-1", childThreadId: 123 } },
  { schema: "orchestrationV2.OrchestrationV2NotificationSource", name: "known-kind-broken", input: { kind: "subagent", childThreadId: 123 } },
  { schema: "orchestrationV2.OrchestrationV2ThreadStreamItem", name: "known-event-type-broken", input: { kind: "event", sequence: 1, event: { type: "thread.created", payload: {} } } },
  { schema: "orchestrationV2.OrchestrationV2TurnItemJson", name: "known-item-broken", input: { id: "ti-1", threadId: "thread-1", runId: null, nodeId: null, providerThreadId: null, providerTurnId: null, nativeItemRef: null, parentItemId: null, ordinal: 0, status: "completed", title: null, startedAt: null, completedAt: null, updatedAt: "2026-01-01T00:00:00.000Z", type: "system_notice", message: 123 } },
  { schema: "orchestrationV2.OrchestrationV2TurnItemJson", name: "unknown-type-rejected", input: { id: "ti-1", threadId: "thread-1", runId: null, nodeId: null, providerThreadId: null, providerTurnId: null, nativeItemRef: null, parentItemId: null, ordinal: 0, status: "completed", title: null, startedAt: null, completedAt: null, updatedAt: "2026-01-01T00:00:00.000Z", type: "future_item", extra: true } },
  { schema: "ipc.DesktopPreviewTabIdSchema", name: "untrimmed", input: " x" },
  { schema: "ipc.DesktopPreviewTabIdSchema", name: "empty", input: "" },
  { schema: "ipc.DesktopThreadNotification", name: "uuid-not-v4", input: { id: "00000000-0000-0000-0000-000000000000", environmentId: "x", threadId: "x", sideChatParentId: "x", visitedAtMs: 0, completion: true, tag: "0123456789abcdef", title: "x", body: "x" } },
  { schema: "ipc.DesktopThreadNotification", name: "tag-uppercase", input: { id: "00000000-0000-4000-8000-000000000000", environmentId: "x", threadId: "x", sideChatParentId: "x", visitedAtMs: 0, completion: true, tag: "0123456789ABCDEF", title: "x", body: "x" } },
  { schema: "guestShare.GuestRedeemRequest", name: "name-newline", input: { credential: "x", name: "a\nb" } },
  { schema: "relayHostRequests.RelayHostRequestParams", name: "bad-id", input: { requestId: "bad" } },
  { schema: "speech.CloudSpeechApiKey", name: "scheme-url", input: "https://example.com" },
  { schema: "previewAutomation.PreviewAutomationClickInput", name: "two-targets", input: { selector: "#a", x: 1, y: 2 } },
  { schema: "previewAutomation.PreviewAutomationClickInput", name: "x-without-y", input: { x: 1 } },
  { schema: "previewAutomation.PreviewAutomationHoverInput", name: "no-target", input: {} },
  { schema: "previewAutomation.PreviewAutomationNavigateInput", name: "both-targets", input: { url: "https://example.com", target: { kind: "url", url: "https://example.com" } } },
  { schema: "previewAutomation.PreviewAutomationNavigateInput", name: "no-target", input: {} },
  { schema: "previewAutomation.PreviewAutomationScrollInput", name: "no-delta", input: {} },
  { schema: "previewAutomation.PreviewAutomationScrollInput", name: "selector-and-locator", input: { selector: "#a", locator: "#b", deltaY: 1 } },
  { schema: "previewAutomation.PreviewAutomationSelectInput", name: "both", input: { selector: "#a", locator: "#b", values: [] } },
  { schema: "previewAutomation.PreviewAutomationSelectInput", name: "none", input: { values: [] } },
  { schema: "previewAutomation.PreviewAutomationWaitForInput", name: "none", input: {} },
  { schema: "previewAutomation.PreviewAutomationWaitForInput", name: "both-selector-locator", input: { selector: "#a", locator: "#b" } },
  { schema: "previewAutomation.PreviewAutomationOpenInput", name: "tab-reuse-false", input: { tabId: "x", reuseExistingTab: false } },
  { schema: "previewAutomation.PreviewAutomationResizeInput", name: "fill-with-preset", input: { mode: "fill", preset: "iphone-se" } },
  { schema: "previewAutomation.PreviewAutomationResizeInput", name: "fill-with-orientation", input: { mode: "fill", orientation: "portrait" } },
  { schema: "previewAutomation.PreviewAutomationResizeInput", name: "freeform-missing-height", input: { mode: "freeform", width: 500 } },
  { schema: "previewAutomation.PreviewAutomationResizeInput", name: "freeform-too-big", input: { mode: "freeform", width: 3840, height: 2161 } },
  { schema: "previewAutomation.PreviewAutomationResizeInput", name: "freeform-with-orientation", input: { mode: "freeform", width: 500, height: 500, orientation: "portrait" } },
  { schema: "previewAutomation.PreviewAutomationResizeInput", name: "preset-with-width", input: { mode: "preset", preset: "iphone-se", width: 500, height: 500 } },
  { schema: "previewAutomation.PreviewAutomationResizeInput", name: "preset-without-preset", input: { mode: "preset" } },
  { schema: "relay.RelayDeviceRegistrationRequest", name: "ios-missing-version", input: { deviceId: "x", label: "x", platform: "ios", preferences: { liveActivitiesEnabled: true, notificationsEnabled: true, notifyOnApproval: true, notifyOnInput: true, notifyOnCompletion: true, notifyOnFailure: true } } },
  { schema: "relay.RelayDeviceRegistrationRequest", name: "android-missing-api", input: { deviceId: "x", label: "x", platform: "android", preferences: { liveActivitiesEnabled: true, notificationsEnabled: true, notifyOnApproval: true, notifyOnInput: true, notifyOnCompletion: true, notifyOnFailure: true } } },
  { schema: "relay.RelayDeviceRegistrationRequest", name: "android-with-ios-version", input: { deviceId: "x", label: "x", platform: "android", androidApiLevel: 24, iosMajorVersion: 18, preferences: { liveActivitiesEnabled: true, notificationsEnabled: true, notifyOnApproval: true, notifyOnInput: true, notifyOnCompletion: true, notifyOnFailure: true } } },
  { schema: "relay.RelayDeviceRegistrationRequest", name: "android-with-aps", input: { deviceId: "x", label: "x", platform: "android", androidApiLevel: 24, apsEnvironment: "sandbox", preferences: { liveActivitiesEnabled: true, notificationsEnabled: true, notifyOnApproval: true, notifyOnInput: true, notifyOnCompletion: true, notifyOnFailure: true } } },
  { schema: "relay.RelayDeviceRegistrationRequest", name: "android-with-push-to-start", input: { deviceId: "x", label: "x", platform: "android", androidApiLevel: 24, pushToStartToken: "t", preferences: { liveActivitiesEnabled: true, notificationsEnabled: true, notifyOnApproval: true, notifyOnInput: true, notifyOnCompletion: true, notifyOnFailure: true } } },
  { schema: "threadMetadataMcp.ThreadMetadataMcpUpdateInput", name: "rename-missing-title", input: { action: "rename" } },
  { schema: "threadMetadataMcp.ThreadMetadataMcpUpdateInput", name: "regenerate-with-title", input: { action: "regenerate_title", title: "x" } },
  { schema: "composerContext.OrchestrationMessageContext", name: "duplicate-context-ids", input: { version: 1, records: [{ version: 1, contextId: "a", label: "x", kind: "future", payload: {} }, { version: 1, contextId: "a", label: "y", kind: "future", payload: {} }] } },
  { schema: "orchestratorMcp.OrchestratorMcpRequestSecretInput", name: "bad-url", input: { label: "x", reason: "y", url: "ftp://example.com" } },
  { schema: "orchestratorMcp.OrchestratorMcpRequestSecretInput", name: "bad-url-percent-space", input: { label: "x", reason: "y", url: "http://a%20b" } },
  { schema: "ipc.DesktopMediaReadSchema", name: "base64-unpadded", input: { status: 0, mimeType: "x", data: "A" } },
  { schema: "ipc.DesktopMediaReadSchema", name: "base64-bad-chars", input: { status: 0, mimeType: "x", data: "!!!" } },
  { schema: "ipc.DesktopSnapShotId", name: "hex-dash-bad", input: "xyz" },
  { schema: "orchestratorMcp.OrchestratorMcpThreadListInput", name: "limit-zero", input: { limit: 0 } },
  { schema: "composerContext.UnknownContextRecord", name: "payload-too-big", input: { version: 1, contextId: "a", label: "x", kind: "future", payload: "x".repeat(64000) } },
  { schema: "orchestratorMcp.OrchestratorMcpRequestSecretInput", name: "duplicate-fields", input: { label: "x", reason: "y", fields: [{ name: "A", label: "a" }, { name: "A", label: "b" }] } },
  { schema: "orchestratorMcp.OrchestratorMcpRequestSecretInput", name: "bad-field-name", input: { label: "x", reason: "y", fields: [{ name: "1bad", label: "a" }] } },
  { schema: "orchestratorMcp.OrchestratorMcpScheduleTaskInput", name: "bad-json-schedule", input: { prompt: "x", schedule: "{bad" } },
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
  if (cat) {
    const moduleName = cat.file.replace(/\.ts$/, "");
    const name = `${moduleName}.${plainName}`;
    if (targetNameSet.has(name)) return name;
  }
  const prefixed = `orchestrationV2.OrchestrationV2${plainName}`;
  if (targetNameSet.has(prefixed)) return prefixed;
  return undefined;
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
const skippedInvalidCases: any[] = [];
const skippedParity: string[] = [];
for (const c of canonicalJson.cases) {
  const canonical = canonicalTargetName(c.schema);
  if (!canonical) {
    skippedParity.push(c.id);
    continue;
  }
  try {
    if (c.mode === "encode") {
      const entry = entryByName.get(canonical);
      if (!entry) throw new Error(`encode schema not found ${canonical}`);
      const strip = strippedFor(canonical);
      const modelEncoded = stripTelemetryVariants(stripRootFields(c.expectedEncoded, strip));
      parityCases.push({
        id: c.id,
        schema: canonical,
        mode: "encode",
        input: JSON.stringify(stripTelemetryVariants(stripRootFields(c.encodeInput, strip))),
        decoded: JSON.stringify(stripTelemetryVariants(stripRootFields(c.encodeInput, strip))),
        encoded: JSON.stringify(modelEncoded),
        expectedEncoded: JSON.stringify(modelEncoded),
        strippedPaths: c.strippedPaths ?? [],
      });
      continue;
    }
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
      mode: "roundtrip",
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
  if (!rejected) {
    const reason = "golden fixture names the exported input schema, but the upstream test exercised an inline RPC payload variant that rejects this input";
    console.log(`parity invalid NOT REJECTED BY TS ${c.id}`);
    skippedInvalidCases.push({ id: c.id, schema: canonical, input: JSON.stringify(c.decodeInput), note: c.note, reason });
    continue;
  }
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

// ---------------------------------------------------------------------------
// RPC payload/success/error vectors (new descriptor roots)
// ---------------------------------------------------------------------------

const rpcEntryByMethod = new Map(rpcEntries.map((entry) => [entry.method, entry]));
function rpcDesc(method: string, field: "payload" | "success" | "error"): string {
  const entry = rpcEntryByMethod.get(method);
  if (!entry) throw new Error(`unknown RPC method ${method}`);
  return entry[field].descriptor;
}
function rpcFieldAst(method: string, field: "payload" | "success" | "error"): any {
  const entry = rpcEntryByMethod.get(method);
  if (!entry) throw new Error(`unknown RPC method ${method}`);
  return entry[field].ast;
}

const rpcValidVectors: ValidVector[] = [];
const rpcInvalidVectors: InvalidVector[] = [];
const rpcSynthSkipped: Array<{ schema: string; reason: string }> = [];

for (const name of [...descriptorRoots].sort()) {
  const info = rootInfo(name);
  if (!info) throw new Error(`RPC descriptor root not found: ${name}`);
  try {
    const raw = synthRoot(info.ast, name, 0);
    if (raw === undefined) throw new Error("cannot synthesize Never schema");
    rpcValidVectors.push(makeValidVector(name, raw, "rpc-synth"));
  } catch (error) {
    rpcSynthSkipped.push({ schema: name, reason: (error as Error).message.split("\n")[0].slice(0, 160) });
  }
}

const wrongTypeCandidates: unknown[] = [123, "x", [], {}, null, true];
for (const name of [...descriptorRoots].sort()) {
  const info = rootInfo(name);
  if (!info) continue;
  let chosen: unknown = undefined;
  let found = false;
  for (const candidate of wrongTypeCandidates) {
    let rejected = false;
    try {
      tsDecode(info.schema, candidate);
    } catch {
      rejected = true;
    }
    if (rejected) {
      chosen = candidate;
      found = true;
      break;
    }
  }
  if (found) {
    rpcInvalidVectors.push({ schema: name, name: "rpc-wrong-type", input: JSON.stringify(chosen) });
  }
}

function addRpcValid(method: string, field: "payload" | "success" | "error", name: string, input: unknown) {
  const descriptor = rpcDesc(method, field);
  const vector = makeValidVector(descriptor, input, name);
  rpcValidVectors.push(vector);
}

function addRpcInvalid(method: string, field: "payload" | "success" | "error", name: string, input: unknown) {
  const descriptor = rpcDesc(method, field);
  const info = rootInfo(descriptor)!;
  let rejected = false;
  try {
    tsDecode(info.schema, input);
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error(`curated RPC invalid NOT REJECTED BY TS: ${descriptor} ${name}`);
  rpcInvalidVectors.push({ schema: descriptor, name, input: JSON.stringify(input) });
}

// DeviceConfigure: DeviceHostSplit decode merges easHosts/simlockHosts into hosts; encode splits back.
{
  const successAst = rpcFieldAst("device.configure", "success");
  const splitLink = (successAst.encoding ?? []).find((l: any) => classifyLink(l) === "DeviceHostSplit");
  if (!splitLink) throw new Error("device.configure success has no DeviceHostSplit link");
  const toAst = splitLink.to;
  const easProp = (toAst.propertySignatures ?? []).find((p: any) => String(p.name) === "easHosts");
  const simProp = (toAst.propertySignatures ?? []).find((p: any) => String(p.name) === "simlockHosts");
  const unwrapArrayElem = (type: any): any => {
    const arr = type._tag === "Union" ? (type.types ?? []).find((t: any) => t._tag === "Arrays") : type;
    return arr?.rest?.[0]?.type ?? arr?.rest?.[0] ?? arr?.elements?.[0];
  };
  const easHost = synthRoot(unwrapArrayElem(easProp.type), "eas-host");
  const simHost = synthRoot(unwrapArrayElem(simProp.type), "sim-host");
  const hostsProp = (successAst.propertySignatures ?? []).find((p: any) => String(p.name) === "hosts");
  const hostsElem = unwrapArrayElem(hostsProp.type);
  const machineAst = hostsElem._tag === "Union" ? hostsElem.types[0] : hostsElem;
  const localHost = synthRoot(machineAst, "local-host");
  const mergeInput: any = synthRoot(successAst, rpcDesc("device.configure", "success"));
  mergeInput.hosts = [localHost];
  mergeInput.easHosts = [easHost];
  mergeInput.simlockHosts = [simHost];
  addRpcValid("device.configure", "success", "device-host-split-merge", mergeInput);
  const badSplit: any = synthRoot(successAst, rpcDesc("device.configure", "success"));
  badSplit.easHosts = [{ id: 123 }];
  addRpcInvalid("device.configure", "success", "bad-eas-host", badSplit);
}

// Option JSON codec: {_tag:"None"} and {_tag:"Some", value}.
{
  const successAst = rpcFieldAst("server.getTraceDiagnostics", "success");
  const noneInput: any = synthRoot(successAst, rpcDesc("server.getTraceDiagnostics", "success"));
  noneInput.firstSpanAt = { _tag: "None" };
  noneInput.lastSpanAt = { _tag: "None" };
  noneInput.partialFailure = { _tag: "None" };
  noneInput.error = { _tag: "None" };
  addRpcValid("server.getTraceDiagnostics", "success", "option-none", noneInput);
  const badOption: any = synthRoot(successAst, rpcDesc("server.getTraceDiagnostics", "success"));
  badOption.firstSpanAt = { _tag: "Some" };
  addRpcInvalid("server.getTraceDiagnostics", "success", "option-some-missing-value", badOption);
}

// TerminalWriteAbortPair: (plainWrite === "abort") === (data.length === 0).
{
  const abortInput: any = synthRoot(rpcFieldAst("terminal.write", "payload"), rpcDesc("terminal.write", "payload"));
  abortInput.data = "";
  abortInput.plainWrite = "abort";
  addRpcValid("terminal.write", "payload", "abort-empty-data", abortInput);
  const abortWithData: any = synthRoot(rpcFieldAst("terminal.write", "payload"), rpcDesc("terminal.write", "payload"));
  abortWithData.data = "x";
  abortWithData.plainWrite = "abort";
  addRpcInvalid("terminal.write", "payload", "abort-with-data", abortWithData);
  const emptyWithoutAbort: any = synthRoot(rpcFieldAst("terminal.write", "payload"), rpcDesc("terminal.write", "payload"));
  emptyWithoutAbort.data = "";
  addRpcInvalid("terminal.write", "payload", "empty-without-abort", emptyWithoutAbort);
}

// Scheduled tasks: ISO offset runAt filter, webhook dedupe templates, webhook filter paths and CSV list items.
{
  const onceInput: any = synthRoot(rpcFieldAst("scheduledTasks.upsert", "payload"), rpcDesc("scheduledTasks.upsert", "payload"));
  onceInput.schedule = { type: "once", runAt: "2026-01-02T03:04:05Z" };
  addRpcValid("scheduledTasks.upsert", "payload", "once-run-at-offset", onceInput);
  const badDay: any = synthRoot(rpcFieldAst("scheduledTasks.upsert", "payload"), rpcDesc("scheduledTasks.upsert", "payload"));
  badDay.schedule = { type: "once", runAt: "2026-02-30T00:00:00Z" };
  addRpcInvalid("scheduledTasks.upsert", "payload", "once-run-at-bad-day", badDay);
  const noOffset: any = synthRoot(rpcFieldAst("scheduledTasks.upsert", "payload"), rpcDesc("scheduledTasks.upsert", "payload"));
  noOffset.schedule = { type: "once", runAt: "2026-01-02T03:04:05" };
  addRpcInvalid("scheduledTasks.upsert", "payload", "once-run-at-no-offset", noOffset);
  const webhookInput: any = synthRoot(rpcFieldAst("scheduledTasks.upsert", "payload"), rpcDesc("scheduledTasks.upsert", "payload"));
  webhookInput.schedule = {
    type: "webhook",
    dedupe: { replayKey: "{{body.id}}", coalesceKey: "{{headers.x-event}}" },
    filters: [{ path: "body.action", op: "exists" }],
  };
  addRpcValid("scheduledTasks.upsert", "payload", "webhook-dedupe-filter", webhookInput);
  const badTemplate: any = synthRoot(rpcFieldAst("scheduledTasks.upsert", "payload"), rpcDesc("scheduledTasks.upsert", "payload"));
  badTemplate.schedule = { type: "webhook", dedupe: { replayKey: "{{bogus}}" } };
  addRpcInvalid("scheduledTasks.upsert", "payload", "webhook-bad-dedupe", badTemplate);
  const badPath: any = synthRoot(rpcFieldAst("scheduledTasks.upsert", "payload"), rpcDesc("scheduledTasks.upsert", "payload"));
  badPath.schedule = { type: "webhook", filters: [{ path: "bogus.path", op: "exists" }] };
  addRpcInvalid("scheduledTasks.upsert", "payload", "webhook-bad-filter-path", badPath);
  const badListValue: any = synthRoot(rpcFieldAst("scheduledTasks.upsert", "payload"), rpcDesc("scheduledTasks.upsert", "payload"));
  badListValue.schedule = { type: "webhook", filters: [{ path: "body.action", op: "in", value: ["a,b"] }] };
  addRpcInvalid("scheduledTasks.upsert", "payload", "webhook-bad-filter-list-value", badListValue);
}

// assets.createUrl: strict UUID for mcpAppDocumentId.
{
  const uuidInput: any = synthRoot(rpcFieldAst("assets.createUrl", "payload"), rpcDesc("assets.createUrl", "payload"));
  uuidInput.resource = {
    _tag: "attachment",
    attachmentId: "att-1",
    renderIntent: "mcp-app",
    mcpAppDocumentId: "123e4567-e89b-12d3-a456-426614174000",
  };
  addRpcValid("assets.createUrl", "payload", "mcp-app-document-uuid", uuidInput);
  const badVariant: any = synthRoot(rpcFieldAst("assets.createUrl", "payload"), rpcDesc("assets.createUrl", "payload"));
  badVariant.resource = {
    _tag: "attachment",
    attachmentId: "att-1",
    renderIntent: "mcp-app",
    mcpAppDocumentId: "123e4567-e89b-12d3-7456-426614174000",
  };
  addRpcInvalid("assets.createUrl", "payload", "mcp-app-document-bad-variant", badVariant);
  const badShape: any = synthRoot(rpcFieldAst("assets.createUrl", "payload"), rpcDesc("assets.createUrl", "payload"));
  badShape.resource = {
    _tag: "attachment",
    attachmentId: "att-1",
    renderIntent: "mcp-app",
    mcpAppDocumentId: "not-a-uuid",
  };
  addRpcInvalid("assets.createUrl", "payload", "mcp-app-document-not-uuid", badShape);
}

// subscribeHtmlPreviewTheme: CSS variable keys, color values, and the 48-key cap.
{
  const colors48: Record<string, string> = {};
  for (let i = 0; i < 48; i += 1) colors48[`--c${i}`] = "#abc";
  const themeInput: any = synthRoot(rpcFieldAst("subscribeHtmlPreviewTheme", "payload"), rpcDesc("subscribeHtmlPreviewTheme", "payload"));
  themeInput.theme = { appearance: "dark", colors: colors48 };
  addRpcValid("subscribeHtmlPreviewTheme", "payload", "theme-48-colors", themeInput);
  const colors49: Record<string, string> = { ...colors48, "--c48": "rgb(1 2 3 / 50%)" };
  const tooMany: any = synthRoot(rpcFieldAst("subscribeHtmlPreviewTheme", "payload"), rpcDesc("subscribeHtmlPreviewTheme", "payload"));
  tooMany.theme = { appearance: "dark", colors: colors49 };
  addRpcInvalid("subscribeHtmlPreviewTheme", "payload", "theme-49-colors", tooMany);
  const badColor: any = synthRoot(rpcFieldAst("subscribeHtmlPreviewTheme", "payload"), rpcDesc("subscribeHtmlPreviewTheme", "payload"));
  badColor.theme = { appearance: "dark", colors: { "--c0": "not a color!" } };
  addRpcInvalid("subscribeHtmlPreviewTheme", "payload", "theme-bad-color", badColor);
  const dropKey: any = synthRoot(rpcFieldAst("subscribeHtmlPreviewTheme", "payload"), rpcDesc("subscribeHtmlPreviewTheme", "payload"));
  dropKey.theme = { appearance: "dark", colors: { "not-css-var": "#abc", "--ok": "#abc" } };
  addRpcValid("subscribeHtmlPreviewTheme", "payload", "theme-drops-invalid-key", dropKey);
}

// provider.auth.respond credentials record: maxProperties 16.
{
  const makeValues = (n: number) => {
    const values: Record<string, string> = {};
    for (let i = 0; i < n; i += 1) values[`field${i}`] = `v${i}`;
    return values;
  };
  const okInput: any = synthRoot(rpcFieldAst("provider.auth.respond", "payload"), rpcDesc("provider.auth.respond", "payload"));
  okInput.response = { type: "credentials", values: makeValues(16) };
  addRpcValid("provider.auth.respond", "payload", "credentials-16", okInput);
  const tooMany: any = synthRoot(rpcFieldAst("provider.auth.respond", "payload"), rpcDesc("provider.auth.respond", "payload"));
  tooMany.response = { type: "credentials", values: makeValues(17) };
  addRpcInvalid("provider.auth.respond", "payload", "credentials-17", tooMany);
}

// terminal.open env record: maxProperties 128.
{
  const makeEnv = (n: number) => {
    const env: Record<string, string> = {};
    for (let i = 0; i < n; i += 1) env[`ENV_${i}`] = "x";
    return env;
  };
  const okInput: any = synthRoot(rpcFieldAst("terminal.open", "payload"), rpcDesc("terminal.open", "payload"));
  okInput.env = makeEnv(128);
  addRpcValid("terminal.open", "payload", "env-128", okInput);
  const tooMany: any = synthRoot(rpcFieldAst("terminal.open", "payload"), rpcDesc("terminal.open", "payload"));
  tooMany.env = makeEnv(129);
  addRpcInvalid("terminal.open", "payload", "env-129", tooMany);
}

// assets.persistChatAttachments: ProviderAttachmentLimits (100 attachments, 80 MiB image total).
{
  const payloadAst = rpcFieldAst("assets.persistChatAttachments", "payload");
  const attachmentsProp = (payloadAst.propertySignatures ?? []).find((p: any) => String(p.name) === "attachments");
  const arrAst = attachmentsProp.type;
  const itemAst = arrAst.rest?.[0]?.type ?? arrAst.rest?.[0] ?? arrAst.elements?.[0];
  const one = synthRoot(itemAst, "upload-attachment");
  const base: any = synthRoot(payloadAst, rpcDesc("assets.persistChatAttachments", "payload"));
  const tooMany: any = { ...base, attachments: Array.from({ length: 101 }, () => JSON.parse(JSON.stringify(one))) };
  addRpcInvalid("assets.persistChatAttachments", "payload", "attachments-101", tooMany);
  const big = { ...(one as any), sizeBytes: 10485760 };
  const tooBig: any = { ...base, attachments: Array.from({ length: 9 }, () => JSON.parse(JSON.stringify(big))) };
  addRpcInvalid("assets.persistChatAttachments", "payload", "attachments-image-bytes", tooBig);
}

// orchestration.getTurnDiff: TurnDiffRange filter (fromTurnCount <= toTurnCount).
{
  const okInput: any = synthRoot(rpcFieldAst("orchestration.getTurnDiff", "payload"), rpcDesc("orchestration.getTurnDiff", "payload"));
  okInput.fromTurnCount = 1;
  okInput.toTurnCount = 2;
  addRpcValid("orchestration.getTurnDiff", "payload", "turn-range-ok", okInput);
  const badInput: any = synthRoot(rpcFieldAst("orchestration.getTurnDiff", "payload"), rpcDesc("orchestration.getTurnDiff", "payload"));
  badInput.fromTurnCount = 2;
  badInput.toTurnCount = 1;
  addRpcInvalid("orchestration.getTurnDiff", "payload", "turn-range-inverted", badInput);
  const badSuccess: any = synthRoot(rpcFieldAst("orchestration.getTurnDiff", "success"), rpcDesc("orchestration.getTurnDiff", "success"));
  badSuccess.fromTurnCount = 3;
  badSuccess.toTurnCount = 1;
  addRpcInvalid("orchestration.getTurnDiff", "success", "turn-range-inverted", badSuccess);
}

// High-leverage projects/threads/server cases.
{
  const badCwd: any = synthRoot(rpcFieldAst("projects.listEntries", "payload"), rpcDesc("projects.listEntries", "payload"));
  badCwd.cwd = 123;
  addRpcInvalid("projects.listEntries", "payload", "cwd-not-string", badCwd);
  const blankCwd: any = synthRoot(rpcFieldAst("projects.listEntries", "payload"), rpcDesc("projects.listEntries", "payload"));
  blankCwd.cwd = "   ";
  addRpcInvalid("projects.listEntries", "payload", "cwd-blank", blankCwd);
  addRpcInvalid("projects.listEntries", "payload", "missing-cwd", {});
  addRpcInvalid("projects.listEntries", "error", "unknown-error-tag", { _tag: "Nope" });
  const scratchTarget: any = synthRoot(rpcFieldAst("threads.moveWorkspace", "payload"), rpcDesc("threads.moveWorkspace", "payload"));
  scratchTarget.target = { type: "scratch" };
  addRpcValid("threads.moveWorkspace", "payload", "scratch-target", scratchTarget);
  const badTarget: any = synthRoot(rpcFieldAst("threads.moveWorkspace", "payload"), rpcDesc("threads.moveWorkspace", "payload"));
  badTarget.target = { type: "bogus" };
  addRpcInvalid("threads.moveWorkspace", "payload", "bad-target-tag", badTarget);
  addRpcInvalid("server.getConfig", "success", "empty-config", {});
}

writeJson("rpc_vectors.json", {
  vectors: rpcValidVectors,
  invalid: rpcInvalidVectors,
  skipped: rpcSynthSkipped,
});
console.log(
  `rpc_vectors.json: ${rpcValidVectors.length} valid (${rpcSynthSkipped.length} synth skipped), ${rpcInvalidVectors.length} invalid; descriptor roots ${descriptorRoots.size}`,
);

writeJson("schema_parity.json", {
  catalog: parityCatalog,
  canonicalCases: parityCases,
  invalidCases: parityInvalidCases,
  skippedInvalidCases,
  functionVectors: parityFunctionVectors,
  skippedOutOfScope: skippedParity,
});

// ---------------------------------------------------------------------------
// Orchestration-v2 catalog / JSON schema parity cross-check
// ---------------------------------------------------------------------------

const ovCatalog = JSON.parse(readFileSync(join(parityDir, "orchestration-v2-catalog.json"), "utf8"));
const ovJsonSchemas = JSON.parse(readFileSync(join(parityDir, "orchestration-v2-json-schemas.json"), "utf8"));
const ledgerJson = JSON.parse(readFileSync(join(parityDir, "..", "..", "ledger.json"), "utf8"));
const ovJsonSchemaEntries: any[] = [];
for (const [name, entry] of Object.entries(ovJsonSchemas.schemas)) {
  const sc = (entry as any).schema;
  if (Array.isArray(sc.anyOf)) {
    const variants = sc.anyOf.map((m: any) => {
      const props = Object.keys(m.properties ?? {});
      const tp = m.properties?.type;
      const types: string[] = tp?.enum ?? (tp?.const !== undefined ? [tp.const] : []);
      return { types, fields: props };
    });
    ovJsonSchemaEntries.push({ name, kind: "union", variants });
  } else {
    ovJsonSchemaEntries.push({ name, kind: "struct", fields: Object.keys(sc.properties ?? {}) });
  }
}
const ledgerStrip = ledgerJson.telemetryStripping;
writeJson("orchestration_v2_parity.json", {
  source: {
    catalog: "parity/goldens/L1-contracts/orchestration-v2-catalog.json",
    jsonSchemas: "parity/goldens/L1-contracts/orchestration-v2-json-schemas.json",
    ledger: "parity/ledger.json",
  },
  counts: ovCatalog.counts,
  commands: {
    variants: ovCatalog.commands.variants.map((v: any) => ({ types: v.types, fields: v.fields })),
    types: ovCatalog.commands.types,
    internalTypes: ovCatalog.commands.internalTypes,
    internalCommandExported: false,
  },
  events: {
    variants: ovCatalog.events.variants.map((v: any) => ({ types: v.types, fields: v.fields, payloadRef: v.payloadRef })),
    types: ovCatalog.events.types,
    jsonTypes: ovCatalog.events.jsonTypes,
  },
  projection: {
    fields: ovCatalog.projection.fields.map((f: any) => ({ name: f.name, schemaRef: f.schemaRef, tag: f.tag })),
  },
  exports: ovCatalog.exports.orchestrationV2.map((e: any) => e.name),
  relatedExports: ovCatalog.exports.related.length,
  jsonSchemas: ovJsonSchemaEntries,
  stripped: {
    variantFields: STRIPPED_VARIANT_FIELDS,
    wsMethods: ["server.checkOtlpEndpoint", "server.setTelemetryTier", "server.reportClientError", "agentFeedback.answerRequest"],
    schemaStripped: STRIPPED_SCHEMA_NAMES,
    orchestrationV2StrippedSchemaNames: [],
    ledger: {
      rpcMethods: ledgerStrip.rpcMethods,
      contractFiles: ledgerStrip.contractFiles,
      strippedFieldsBySchemaKeys: Object.keys(ledgerStrip.strippedFieldsBySchema).sort(),
      orchestrationV2StrippedFields: ledgerStrip.strippedFieldsBySchema["OrchestrationV2TurnItem"] ?? null,
    },
  },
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

// --- orchestrationV2 ---
{
  recordConstants("orchestrationV2", [
    "WORKSPACE_MISSING_ERROR_CODE",
    "IDLE_COMPACTION_TEXT",
    "RUN_STOPPED_BY_USER_REASON",
    "RUN_STOPPED_BY_PROVIDER_REASON",
    "CHECKPOINT_TOO_LARGE_NOTICE",
    "ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES",
    "ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE",
    "SKILL_REQUIRES_NEW_TURN_CODE",
    "ORCHESTRATION_V2_BACKGROUND_WORK_RUNNING_CODE",
    "TOOL_STOPPED_AWAITING_APPROVAL",
  ]);
  const O = mods["orchestrationV2.ts"];
  const rec = (fn: string, ...args: unknown[]) => recordCase("orchestrationV2", fn, args);

  const linkOrigins = [
    { sessionId: "s1", label: "Linked", access: "full-access" },
    { sessionId: "s1", label: "Linked", access: "full-access", adopted: true },
    { sessionId: "s1", label: "Linked", access: "read-only" },
    { sessionId: "s1", label: "Linked", access: "auto" },
    { sessionId: "s1", label: "Linked" },
    { sessionId: "s1", label: "Linked", adopted: true },
    { sessionId: "s1", label: "Linked", access: null },
  ];
  for (const origin of linkOrigins) rec("linkOriginIsFenced", origin);

  for (const id of ["thread:import:abc", "thread:import:", "thread:abc", "", "xthread:import:abc"]) {
    rec("isMovedThreadId", id);
  }

  for (const cwd of ["/repo", "", "/Users/a/My Project"]) {
    rec("missingWorkspaceMessage", cwd);
    rec("missingWorkspacePath", O.missingWorkspaceMessage(cwd));
  }
  rec("missingWorkspacePath", `${O.missingWorkspaceMessage("/repo")}. Restore the folder at this path before retrying.`);
  rec("missingWorkspacePath", `${O.missingWorkspaceMessage("")}. Restore the folder at this path before retrying.`);
  rec("missingWorkspacePath", "another error");
  rec("missingWorkspacePath", null);
  rec("missingWorkspacePath", "This thread's workspace folder no longer exists or is not a directory: ");
  rec("missingWorkspacePath", `${O.missingWorkspaceMessage("/repo")}. Restore the folder at this path before retrying. Extra`);

  const lineages = [
    { parentThreadId: "p1", relationshipToParent: "fork", rootThreadId: "r1", sideChat: true },
    { parentThreadId: null, relationshipToParent: "fork", rootThreadId: "r1", sideChat: true },
    { parentThreadId: "p1", relationshipToParent: "fork", rootThreadId: "r1", sideChat: false, sideChatContextThreadId: "ctx" },
    { parentThreadId: "p1", relationshipToParent: "fork", rootThreadId: "r1", sideChatContextThreadId: "ctx" },
    { parentThreadId: null, relationshipToParent: null, rootThreadId: "r1" },
    { parentThreadId: "p1", relationshipToParent: "fork", rootThreadId: "r1", sideChat: true, sideChatContextThreadId: "ctx" },
    { parentThreadId: "p1", relationshipToParent: "subagent", rootThreadId: "r1" },
    { parentThreadId: "p1", relationshipToParent: "fork", rootThreadId: "r1", workflowStep: true },
    { parentThreadId: "p1", relationshipToParent: "fork", rootThreadId: "r1", sideChat: false, workflowStep: false },
    { parentThreadId: "p1", relationshipToParent: "fork", rootThreadId: "r1", sideChat: true, workflowStep: false },
    { parentThreadId: "p1", relationshipToParent: "fork", rootThreadId: "r1", sideChat: false, workflowStep: true },
  ];
  for (const lineage of lineages) {
    rec("sideChatContextThreadId", lineage);
    rec("isListedThreadLineage", lineage);
  }

  const delegatedThreads = [
    { lineage: { relationshipToParent: "subagent" } },
    { lineage: { relationshipToParent: "fork" }, delegatedFrom: null },
    { lineage: { relationshipToParent: "fork" }, delegatedFrom: { environmentId: "env-1", threadId: "t1" } },
    { lineage: { relationshipToParent: "fork" } },
    { lineage: { relationshipToParent: "subagent" }, delegatedFrom: null },
    { lineage: { relationshipToParent: "subagent" }, creationSource: "provider" },
    { lineage: { relationshipToParent: "subagent" }, creationSource: "user" },
    { lineage: { relationshipToParent: "fork" }, creationSource: "provider" },
    { lineage: { relationshipToParent: "subagent" } },
  ];
  for (const thread of delegatedThreads) {
    rec("isDelegatedAppThread", thread);
    rec("isProviderNativeSubagentThread", thread);
  }

  const compactionMessages = [
    { role: "user", text: "/compact" },
    { role: "user", text: "  /compact\n" },
    { role: "user", text: "/COMPACT" },
    { role: "user", text: "/Compact" },
    { role: "assistant", text: "/compact" },
    { role: "user", text: "/compact now" },
    { role: "user", text: "/compact", attachments: [] },
    { role: "user", text: "/compact", attachments: [{}] },
    { role: "user", text: "\u00a0/compact\u3000" },
    { role: "user", text: "\t/CoMpAcT \u2028" },
    { role: "system", text: "/compact" },
    { role: "user", text: "" },
    { role: "user", text: "/compaction" },
    { role: "user", text: "/compact", createdBy: "agent", creationSource: "server" },
    { role: "user", text: "/compact", createdBy: "user", creationSource: "server" },
    { role: "user", text: "/compact", createdBy: "agent", creationSource: "mcp" },
    { role: "user", text: "/compact", createdBy: "agent", creationSource: "server", idleCompaction: "onReturn" },
    { role: "user", text: "/compact", idleCompaction: "beforeCacheExpires" },
    { role: "user", text: "/compact", idleCompaction: null },
    { role: "assistant", text: "/compact", createdBy: "agent", creationSource: "server" },
    { role: "user", text: "/compact", attachments: [{}], createdBy: "agent", creationSource: "server" },
  ];
  for (const message of compactionMessages) {
    rec("isCompactionCommandMessage", message);
    rec("idleCompactionOf", message);
  }

  const goalMessages = [
    { text: "/goal" },
    { text: "/goal   " },
    { text: "/goal edit" },
    { text: "/goal EDIT" },
    { text: "/goal clear" },
    { text: "/goal pause" },
    { text: "/goal resume" },
    { text: "/goal RESUME" },
    { text: "/goal Ship slice 3" },
    { text: "/goal    Ship   slice 3   " },
    { text: "/goal\nShip\nslice 3" },
    { text: "/goal\tship" },
    { text: "/goals" },
    { text: "/goalx" },
    { text: " /goal clear " },
    { text: "\u00a0/goal\u3000ship\u00a0" },
    { text: "/goal clear", attachments: [] },
    { text: "/goal clear", attachments: [{}] },
    { text: "/goal", attachments: [{}] },
    { text: "hello /goal" },
    { text: "" },
    { text: "/goal clear extra" },
    { text: "/goal edit later" },
    { text: "/goal clear\nmore" },
    { text: "/goal\u2028pause" },
    { text: "/goal pause\u2029" },
    { text: "/goal clear." },
    { text: "/goal objective with /goal inside" },
    { text: "/goal $deploy" },
    { text: "/goal ship 🚀 é" },
    { text: "/goal\t\n edit \n" },
  ];
  for (const message of goalMessages) rec("parseGoalCommand", message);

  for (const subagent of [
    { status: "idle", parked: true },
    { status: "idle", parked: false },
    { status: "idle" },
    { status: "running", parked: true },
    { status: "completed", parked: true },
    { status: "waiting", parked: false },
    { status: "failed", parked: true },
  ]) {
    rec("orchestrationV2SubagentDisplayStatus", subagent);
  }

  const stopCandidates = [
    { origin: "provider_native", driver: "claudeAgent", runId: "r1", nativeTaskRef: { strength: "strong", nativeId: "n1" } },
    { origin: "provider_native", driver: "githubCopilot", runId: "r2", nativeTaskRef: { strength: "strong", nativeId: "n2" } },
    { origin: "provider_native", driver: "codex", runId: "r1", nativeTaskRef: { strength: "strong", nativeId: "n1" } },
    { origin: "provider_native", driver: "claudeAgent", runId: null, nativeTaskRef: { strength: "strong", nativeId: "n1" } },
    { origin: "provider_native", driver: "claudeAgent", runId: "r1", nativeTaskRef: null },
    { origin: "provider_native", driver: "claudeAgent", runId: "r1", nativeTaskRef: { strength: "weak", nativeId: "n1" } },
    { origin: "provider_native", driver: "claudeAgent", runId: "r1", nativeTaskRef: { strength: "strong", nativeId: null } },
    { origin: "provider_native", driver: "claudeAgent", runId: "r1", nativeTaskRef: { strength: "strong" } },
    { origin: "user", driver: "claudeAgent", runId: "r1", nativeTaskRef: { strength: "strong", nativeId: "n1" } },
    { origin: "provider_native", driver: "claudeAgent", runId: "", nativeTaskRef: { strength: "strong", nativeId: "n1" } },
    { origin: "provider_native", driver: "claudeAgent", runId: "r1", nativeTaskRef: { nativeId: "n1" } },
  ];
  for (const subagent of stopCandidates) rec("canStopNativeSubagent", subagent);

  for (const status of ["pending", "running", "waiting", "completed", "failed", "cancelled", "interrupted", "queued", "starting", ""]) {
    rec("isOrchestrationV2WorkActive", status);
  }

  for (const turn of [
    {},
    { promptDropped: true },
    { promptDropped: false },
    { promptDropped: true, contextDeferred: true },
    { promptDropped: null },
  ]) {
    rec("isDeliveredProviderTurn", turn);
  }

  const turnLists: Array<[unknown[], unknown]> = [
    [[], "a"],
    [[], null],
    [[{ id: "t1", runAttemptId: "a", ordinal: 1 }], "a"],
    [[{ id: "t1", runAttemptId: "a", ordinal: 1 }, { id: "t2", runAttemptId: "a", ordinal: 3 }, { id: "t3", runAttemptId: "a", ordinal: 2 }], "a"],
    [[{ id: "t1", runAttemptId: "b", ordinal: 5 }, { id: "t2", runAttemptId: "a", ordinal: 1 }], "a"],
    [[{ id: "t1", runAttemptId: "a", ordinal: 2 }, { id: "t2", runAttemptId: "a", ordinal: 2 }], "a"],
    [[{ id: "t1", runAttemptId: "", ordinal: 1 }], ""],
    [[{ id: "t1", runAttemptId: null, ordinal: 1 }], "a"],
    [[{ id: "t1", runAttemptId: "a", ordinal: 1 }], null],
  ];
  for (const [turns, attempt] of turnLists) rec("latestProviderTurnForAttempt", turns, attempt);

  for (const placeholder of [
    { status: "not_loaded", firstRunOrdinal: null, nativeThreadRef: null, providerSessionId: null },
    { status: "ready", firstRunOrdinal: null, nativeThreadRef: null, providerSessionId: null },
    { status: "not_loaded", firstRunOrdinal: 1, nativeThreadRef: null, providerSessionId: null },
    { status: "not_loaded", firstRunOrdinal: null, nativeThreadRef: { provider: "p", nativeId: "n" }, providerSessionId: null },
    { status: "not_loaded", firstRunOrdinal: null, nativeThreadRef: null, providerSessionId: "s" },
    { status: "not_loaded" },
    { status: "not_loaded", firstRunOrdinal: 0, nativeThreadRef: null, providerSessionId: null },
  ]) {
    rec("isQueuedProviderThreadPlaceholder", placeholder);
  }

  for (const checkpoint of [
    { appRunOrdinal: null, runId: null, ordinalWithinScope: 1 },
    { appRunOrdinal: null, runId: null, ordinalWithinScope: 0 },
    { appRunOrdinal: 1, runId: null, ordinalWithinScope: 1 },
    { appRunOrdinal: null, runId: "r1", ordinalWithinScope: 1 },
    { appRunOrdinal: null, runId: null, ordinalWithinScope: -1 },
    { appRunOrdinal: null, runId: null, ordinalWithinScope: 5 },
    { ordinalWithinScope: 1 },
    { appRunOrdinal: null, ordinalWithinScope: 1 },
  ]) {
    rec("isIntermediateCheckpointBaseline", checkpoint);
  }

  const cp = (ordinalWithinScope: number, runId: string | null, status: string, id = `c${ordinalWithinScope}-${status}-${runId ?? "null"}`) => ({
    id,
    ordinalWithinScope,
    runId,
    status,
  });
  const rewindLists: Array<[unknown[], number]> = [
    [[], 1],
    [[cp(1, null, "missing"), cp(2, "r2", "error")], 3],
    [[cp(2, null, "ready")], 2],
    [[cp(2, "r2", "ready")], 2],
    [[cp(3, null, "ready")], 2],
    [[cp(3, "r3", "ready")], 2],
    [[cp(1, null, "ready"), cp(2, null, "ready")], 2],
    [[cp(4, null, "ready"), cp(2, "r2", "ready"), cp(3, null, "ready")], 2],
    [[cp(3, "r3", "ready", "first"), cp(3, null, "ready", "second")], 2],
    [[cp(2, null, "ready"), cp(3, "r3", "error")], 2],
    [[cp(2, null, "ready"), cp(3, "r3", "missing")], 2],
    [[cp(2, null, "ready"), cp(3, "r3", "stale")], 2],
    [[cp(2, "r2", "error"), cp(3, null, "ready")], 2],
    [[cp(2, "r2", "ready"), cp(4, "r4", "error")], 2],
    [[cp(2, null, "ready"), cp(3, null, "error")], 2],
    [[cp(2, null, "ready"), cp(3, "r3", "error")], 3],
    [[cp(1, null, "ready"), cp(2, null, "missing")], 2],
    [[cp(1, null, "ready"), cp(2, null, "missing"), cp(3, null, "ready")], 2],
    [[cp(2, null, "stale"), cp(3, null, "ready")], 2],
    [[{ id: "x", status: "ready", ordinalWithinScope: 2, runId: null }], 1],
    [[cp(2, null, "ready"), cp(3, "r3", "error"), cp(4, null, "ready")], 2],
    [[cp(0, null, "ready")], 0],
    [[cp(1, null, "ready"), cp(2, null, "ready")], 1],
  ];
  for (const [checkpoints, target] of rewindLists) rec("repositoryRewindCheckpoint", checkpoints, target);

  for (const shell of [
    { latestRunQuiet: true, lastResultAt: "2026-01-01T00:00:00.000Z", latestRunCompletedAt: "2026-01-02T00:00:00.000Z" },
    { latestRunQuiet: true, lastResultAt: null, latestRunCompletedAt: "2026-01-02T00:00:00.000Z" },
    { latestRunQuiet: false, lastResultAt: "2026-01-01T00:00:00.000Z", latestRunCompletedAt: "2026-01-02T00:00:00.000Z" },
    { lastResultAt: "2026-01-01T00:00:00.000Z", latestRunCompletedAt: "2026-01-02T00:00:00.000Z" },
    { latestRunQuiet: null, lastResultAt: "2026-01-01T00:00:00.000Z", latestRunCompletedAt: "2026-01-02T00:00:00.000Z" },
    { latestRunQuiet: true, lastResultAt: "2026-01-01T00:00:00.000Z" },
    { latestRunQuiet: true, lastResultAt: null, latestRunCompletedAt: null },
    { latestRunQuiet: false, latestRunCompletedAt: null },
    {},
  ]) {
    rec("latestResultCompletedAt", shell);
  }

  for (const thread of [
    { activityRunStatus: null, status: "idle", pendingRuntimeRequest: null, pendingBackgroundTasks: [] },
    { activityRunStatus: "running", status: "idle", pendingRuntimeRequest: null, pendingBackgroundTasks: [] },
    { activityRunStatus: null, status: "queued", pendingRuntimeRequest: null, pendingBackgroundTasks: [] },
    { activityRunStatus: null, status: "preparing", pendingRuntimeRequest: null, pendingBackgroundTasks: [] },
    { activityRunStatus: null, status: "starting", pendingRuntimeRequest: null, pendingBackgroundTasks: [] },
    { activityRunStatus: null, status: "running", pendingRuntimeRequest: null, pendingBackgroundTasks: [] },
    { activityRunStatus: null, status: "waiting", pendingRuntimeRequest: null, pendingBackgroundTasks: [] },
    { activityRunStatus: null, status: "completed", pendingRuntimeRequest: null, pendingBackgroundTasks: [] },
    { activityRunStatus: null, status: "failed", pendingRuntimeRequest: null, pendingBackgroundTasks: [] },
    { activityRunStatus: null, status: "idle", pendingRuntimeRequest: { id: "req" }, pendingBackgroundTasks: [] },
    { activityRunStatus: null, status: "idle", pendingRuntimeRequest: null, pendingBackgroundTasks: [{ id: "task" }] },
    { activityRunStatus: null, status: "idle", pendingRuntimeRequest: null },
    { activityRunStatus: null, status: "idle", pendingRuntimeRequest: null, pendingBackgroundTasks: null },
    { status: "idle", pendingRuntimeRequest: null, pendingBackgroundTasks: [] },
    { activityRunStatus: null, status: "idle", pendingBackgroundTasks: [] },
  ]) {
    rec("isLiveSubagentShell", thread);
  }

  for (const run of [
    { workStartedAt: "a", startedAt: "b", requestedAt: "c" },
    { workStartedAt: null, startedAt: "b", requestedAt: "c" },
    { workStartedAt: null, startedAt: null, requestedAt: "c" },
    { requestedAt: "c" },
    { workStartedAt: null, startedAt: null, requestedAt: null },
    { startedAt: "b", requestedAt: null },
    {},
  ]) {
    rec("orchestrationV2RunWorkStartedAt", run);
  }

  const knownEventTypes = [
    "thread.created",
    "thread.archived",
    "thread.unarchived",
    "thread.deleted",
    "thread.settled",
    "thread.unsettled",
    "thread.snoozed",
    "thread.unsnoozed",
    "thread.pinned",
    "thread.auto-settle-set",
    "thread.unpinned",
    "thread.pin-reordered",
    "thread.active-reordered",
    "thread.tags-updated",
    "thread.tool-overrides-updated",
    "thread.visited",
    "thread.marked-unread",
    "thread.metadata-updated",
    "thread.pull-request-synced",
    "thread.issue-synced",
    "thread.runtime-mode-updated",
    "thread.interaction-mode-updated",
    "thread.model-selection-updated",
    "thread.provider-switched",
    "thread.guest-share-updated",
    "thread.pull-request-link-updated",
    "thread.visit-recorded",
    "run.created",
    "run.updated",
    "run.background-work-cancelled",
    "run.output-submitted",
    "run-attempt.created",
    "run-attempt.updated",
    "node.updated",
    "subagent.updated",
    "provider-session.attached",
    "provider-session.updated",
    "provider-session.detached",
    "provider-thread.updated",
    "provider-turn.updated",
    "runtime-request.updated",
    "message.updated",
    "turn-item.updated",
    "plan.updated",
    "checkpoint-scope.created",
    "checkpoint.captured",
    "checkpoint.rollback-requested",
    "context-handoff.updated",
    "context-transfer.created",
    "context-transfer.updated",
  ];
  if (knownEventTypes.length !== 50) throw new Error("known event type list drifted");
  for (const type of knownEventTypes) rec("isKnownOrchestrationV2EventType", type);
  for (const type of ["", "thread", "thread.created ", "THREAD.CREATED", "agent-feedback.requested", "settings.updated", "run.updated.extra"]) {
    rec("isKnownOrchestrationV2EventType", type);
  }
  console.log(`orchestrationV2 pure cases: ${pureModule("orchestrationV2").cases.length}`);
}

writeJson("pure_functions.json", pureModules);
console.log(`pure_functions.json: ${Object.keys(pureModules).length} modules, ${Object.values(pureModules).reduce((n, m) => n + m.cases.length, 0)} cases`);

// ---------------------------------------------------------------------------
// Record id table fixtures for orchestrationV2 thread schemas
// ---------------------------------------------------------------------------
{
  const idTableCases: any[] = [];
  const addIdTableCase = (name: string, canonical: string, raw: unknown) => {
    const entry = entryByName.get(canonical);
    if (!entry) throw new Error(`id table schema not found: ${canonical}`);
    const schema = entry.schema;
    const decoded = tsDecode(schema, raw);
    const plain = JSON.stringify(toModelJson(tsEncode(schema, decoded)));
    const wireEncoded = tsEncode(schema, { ...(decoded as Record<string, unknown>), idTable: true });
    if (!Object.prototype.hasOwnProperty.call(wireEncoded as object, "ids")) {
      throw new Error(`${name}: idTable encode did not emit ids`);
    }
    const wire = JSON.stringify(toModelJson(wireEncoded));
    const decodedFromWire = tsDecode(schema, JSON.parse(wire));
    const decodedJson = JSON.stringify(toModelJson(decodedFromWire));
    const plainCanonical = canonicalizeJson(JSON.parse(plain));
    const decodedCanonical = canonicalizeJson(JSON.parse(decodedJson));
    if (plainCanonical !== decodedCanonical) throw new Error(`${name}: idTable decode differs from plain`);
    idTableCases.push({ name, schema: canonical, plain, wire, decoded: decodedJson, plainCanonical, decodedCanonical });
  };
  const boundedVector = validVectors.find(
    (v) => v.schema === "orchestrationV2.OrchestrationV2ThreadBoundedSnapshot" && v.name === "synth",
  );
  if (!boundedVector) throw new Error("missing ThreadBoundedSnapshot synth vector");
  const boundedRaw = JSON.parse(boundedVector.input) as Record<string, unknown>;
  addIdTableCase("boundedSnapshot", "orchestrationV2.OrchestrationV2ThreadBoundedSnapshot", boundedRaw);
  const historyCase = canonicalJson.cases.find(
    (c: any) => c.id === "orchestrationV2.ThreadHistoryPage.drops-unknown-turn-item",
  );
  if (!historyCase) throw new Error("missing ThreadHistoryPage canonical fixture");
  addIdTableCase(
    "historyPageDropsUnknown",
    "orchestrationV2.OrchestrationV2ThreadHistoryPage",
    historyCase.decodeInput,
  );
  addIdTableCase("streamSnapshot", "orchestrationV2.OrchestrationV2ThreadStreamItem", {
    kind: "snapshot",
    snapshotSequence: 0,
    projection: boundedRaw.projection,
  });
  writeJson("orchestration_v2_schema_id_table.json", {
    source: "generated from TS Effect Schema codecs for withRecordIdTable orchestrationV2 schemas",
    cases: idTableCases,
  });
  console.log(`orchestration_v2_schema_id_table.json: ${idTableCases.length} cases`);
}

// ---------------------------------------------------------------------------
// Slice 6 pure functions and constants (schema-ported domain modules)
// ---------------------------------------------------------------------------
{
  type Pure6Case = { fn: string; args: unknown[]; expected: unknown };
  type Pure6Module = { constants: Record<string, unknown>; cases: Pure6Case[] };
  const pure6Modules: Record<string, Pure6Module> = {};
  function pure6(moduleName: string): Pure6Module {
    if (!pure6Modules[moduleName]) pure6Modules[moduleName] = { constants: {}, cases: [] };
    return pure6Modules[moduleName];
  }
  function record6Constants(moduleName: string, names: string[]) {
    const mod = mods[`${moduleName}.ts`];
    if (!mod) throw new Error(`slice6 module ${moduleName} not loaded`);
    const target = pure6(moduleName).constants;
    for (const name of names) {
      if (!(name in mod)) throw new Error(`missing slice6 constant ${moduleName}.${name}`);
      const value = mod[name];
      if (typeof value === "function" || value === undefined) throw new Error(`slice6 constant ${moduleName}.${name} is not a value`);
      target[name] = fnResult(value);
    }
  }
  function record6Call(moduleName: string, fnName: string, args: unknown[], callArgs: unknown[]) {
    const mod = mods[`${moduleName}.ts`];
    const fn = mod?.[fnName];
    if (typeof fn !== "function") throw new Error(`missing slice6 function ${moduleName}.${fnName}`);
    let result: unknown;
    try {
      result = fn(...callArgs);
    } catch (error) {
      console.log(`slice6 pure fn THREW ${moduleName}.${fnName} args=${JSON.stringify(args)}: ${(error as Error).message.split("\n")[0].slice(0, 120)}`);
      return;
    }
    pure6(moduleName).cases.push({ fn: fnName, args, expected: fnResult(result) });
  }
  function record6(moduleName: string, fnName: string, args: unknown[], opts: { nullAsUndefined?: boolean } = {}) {
    const callArgs = opts.nullAsUndefined ? args.map((a) => (a === null ? undefined : a)) : args;
    record6Call(moduleName, fnName, args, callArgs);
  }
  const M6 = mods;

  // --- constants for constants-only and mixed modules ---
  record6Constants("project", ["PROJECT_SEARCH_CONTENTS_QUERY_MAX_LENGTH", "PROJECT_TRACKED_FOLDERS_MAX"]);
  record6Constants("projectClone", ["PROJECT_CLONE_DETAIL_MAX_LENGTH", "PROJECT_CLONE_ERROR_MAX_LENGTH"]);
  record6Constants("filesystem", ["FILESYSTEM_METADATA_BATCH_LIMIT", "FILESYSTEM_METADATA_PATH_MAX_LENGTH"]);
  record6Constants("terminal", [
    "DEFAULT_MAX_TERMINAL_BUFFER_BYTES",
    "DEFAULT_TERMINAL_ID",
    "TERMINAL_BRACKETED_PASTE_END",
    "TERMINAL_BRACKETED_PASTE_START",
    "TERMINAL_SEQUENCE_GROUND",
    "TERMINAL_WRITE_MAX_LENGTH",
  ]);
  record6Constants("issue", [
    "ISSUE_CANDIDATES_QUERY_MAX_LENGTH",
    "ISSUE_LIST_MAX_EXCLUDED_PROJECTS",
    "ISSUE_SUMMARY_BATCH_LIMIT",
    "MAX_ISSUE_TRACKER_ADDITIONAL_SCOPES",
  ]);
  record6Constants("pullRequest", ["PULL_REQUEST_CHANGE_BATCH_LIMIT", "PULL_REQUEST_LIST_PROJECT_LIMIT"]);
  record6Constants("review", ["REVIEW_FILE_GROUP_LIMIT"]);
  record6Constants("model", [
    "ANTIGRAVITY_DEFAULT_MODEL",
    "DEFAULT_MODEL",
    "DEFAULT_MODEL_BY_PROVIDER",
    "DEFAULT_TEXT_GENERATION_MODEL",
    "DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER",
    "DEFAULT_TEXT_GENERATION_REASONING_EFFORT",
    "MODEL_SLUG_ALIASES_BY_PROVIDER",
    "MUSE_DEFAULT_MODEL",
    "PREFERRED_DEFAULT_CODEX_MODELS",
    "PROVIDER_DISPLAY_NAMES",
  ]);
  record6Constants("assets", ["ATTACHMENT_UPLOAD_URL_TTL_MS", "SOURCE_CONTROL_MEDIA_ASSET"]);
  record6Constants("chatAttachment", [
    "PROVIDER_SEND_TURN_MAX_ATTACHMENTS",
    "PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES",
    "PROVIDER_SEND_TURN_MAX_FILE_BYTES",
    "PROVIDER_SEND_TURN_MAX_IMAGE_BYTES",
    "PROVIDER_SEND_TURN_MAX_INPUT_CHARS",
    "PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES",
    "SNAP_SHOT_ACCESSIBILITY_MAX_NODES",
    "SNAP_SHOT_ACCESSIBILITY_MAX_SERIALIZED_CHARS",
    "SNAP_SHOT_ACCESSIBLE_TEXT_MAX_CHARS",
  ]);
  record6Constants("checkpointDiff", ["CHECKPOINT_DIFF_TRUNCATED_MARKER"]);
  record6Constants("composerContext", [
    "COMPOSER_CONTEXT_ELEMENT_STYLES_MAX_CHARS",
    "COMPOSER_CONTEXT_KINDS",
    "COMPOSER_CONTEXT_LABEL_MAX_CHARS",
    "COMPOSER_CONTEXT_MAX_RECORDS",
    "COMPOSER_CONTEXT_PAGE_TITLE_MAX_CHARS",
    "COMPOSER_CONTEXT_PAGE_URL_MAX_CHARS",
    "COMPOSER_CONTEXT_PREVIEW_COMMENT_MAX_CHARS",
    "COMPOSER_CONTEXT_PREVIEW_ELEMENTS_MAX",
    "COMPOSER_CONTEXT_PREVIEW_STYLE_CHANGES_MAX",
    "COMPOSER_CONTEXT_REVIEW_DIFF_MAX_CHARS",
    "COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS",
    "COMPOSER_CONTEXT_SHORT_STRING_MAX_CHARS",
    "COMPOSER_CONTEXT_TAG_NAME_MAX_CHARS",
    "COMPOSER_CONTEXT_TERMINAL_TEXT_MAX_CHARS",
  ]);
  record6Constants("composerContextClipboard", ["COMPOSER_CONTEXT_CLIPBOARD_MIME"]);
  record6Constants("device", ["LOCAL_DEVICE_HOST_ID", "LOCAL_DEVICE_HOST_LABEL"]);
  record6Constants("editor", ["EDITORS", "LOCAL_FILE_LINK_SCHEMES", "REMOTE_CAPABLE_EDITOR_IDS"]);
  record6Constants("scheduledTask", [
    "MAX_WEBHOOK_DELIVERY_AGE_MINUTES",
    "MAX_WEBHOOK_FILTERS",
    "MIN_SCHEDULED_TASK_INTERVAL_MS",
  ]);
  record6Constants("workflow", ["WorkflowReferenceKind"]);
  record6Constants("workspaceFolders", ["TASK_FOLDER_DEFAULT_REPOSITORIES_MAX"]);
  record6Constants("threadSearch", ["THREAD_SEARCH_QUERY_MAX_LENGTH"]);
  record6Constants("secretRequest", ["SECRET_FILE_NOTE", "SECRET_REQUEST_UNSAVED_NOTE"]);
  record6Constants("preview", [
    "BROWSER_RECORDING_FRAME_RATES",
    "CONFIGURED_LOCAL_SERVER_URLS_MAX_ITEMS",
    "DEFAULT_BROWSER_RECORDING_FRAME_RATE",
    "DEFAULT_PREVIEW_APPEARANCE",
    "DEFAULT_PREVIEW_ZOOM_FACTOR",
    "FILL_PREVIEW_VIEWPORT",
    "PREVIEW_STREAM_HOST_SETUP_CLOSE_CODE",
    "PREVIEW_STREAM_UNAVAILABLE_CLOSE_CODE",
    "PREVIEW_TITLE_MAX_LENGTH",
    "PREVIEW_URL_MAX_LENGTH",
    "PREVIEW_VIEWPORT_MAX_AREA",
    "PREVIEW_VIEWPORT_MAX_DIMENSION",
    "PREVIEW_VIEWPORT_MIN_DIMENSION",
    "PREVIEW_VIEWPORT_PRESET_IDS",
    "PREVIEW_ZOOM_LEVELS",
  ]);
  record6Constants("previewAutomation", [
    "PREVIEW_AUTOMATION_SERVER_OPERATIONS",
    "PREVIEW_AUTOMATION_V1_OPERATIONS",
    "PREVIEW_RECORDING_STOP_TIMEOUT_MS",
    "SERVER_BROWSER_AUTOMATION_CLIENT_ID",
  ]);
  record6Constants("guestShare", [
    "GUEST_ATTACHMENT_ROUTE",
    "GUEST_COMMAND_OUTPUT_ROUTE",
    "GUEST_HISTORY_ROUTE",
    "GUEST_ITEM_ROUTE",
    "GUEST_MEDIA_ROUTE",
    "GUEST_MESSAGE_MAX_ATTACHMENTS",
    "GUEST_MESSAGE_MAX_ATTACHMENT_BYTES",
    "GUEST_MESSAGE_MAX_LENGTH",
    "GUEST_NAME_MAX_LENGTH",
    "GUEST_PENDING_ATTACHMENT_BYTES_LIMIT",
    "GUEST_PENDING_MESSAGE_LIMIT",
    "GUEST_RENDER_ROUTE",
    "GUEST_RESOLVED_MESSAGE_LIMIT",
    "GUEST_ROUTE_PREFIX",
    "GUEST_SHARE_PARAM",
    "GUEST_SHARE_TTL_MS",
  ]);
  record6Constants("peerLink", [
    "PEER_LINK_THREAD_HISTORY_ROUTE",
    "PEER_LINK_THREAD_ITEM_ROUTE",
    "PEER_LINK_THREAD_STREAM_ROUTE",
  ]);
  record6Constants("relay", [
    "DEFAULT_MANAGED_TUNNEL_LIMIT",
    "RELAY_CLOUD_MINT_KEYS_PATH",
    "RelayAccessTokenType",
    "RelayDpopTokenExchangeGrantType",
    "RelayEnvironmentConnectScope",
    "RelayEnvironmentStatusScope",
    "RelayJwtSubjectTokenType",
    "RelayMobileClientId",
    "RelayMobileRegistrationScope",
    "RelayWebClientId",
    "T3CHAT_PLAN_TUNNEL_LIMITS",
  ]);
  record6Constants("server", ["PROVIDER_WORKSPACE_SNAPSHOT_TTL_MS", "THEME_CSS_MAX_LENGTH", "TRIAGE_PROMPT_FILE_NAME"]);
  record6Constants("speech", [
    "CLOUD_SPEECH_LABELS",
    "CLOUD_SPEECH_PROVIDER_NAMES",
    "DEFAULT_OPENROUTER_TRANSCRIPTION_MODEL",
    "DEFAULT_SPEECH_POST_PROCESSING_PROMPT",
    "DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS",
    "SPEECH_MAX_OPTIONS_BYTES",
    "SPEECH_STREAM_MAX_CHUNK_BYTES",
    "SPEECH_STREAM_PATH",
  ]);
  record6Constants("readAloud", [
    "DEFAULT_READ_ALOUD_SETTINGS",
    "EMPTY_SPEECH_SYNTHESIS_CATALOG",
    "READ_ALOUD_LABELS",
    "READ_ALOUD_SPEEDS",
    "SPEECH_SYNTHESIS_AUDIO_PATH",
    "SPEECH_SYNTHESIS_MAX_TEXT",
    "WORD_TIMING_MODEL_ID",
  ]);
  record6Constants("browserImport", ["BROWSER_IMPORT_FAILURE_COPY"]);
  record6Constants("browserProfile", [
    "BROWSER_PROFILE_MAX_COUNT",
    "BROWSER_PROFILE_NAME_MAX_LENGTH",
    "BUILT_IN_BROWSER_PROFILES",
    "DEFAULT_BROWSER_PROFILE_ID",
    "INCOGNITO_BROWSER_PROFILE_ID",
  ]);
  record6Constants("desktopAppActivation", ["DESKTOP_APP_ACTIVATION_PROTOCOL_VERSION"]);
  record6Constants("desktopBootstrap", [
    "DESKTOP_UPDATE_IN_PROGRESS_MARKER_FILE",
    "DESKTOP_UPDATE_IN_PROGRESS_TTL_MS",
    "DESKTOP_UPDATE_RESTART_MARKER_FILE",
    "SERVER_EXIT_CODE_INCOMPATIBLE_DATABASE",
    "SERVER_EXIT_CODE_MANAGED_POLICY",
    "SERVER_EXIT_CODE_STATE_DIR_OWNED",
  ]);
  record6Constants("ipc", [
    "DESKTOP_PREVIEW_RECORDING_CAPTURE_TRIGGER",
    "DesktopSshPasswordPromptCancelledType",
    "FAVICON_CAPTURED_AT_MAX",
    "FAVICON_DATA_URL_MAX_LENGTH",
    "PRIMARY_LOCAL_ENVIRONMENT_ID",
  ]);
  record6Constants("acpRegistry", [
    "ACP_REGISTRY_LEGACY_SESSION_CURSOR_MAX_LENGTH",
    "ACP_REGISTRY_MAX_AGENTS",
    "ACP_REGISTRY_SEARCH_QUERY_MAX_LENGTH",
    "ACP_REGISTRY_SESSION_CURSOR_MAX_LENGTH",
  ]);
  record6Constants("orchestratorMcp", [
    "MAX_HANDOFF_SUBAGENT_BRANCHES",
    "ORCHESTRATOR_MCP_RUNNING_TASK_NEXT",
    "ORCHESTRATOR_MCP_TITLE_MAX_LENGTH",
  ]);
  record6Constants("worktreeSetup", [
    "WORKTREE_SETUP_DETAIL_MAX_LENGTH",
    "WORKTREE_SETUP_ERROR_MAX_LENGTH",
    "WORKTREE_SETUP_STAGE_ORDER",
    "WORKTREE_SETUP_TAIL_LINE_MAX_LENGTH",
  ]);
  record6Constants("t3ProjectFile", [
    "PROJECT_FILE_BACKED_SETTINGS",
    "T3_PROJECT_FILE_NAME",
    "T3_PROJECT_FILE_SCHEMA_URL",
  ]);

  // --- projectClone ---
  {
    const r = (args: unknown[]) => record6("projectClone", "projectCloneDisplayName", args);
    for (const snapshot of [
      { repository: { nameWithOwner: "owner/repo" }, destinationPath: "/Users/a/projects/demo" },
      { repository: null, destinationPath: "/Users/a/projects/demo" },
      { destinationPath: "/Users/a/projects/demo/" },
      { destinationPath: "/" },
      { destinationPath: "///" },
      { destinationPath: "demo" },
      { destinationPath: "" },
      { destinationPath: "C:\\Users\\a\\proj" },
      { destinationPath: "C:/Users/a/proj" },
      { destinationPath: "\\\\server\\share\\dir" },
      { destinationPath: "\\\\server\\share\\dir\\" },
      { destinationPath: "C:\\" },
    ]) r([snapshot]);
  }

  // --- terminal ---
  {
    const r = (fn: string, args: unknown[]) => record6("terminal", fn, args);
    r("chunkTerminalWrite", [""]);
    r("chunkTerminalWrite", ["hello"]);
    r("chunkTerminalWrite", ["a".repeat(65536)]);
    r("chunkTerminalWrite", ["a".repeat(65537)]);
    r("chunkTerminalWrite", ["a".repeat(65535) + "\u{1F600}b"]);
    r("chunkTerminalWrite", ["a".repeat(65534) + "\u{1F600}b"]);
    r("chunkTerminalWrite", ["a".repeat(65533) + "\u{1F600}" + "b".repeat(10)]);
    for (const [index, count] of [
      [0, 1], [1, 1], [0, 0], [0, -1], [0, 2], [1, 2], [0, 3], [1, 3], [2, 3],
      [-1, 3], [3, 3], [5, 3], [0, 5], [2, 5], [4, 5], [1, 2.5],
    ]) r("terminalWritePhase", [index, count]);
  }

  // --- issue ---
  {
    const r = (fn: string, args: unknown[]) => record6("issue", fn, args);
    for (const binding of [
      { tracker: "github", scope: "owner/repo" },
      { tracker: "github", scope: "owner/repo", additionalScopes: [] },
      { tracker: "linear", scope: "team", additionalScopes: ["team2", "team3"] },
      { tracker: "jira", scope: "PROJ", accountId: "acc1", additionalScopes: ["A", "B"] },
    ]) r("issueTrackerBindingScopes", [binding]);
    for (const key of [
      { tracker: "github", host: "GitHub.com", scope: "Owner/Repo", key: "ABC-1" },
      { tracker: "linear", host: "  Linear.app  ", scope: " TEAM ", key: "  eng-42 " },
      { tracker: "jira", host: "", scope: "", key: "" },
      { tracker: "github", host: "github.com", scope: "owner/repo", key: "abc-1" },
      { tracker: "linear", host: "linear.app", scope: "team", key: "ENG-42" },
    ]) r("threadIssueKeyOf", [key]);
    for (const [left, right] of [
      [{ tracker: "github", host: "GitHub.com", scope: "Owner/Repo", key: "ABC-1" }, { tracker: "github", host: "github.com", scope: "owner/repo", key: "abc-1" }],
      [{ tracker: "github", host: "github.com", scope: "owner/repo", key: "abc-1" }, { tracker: "linear", host: "github.com", scope: "owner/repo", key: "abc-1" }],
      [{ tracker: "github", host: "github.com", scope: "owner/repo", key: "abc-1" }, { tracker: "github", host: "github.com", scope: "owner/repo", key: "abc-2" }],
      [{ tracker: "github", host: "a", scope: "b", key: "c" }, { tracker: "github", host: " a ", scope: " b ", key: " c " }],
    ]) r("threadIssueKeysEqual", [left, right]);
  }

  // --- pullRequest ---
  {
    const r = (fn: string, args: unknown[]) => record6("pullRequest", fn, args);
    const rt1 = { id: "rt1", path: "a.ts" };
    const rt2 = { id: "rt2", path: "b.ts" };
    const ov1 = { id: "ov1", path: "c.ts" };
    for (const activity of [
      { reviewThreads: [], overviewThreads: undefined },
      { reviewThreads: [rt1, rt2] },
      { reviewThreads: [rt1, rt2], overviewThreads: [] },
      { reviewThreads: [rt1], overviewThreads: [ov1] },
      { reviewThreads: [], overviewThreads: [ov1] },
      { reviewThreads: [], overviewThreads: [] },
    ]) r("pullRequestConversationThreads", [activity]);
    for (const [author, viewer] of [
      ["me", null], ["me", undefined], ["ME", null], ["@me", null], [" @Me ", null],
      ["me", ""], ["me", "   "], ["me", "alice"], ["me", "  alice  "],
      ["bob", "alice"], ["  bob  ", "alice"], ["@someone", "alice"], ["", "alice"],
      ["me@example.com", "alice"], ["m", "alice"], ["me ", "alice"], ["@ME", "viewer"],
    ]) r("resolvePullRequestAuthorFilter", [author, viewer]);
  }

  // --- agentTools ---
  {
    const r = (fn: string, args: unknown[]) => record6("agentTools", fn, args);
    for (const transport of [
      { type: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-everything"] },
      { type: "stdio", command: "server", args: [] },
      { type: "stdio", command: "my server", args: ["a b", "c"] },
      { type: "http", url: "https://example.com/mcp" },
      { type: "http", url: "http://localhost:8080/sse?x=1" },
    ]) r("mcpServerTransportSummary", [transport]);
    for (const variables of [
      [],
      [{ name: "A", value: "1" }, { name: "B", value: "2" }],
      [{ name: "A", value: "", valueRedacted: true }],
      [{ name: "A", value: "", valueRedacted: true }, { name: "B", value: "x" }],
      [{ name: "A", value: "secret", valueRedacted: true }],
      [{ name: "A", value: "", valueRedacted: false }],
      [{ name: "A", value: "1" }, { name: "B", value: "2" }, { name: "A", value: "3" }],
      [{ name: "A", value: "1", sensitive: true }, { name: "A", value: "", valueRedacted: true }],
    ]) r("mcpServerVariableRecord", [variables]);
    const suggestCases: Array<[string, string[]]> = [
      ["My Server", []],
      ["My Server", ["my-server"]],
      ["My Server", ["my-server", "my-server-2"]],
      ["My Server", ["my-server", "my-server-2", "my-server-3"]],
      ["t3 code", []],
      ["t3-code", ["t3-code"]],
      ["t3-code-direct", []],
      ["123", []],
      ["", []],
      ["!!!", []],
      ["A_B-9", []],
      ["a".repeat(60), []],
      ["a".repeat(60), ["a".repeat(48)]],
      ["a".repeat(60), ["a".repeat(48), "a".repeat(46) + "-2"]],
      ["Foo   Bar  Baz", []],
      ["abc---", []],
      ["---abc", []],
      ["99bottles", []],
      ["Café Server", []],
      ["my_server", ["my_server"]],
      ["My Server", ["other", "my-server-10"]],
      ["t3 code", ["t3-code-2"]],
      ["a", ["a", "a-2", "a-3", "a-4"]],
    ];
    for (const [name, taken] of suggestCases) {
      record6Call("agentTools", "suggestMcpServerName", [name, taken], [name, new Set(taken)]);
    }
    const suggestedCases: Array<[string, string]> = [
      ["My Server", "my-server"],
      ["My Server", "my-server-2"],
      ["My Server", "my-server-1"],
      ["My Server", "my-server-02"],
      ["My Server", "my-server-10"],
      ["My Server", "my-server-2x"],
      ["My Server", "my-server--2"],
      ["My Server", "other"],
      ["t3 code", "t3-code"],
      ["t3 code", "t3-code-2"],
      ["t3 code", "t3-code-direct"],
      ["123", "server"],
      ["123", "server-2"],
      ["", "server"],
      ["A_B-9", "a_b-9"],
      ["A_B-9", "a_b-9-2"],
      ["a".repeat(60), "a".repeat(48)],
      ["a".repeat(60), "a".repeat(46) + "-2"],
      ["a".repeat(60), "a".repeat(45) + "-2"],
      ["My Server", "my-server-999999999999999999999999"],
    ];
    for (const [name, candidate] of suggestedCases) r("isSuggestedMcpServerName", [name, candidate]);
  }

  // --- chatAttachment ---
  {
    const r = (fn: string, args: unknown[]) => record6("chatAttachment", fn, args);
    for (const mime of [
      "image/png", "IMAGE/PNG", "Image/Jpeg", "image/jpeg", "image/gif", "image/webp",
      "image/svg+xml", "image/jpg", "", " image/png", "image/png ", "text/plain", "application/pdf",
    ]) r("isProviderSendTurnSupportedImageMimeType", [mime]);
    const MB = 1024 * 1024;
    const att = (type: string, sizeBytes: number) => ({ type, sizeBytes });
    for (const attachments of [
      [],
      [att("image", 1)],
      Array.from({ length: 100 }, () => att("file", 1)),
      Array.from({ length: 101 }, () => att("file", 1)),
      Array.from({ length: 8 }, () => att("image", 10 * MB)),
      [...Array.from({ length: 8 }, () => att("image", 10 * MB)), att("image", 1)],
      [...Array.from({ length: 8 }, () => att("image", 10 * MB)), att("file", 50 * MB)],
      [...Array.from({ length: 8 }, () => att("image", 10 * MB)), att("file", 50 * MB), att("file", 50 * MB)],
      Array.from({ length: 100 }, () => att("image", 1)),
      Array.from({ length: 101 }, () => att("image", 1)),
      [att("image", 40 * MB), att("image", 40 * MB)],
      [att("image", 40 * MB), att("image", 40 * MB + 1)],
      [att("file", 2 * 1024 * MB)],
      [att("unknown", 100 * MB)],
      [att("image", 0), att("file", 0)],
    ]) r("getProviderAttachmentLimitError", [attachments]);
  }

  // --- device ---
  {
    const r = (args: unknown[]) => record6("device", "deviceToolInstallMessage", args);
    r(["Xcode", null]);
    r(["Android SDK", { installedVersions: [], requiredVersion: "1.0" }]);
    r(["Xcode", { installedVersions: ["1.2.9", "1.2.10"], requiredVersion: "1.2.10" }]);
    r(["Xcode", { installedVersions: ["1.2.9", "1.2.10"], requiredVersion: "1.2.11" }]);
    r(["Xcode", { runningVersion: "1.2.8", installedVersions: ["1.2.9", "1.2.10"], requiredVersion: "1.2.10" }]);
    r(["Xcode", { runningVersion: "", installedVersions: ["1.2.9"], requiredVersion: "2.0" }]);
    r(["Xcode", { runningVersion: "1.0.0", installedVersions: ["1.0.0"], requiredVersion: "1.0.0" }]);
    r(["Xcode", { installedVersions: ["1.9.0", "1.10.0", "1.2.0"], requiredVersion: "1.11.0" }]);
    r(["Xcode", { installedVersions: ["2.0", "10.0"], requiredVersion: "11.0" }]);
    r(["Xcode", { installedVersions: ["1.0.10", "1.0.9", "1.0.2"], requiredVersion: "1.0.11" }]);
    r(["Xcode", { installedVersions: ["1.0.0"], requiredVersion: "1.0.1" }]);
    r(["", { installedVersions: ["1.0"], requiredVersion: "1.1" }]);
    r(["Xcode", { runningVersion: "1.0", installedVersions: [], requiredVersion: "1.1" }]);
  }

  // --- editor ---
  {
    const r = (fn: string, args: unknown[]) => record6("editor", fn, args);
    for (const id of ["cursor", "trae", "kiro", "vscode", "vscode-insiders", "vscodium", "zed", "antigravity", "idea", "aqua", "clion", "datagrip", "dataspell", "goland", "phpstorm", "pycharm", "rider", "rubymine", "rustrover", "webstorm", "file-manager", "devin", "nope", ""]) {
      r("remoteSchemeForEditor", [id]);
    }
    const urlCases = [
      "cursor://file/Users/a/x.ts",
      "vscode://file/Users/a/x.ts:12:3",
      "vscode-insiders://file/Users/a/x.ts",
      "vscodium://file/Users/a/x.ts",
      "cursor://file/",
      "cursor://file",
      "cursor://host/Users/a",
      "cursor://user@file/Users/a",
      "cursor://user:pass@file/Users/a",
      "zed://file/Users/a",
      "jetbrains://file/Users/a",
      "vscode://file//x",
      "file:///Users/a",
      "cursor://file/Users/a%20b/x.ts",
      "cursor://file/C:/Users/a/x.ts",
      "cursor://FILE/Users/a/x.ts",
    ];
    for (const url of urlCases) {
      record6Call("editor", "isLocalEditorFileUrl", [url], [new URL(url)]);
    }
    const openCases: Array<Record<string, unknown>> = [
      { editor: "cursor", host: "host.example", absolutePath: "/Users/a/proj" },
      { editor: "cursor", host: "host.example", absolutePath: "/Users/a/proj", isFile: true },
      { editor: "vscode", host: "host.example", absolutePath: "/Users/a/proj", username: "alice" },
      { editor: "vscode-insiders", host: "h", absolutePath: "/x", username: "bob", isFile: true },
      { editor: "vscodium", host: "h", absolutePath: "/x" },
      { editor: "cursor", host: "h", absolutePath: "/Users/a/My Project/x.ts", isFile: true },
      { editor: "cursor", host: "h", absolutePath: "/Users/a/caf\u00e9/x.ts" },
      { editor: "cursor", host: "h", absolutePath: "C:\\Users\\a\\proj", username: "alice" },
      { editor: "cursor", host: "h", absolutePath: "Users/a/proj" },
      { editor: "cursor", host: "h", absolutePath: "\\Users\\a" },
      { editor: "cursor", host: "h", absolutePath: "/a~b/c?d#e/f g" },
      { editor: "vscode", host: "a+b", absolutePath: "/x" },
      { editor: "vscode", host: "a+b", username: "u", absolutePath: "/x", isFile: true },
      { editor: "vscode", host: "h+", username: "u v", absolutePath: "/x y" },
      { editor: "vscode", host: "caf\u00e9", username: "u", absolutePath: "/x" },
      { editor: "zed", host: "h", absolutePath: "/a/b" },
      { editor: "zed", host: "h", absolutePath: "/a/b", username: "u" },
      { editor: "zed", host: "h", absolutePath: "C:\\a\\b" },
      { editor: "zed", host: "h", absolutePath: "c:/a/b" },
      { editor: "zed", host: "h", absolutePath: "D:/a/b", username: "u" },
      { editor: "zed", host: "h", absolutePath: "/a b/c~d", username: "u v" },
      { editor: "zed", host: "h+", absolutePath: "/x" },
      { editor: "idea", host: "h", absolutePath: "/Users/a/My Proj" },
      { editor: "idea", host: "h", absolutePath: "/Users/a/My Proj", username: "u" },
      { editor: "webstorm", host: "host.example", absolutePath: "C:\\a\\b c", username: "a b" },
      { editor: "pycharm", host: "h", absolutePath: "/a~b/c?d", username: "u" },
      { editor: "trae", host: "h", absolutePath: "/x" },
      { editor: "file-manager", host: "h", absolutePath: "/x" },
      { editor: "nope", host: "h", absolutePath: "/x" },
    ];
    for (const input of openCases) r("buildRemoteOpenUrl", [input]);
  }

  // --- scheduledTask ---
  {
    const r = (fn: string, args: unknown[]) => record6("scheduledTask", fn, args);
    for (const everyMs of [0, 1, 59999, 60000, 60001, 120000, -5, 3600000]) r("scheduledTaskEffectiveIntervalMs", [everyMs]);
    for (const task of [
      { threadId: null },
      { threadId: "t1" },
      { threadId: "t1", threadMode: "continue" },
      { threadId: "t1", threadMode: "new_thread" },
      { threadId: "t1", threadMode: "fresh_session" },
      { threadId: null, threadMode: "continue" },
      { threadId: null, threadMode: "fresh_session" },
      { threadId: "t1", threadMode: null },
    ]) r("scheduledTaskThreadMode", [task]);
    for (const task of [
      { threadId: "t1", sendMode: "queue" },
      { threadId: "t1", sendMode: "steer" },
      { threadId: "t1", threadMode: "continue", sendMode: "steer" },
      { threadId: "t1", threadMode: "fresh_session", sendMode: "steer" },
      { threadId: "t1", threadMode: "new_thread", sendMode: "steer" },
      { threadId: null, threadMode: "continue", sendMode: "steer" },
      { threadId: null, sendMode: "steer" },
      { threadId: "t1", threadMode: null, sendMode: "steer" },
    ]) r("scheduledTaskEffectiveSendMode", [task]);
    for (const status of ["succeeded", "failed", "running", "queued", "cancelled", "interrupted", "timed_out"]) {
      for (const queued of [undefined, false, true]) {
        for (const inProgress of [undefined, false, true]) {
          const task: Record<string, unknown> = { lastRunStatus: status };
          if (queued !== undefined) task.lastRunQueued = queued;
          if (inProgress !== undefined) task.lastRunInProgress = inProgress;
          r("reportedScheduledRunStatus", [task]);
        }
      }
    }
    for (const template of [
      "{{body.id}}", "{{headers.x-event-id}}", "{{query.token}}", "{{request}}",
      "{{body.a.b}}", "{{ body.a }}", "{{body. a}}", "{{body.a b}}", "{{body. a b}}",
      "x-{{body.id}}-{{headers.h}}", "{{headers}}", "{{body}}", "{{query}}",
      "{{body.a}} {{body.b}}", "{{body.a}}{{headers.b}}", "{{body.a}} trailing",
      "", "plain", "{{}}", "{{ }}", "{{body.}}", "{{body..a}}", "{{body. a.b}}",
      "{{body .a}}", "{{body.a.}}", "{{body.a.b.}}", "{{bodyx.a}}", "{{request.x}}",
      "{{body.a}} {{", "{{body.a}} }}", "{{body.a}} {{{body.b}}}", "{{{body.a}}}",
      "{{body.a-b}}", "{{headers.X-Event}}", "{{query.a?b}}", "{{body.  a}}",
      "{{body.\ta}}", "{{body.a\t}}", "{{request }}", "{{ request}}", "{{REQUEST}}",
      "{{body.a}}\n{{headers.b}}", "{{body.\u00a0a}}",
    ]) r("isWebhookDedupeTemplate", [template]);
  }

  // --- workflow ---
  {
    const r = (fn: string, args: unknown[]) => record6("workflow", fn, args);
    for (const question of [
      { runId: "r1", name: "q1" },
      { runId: "r1", name: "a\"b\\c\nd" },
      { runId: "", name: "" },
      { runId: "caf\u00e9", name: "\u{1F600}" },
      { runId: "r1", name: "q1", extra: 1 },
    ]) r("workflowQuestionKey", [question]);
    const run = (runId: string, startedAt: string, extra: Record<string, unknown> = {}) => ({ runId, startedAt, workflow: "w", ...extra });
    const q = (runId: string, name: string, askedAt: string) => ({ runId, name, askedAt });
    const snapshotFull = {
      workflows: [{ id: "w1" }],
      runs: [run("r1", "2027-01-01T00:00:00Z"), run("r2", "2027-01-03T00:00:00Z"), run("r3", "2027-01-02T00:00:00Z")],
      questions: [q("r1", "b", "2027-01-02T00:00:00Z"), q("r1", "a", "2027-01-02T00:00:00Z"), q("r2", "a", "2027-01-01T00:00:00Z")],
      definition: { present: true },
      unlisted: { runs: 1, questions: 2 },
    };
    const snapshotCase = { workflows: [], runs: [run("r9", "2027-01-01T00:00:00Z")], questions: [], unlisted: { runs: 0, questions: 0 } };
    r("applyWorkflowRunsUpdate", [snapshotFull, snapshotCase]);
    r("applyWorkflowRunsUpdate", [null, snapshotCase]);
    r("applyWorkflowRunsUpdate", [null, { _tag: "changed", runs: [], removed: [], questions: [], closed: [] }]);
    r("applyWorkflowRunsUpdate", [snapshotFull, { _tag: "changed", runs: [], removed: [], questions: [], closed: [] }]);
    r("applyWorkflowRunsUpdate", [
      snapshotFull,
      { _tag: "changed", runs: [run("r4", "2027-01-04T00:00:00Z")], removed: ["r1"], questions: [q("r3", "x", "2027-01-02T00:00:00Z")], closed: [{ runId: "r1", name: "a" }], unlisted: { runs: 3, questions: 4 } },
    ]);
    r("applyWorkflowRunsUpdate", [
      snapshotFull,
      { _tag: "changed", runs: [run("r2", "2027-01-03T00:00:00Z", { title: "updated" })], removed: [], questions: [], closed: [] },
    ]);
    r("applyWorkflowRunsUpdate", [
      snapshotFull,
      { _tag: "changed", runs: [run("r5", "2027-01-05T00:00:00Z"), run("r6", "2027-01-05T00:00:00Z"), run("r7", "2027-01-05T00:00:00Z")], removed: ["r3"], questions: [q("r9", "z", "2027-01-01T00:00:00Z"), q("r8", "z", "2027-01-01T00:00:00Z")], closed: [] },
    ]);
    r("applyWorkflowRunsUpdate", [
      { workflows: [], runs: [run("r1", "2027-01-01T00:00:00Z", { title: "old" })], questions: [] },
      { _tag: "changed", runs: [run("r1", "2027-01-02T00:00:00Z", { title: "new" }), run("r1", "2027-01-03T00:00:00Z", { title: "newest" })], removed: ["r1"], questions: [], closed: [] },
    ]);
    r("applyWorkflowRunsUpdate", [
      { workflows: [], runs: [run("r1", "2027-01-01T00:00:00Z"), run("r2", "2027-01-02T00:00:00Z")], questions: [] },
      { _tag: "changed", runs: [run("r1", "2027-01-03T00:00:00Z")], removed: [], questions: [], closed: [] },
    ]);
    r("applyWorkflowRunsUpdate", [
      snapshotFull,
      { _tag: "changed", runs: [], removed: [], questions: [], closed: [], unlisted: null },
    ]);
    r("applyWorkflowRunsUpdate", [
      { workflows: [], runs: [], questions: [], unlisted: { runs: 1, questions: 1 } },
      { _tag: "changed", runs: [], removed: [], questions: [], closed: [] },
    ]);
  }

  // --- milestones ---
  {
    const r = (args: unknown[]) => record6("milestones", "milestoneMatches", args);
    const events: Array<Record<string, unknown>> = [
      { type: "run.completed", isSubagentChild: false, projectId: "p1", threadId: "t1", workflow: "w1", workflowRunId: "wr1" },
      { type: "run.completed", isSubagentChild: true, projectId: "p1", threadId: "t1", workflow: "w1", workflowRunId: "wr1" },
      { type: "run.completed", projectId: null, threadId: null, workflow: "w1", workflowRunId: "wr1" },
      { type: "question.asked", projectId: "p2", threadId: "t2" },
      { type: "run.failed", isSubagentChild: true, projectId: "p2", threadId: "t2", workflow: "w2", workflowRunId: "wr2" },
      { type: "run.started", projectId: "p1", threadId: "t1", workflowRunId: "wr1" },
    ];
    const filters: Array<Record<string, unknown>> = [
      {},
      { includeSubagentChildren: true },
      { includeSubagentChildren: false },
      { types: ["run.completed"] },
      { types: ["question.asked", "run.failed"] },
      { types: [] },
      { projectIds: ["p1"] },
      { projectIds: ["p2", "p3"] },
      { projectIds: [] },
      { threadIds: ["t1", "t2"] },
      { threadIds: [] },
      { workflows: ["w1"] },
      { workflows: [] },
      { workflowRunIds: ["wr1", "wr2"] },
      { workflowRunIds: [] },
      { types: ["run.completed"], projectIds: ["p1"], threadIds: ["t1"], workflows: ["w1"], workflowRunIds: ["wr1"] },
      { includeSubagentChildren: true, types: ["run.completed", "run.failed"], workflows: ["w1", "w2"] },
      { projectIds: ["p1"], workflows: ["w2"] },
      { extra: true },
    ];
    for (const event of events) {
      r([event]);
      for (const filter of filters) r([event, filter]);
    }
  }

  // --- preview ---
  {
    const r = (args: unknown[]) => record6("preview", "truncatePreviewTitle", args);
    const ri = (n: number) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x1f1e6 + (i % 26))).join("");
    for (const title of [
      "",
      "Hello",
      "a".repeat(511),
      "a".repeat(512),
      "a".repeat(513),
      "a".repeat(511) + "\u{1F600}",
      "a".repeat(510) + "\u{1F600}",
      "a".repeat(510) + "\u{1F600}b",
      "a".repeat(509) + "\u{1F600}bc",
      ri(1),
      "a".repeat(510) + ri(1),
      "a".repeat(508) + ri(2),
      "a".repeat(508) + ri(4),
      "a".repeat(508) + ri(2) + "b",
      "a".repeat(509) + ri(3),
      "a".repeat(510) + ri(3),
      "a".repeat(506) + ri(3),
      "a".repeat(508) + ri(1) + "b",
      ri(2) + "a".repeat(510),
      ri(3) + "a".repeat(508),
      ri(256),
      ri(257),
      ri(258),
      "a".repeat(500) + ri(7),
      "a".repeat(500) + ri(8),
    ]) r([title]);
  }

  // --- guestShare ---
  {
    const r = (fn: string, args: unknown[]) => record6("guestShare", fn, args);
    for (const id of ["abc", "", "share-1_2", "caf\u00e9", "a b"]) r("guestSessionCookieName", [id]);
    for (const share of [
      null,
      { messages: [] },
      { messages: [{ status: "pending" }, { status: "sent" }, { status: "dismissed" }] },
      { messages: [{ status: "pending" }, { status: "pending" }] },
      { messages: [{ status: "sent" }] },
      { messages: [{ status: "pending" }, { status: "other" }] },
      { guestName: null, messages: [{ status: "pending", id: "1", text: "x" }] },
    ]) r("pendingGuestMessageCount", [share]);
  }

  // --- peerLink ---
  {
    const r = (args: unknown[]) => record6("peerLink", "peerLinkFailureKind", args);
    for (const error of [
      { reason: "unreachable" },
      { reason: "not_a_t3_environment" },
      { reason: "pairing_rejected" },
      { reason: "timeout" },
      { reason: "other" },
      { reason: "unreachable", answeredAs: "env2" },
      { reason: "pairing_rejected", answeredAs: "" },
      { reason: "not_a_t3_environment", answeredAs: "x" },
      { reason: "other", answeredAs: null },
    ]) r([error]);
  }

  // --- environmentHttp ---
  {
    const r = (fn: string, args: unknown[]) => record6("environmentHttp", fn, args);
    for (const result of [
      { status: "reachable", readyConnections: null, protocol: null },
      { status: "reachable", readyConnections: null },
      { status: "reachable", readyConnections: 0 },
      { status: "reachable", readyConnections: 1 },
      { status: "reachable", readyConnections: 2 },
      { status: "reachable", readyConnections: 1, protocol: "quic" },
      { status: "reachable", readyConnections: 2, protocol: "http2" },
      { status: "reachable", readyConnections: 1, protocol: "" },
      { status: "reachable", readyConnections: null, protocol: "quic" },
      { status: "reachable", readyConnections: 1, protocol: "h2" },
    ]) r("formatConnectReachable", [result]);
    const sections = [
      "the-hosts-tunnel-is-offline", "port-7844-is-blocked-on-the-host",
      "the-tunnel-works-but-t3-code-does-not-answer", "t3-code-on-the-host-returned-an-error",
      "the-t3-connect-address-does-not-resolve-or-answer", "this-device-cant-reach-t3-connect",
      "sign-in-account-or-link-problems", "the-clock-is-off", "the-host-runs-an-older-t3-code",
      "t3-connect-returned-an-error", "x",
    ];
    for (const section of sections) r("t3ConnectTroubleshootingUrl", [section]);
    for (const cause of [
      "not_linked", "connector_not_running", "connector_not_ready", "no_connector",
      "edge_unreachable", "origin_unreachable", "unexpected_response", "dns_failed", "timeout",
    ]) r("connectReachabilityHelpUrl", [cause]);
  }

  // --- server ---
  {
    const r = (fn: string, args: unknown[]) => record6("server", fn, args);
    const prov = (instanceId: string, extra: Record<string, unknown> = {}) => ({ instanceId, driver: "codex", checkedAt: "2027-01-01T00:00:00.000Z", ...extra });
    const src = (id: string, checkedAt: string, accounts: unknown[]) => ({ id, checkedAt, accounts });
    const acct = (id: string, checkedAt: string) => ({ id, label: id, usageLimits: { checkedAt } });
    for (const snapshot of [{}, { availability: "available" }, { availability: "unavailable" }, { availability: null }, { availability: "unknown" }]) r("isProviderAvailable", [snapshot]);
    for (const snapshot of [{}, { supportsTextGeneration: true }, { supportsTextGeneration: false }, { supportsTextGeneration: null }]) r("isProviderTextGenerationCapable", [snapshot]);
    for (const snapshot of [{}, { investigatesCheckout: true }, { investigatesCheckout: false }, { investigatesCheckout: null }]) r("isProviderCheckoutInvestigationCapable", [snapshot]);
    for (const snapshot of [{}, { slashCommandsPending: true }, { modelsPending: true }, { slashCommandsPending: false, modelsPending: false }, { slashCommandsPending: "true" }]) r("isProviderWorkspaceSnapshotPending", [snapshot]);
    const baseMs = Date.parse("2027-01-01T00:00:00.000Z");
    for (const [checkedAt, nowMs] of [
      ["2027-01-01T00:00:00.000Z", baseMs],
      ["2027-01-01T00:00:00.000Z", baseMs + 299999],
      ["2027-01-01T00:00:00.000Z", baseMs + 300000],
      ["2027-01-01T00:00:00.000Z", baseMs + 300001],
      ["2027-01-01T00:00:00.000Z", baseMs - 1],
      ["2027-01-01T00:00:00Z", baseMs + 1],
      ["2027-01-01T02:00:00+02:00", baseMs + 1000],
      ["2027-01-01T00:00:00.5Z", baseMs + 500],
      ["2027-01-01T00:00:00.123456Z", baseMs + 123],
      ["2026-12-31T23:55:00.000Z", baseMs],
      ["2027-01-01", baseMs + 1],
      ["not-a-date", baseMs],
      ["", baseMs],
    ] as Array<[string, number]>) {
      r("isProviderWorkspaceSnapshotCurrent", [{ checkedAt }, nowMs]);
    }
    for (const config of [
      null,
      { environment: { platform: { machine: "linux" } } },
      { environment: { platform: { machine: "linux" } }, settings: {} },
      { environment: { platform: { machine: "linux" } }, settings: { environmentIcon: "desktop" } },
      { environment: { platform: { machine: "cloud" } }, settings: { environmentIcon: null } },
      { environment: { platform: { machine: "mac-mini" } }, settings: { environmentIcon: "" } },
      { environment: { platform: {} } },
      { environment: { platform: { machine: "mac-studio" } }, settings: { environmentIcon: "laptop", other: 1 }, extra: true },
    ]) r("resolveEnvironmentMachineKind", [config]);
    for (const file of [
      {}, { canvas: "#fff" }, { accent: "#000" }, { canvas: "#fff", accent: "#000" },
      { colors: {} }, { colors: { a: "#fff" } }, { colors: { a: "#fff" }, canvas: "#fff" },
      { colors: { a: "#fff", b: "#000" } }, { variants: { light: { a: "#fff" } } },
      { canvas: null, accent: null },
    ]) r("environmentThemeFileHasColors", [file]);
    const previousProviders = [
      prov("a", { usageLimits: { checkedAt: "2027-01-01T00:00:00.000Z" }, versionAdvisory: { checkedAt: "2027-01-01T00:00:00.000Z" } }),
      prov("b", { models: [{ id: "m1" }] }),
      prov("c"),
    ];
    const nextProviders = [
      prov("a", { usageLimits: { checkedAt: "2027-01-02T00:00:00.000Z" }, versionAdvisory: { checkedAt: "2027-01-01T00:00:00.000Z" } }),
      prov("b", { models: [{ id: "m1" }] }),
      prov("c"),
    ];
    for (const [prev, next] of [
      [[], []],
      [previousProviders, previousProviders],
      [previousProviders, nextProviders],
      [[prov("a")], [prov("b")]],
      [[prov("a")], [prov("a"), prov("b")]],
      [previousProviders, [previousProviders[0], prov("b", { models: [{ id: "m1" }] })]],
      [[prov("a", { checkedAt: "t0", usageLimits: { checkedAt: "u0" }, versionAdvisory: { checkedAt: "v0" } })], [prov("a", { checkedAt: "t1", usageLimits: { checkedAt: "u1" }, versionAdvisory: { checkedAt: "v1" } })]],
      [[prov("a", { checkedAt: "t0" }), prov("a", { checkedAt: "t1" })], [prov("a", { checkedAt: "t2" }), prov("a", { checkedAt: "t3" })]],
      [[prov("a", { checkedAt: "t0", versionAdvisory: { checkedAt: "v0" } })], [prov("a", { checkedAt: "t0", versionAdvisory: { checkedAt: "v1" } })]],
    ] as Array<[unknown[], unknown[]]>) r("serverProviderCheckStamps", [prev, next]);
    const stamps = [
      [{ instanceId: "a", checkedAt: "2027-01-02T00:00:00.000Z" }],
      [{ instanceId: "a", checkedAt: "2027-01-02T00:00:00.000Z", usageLimitsCheckedAt: "2027-01-03T00:00:00.000Z" }],
      [{ instanceId: "a", versionAdvisoryCheckedAt: "2027-01-04T00:00:00.000Z" }],
      [{ instanceId: "a", checkedAt: "2027-01-01T00:00:00.000Z" }],
      [{ instanceId: "a", usageLimitsCheckedAt: "2027-01-01T00:00:00.000Z" }],
      [{ instanceId: "b", checkedAt: "2027-01-02T00:00:00.000Z" }],
      [{ instanceId: "z", checkedAt: "2027-01-02T00:00:00.000Z" }],
      [{ instanceId: "a", checkedAt: "2027-01-02T00:00:00.000Z" }, { instanceId: "a", checkedAt: "2027-01-05T00:00:00.000Z" }],
      [{ instanceId: "a", usageLimitsCheckedAt: "2027-01-03T00:00:00.000Z", versionAdvisoryCheckedAt: "2027-01-04T00:00:00.000Z" }],
    ];
    for (const prev of [[], previousProviders, [prov("b", { usageLimits: null })], [prov("a")]]) {
      for (const stampList of [[], ...stamps]) r("applyServerProviderCheckStamps", [prev, stampList]);
    }
    const prevForDeltas = [
      prov("a", { models: [{ id: "m1" }], slashCommands: [{ name: "s1" }], skills: [{ name: "k1" }], other: 1 }),
      prov("b", { models: [{ id: "m2" }], slashCommands: [], skills: [] }),
      prov("c", { models: [{ id: "m3" }] }),
    ];
    for (const next of [
      [],
      prevForDeltas,
      [prov("a", { models: [{ id: "m1" }], slashCommands: [{ name: "s1" }], skills: [{ name: "k1" }], other: 1 })],
      [prov("a", { models: [{ id: "m1x" }], slashCommands: [{ name: "s1" }], skills: [{ name: "k1" }], other: 2 })],
      [prov("a", { models: [{ id: "m1" }], slashCommands: [{ name: "s2" }], skills: [{ name: "k1" }] })],
      [prov("a", { models: [{ id: "m1" }], slashCommands: [{ name: "s1" }], skills: [{ name: "k2" }] })],
      [prov("d", { models: [], slashCommands: [], skills: [] })],
      [prov("a", { other: 1 })],
      [prov("a", { models: [{ id: "m1" }], slashCommands: [{ name: "s1" }], skills: [{ name: "k1" }], other: 1, extra: true })],
    ]) r("serverProviderDeltas", [prevForDeltas, next]);
    r("serverProviderDeltas", [[], [prov("x", { models: [] })]]);
    r("serverProviderDeltas", [[prov("a", { models: [{ id: "m1", x: 1, y: 2 }] })], [prov("a", { models: [{ y: 2, x: 1, id: "m1" }] })]]);
    const deltasList: Array<Record<string, unknown>> = [
      { instanceId: "a", driver: "codex", models: [{ id: "m1" }], slashCommands: [], skills: [] },
      { instanceId: "b", driver: "codex" },
      { instanceId: "b", driver: "codex", models: [{ id: "m2" }] },
      { instanceId: "b", driver: "codex", models: [{ id: "m2" }], slashCommands: [] },
      { instanceId: "c", driver: "codex", slashCommands: [], skills: [] },
      { instanceId: "d", driver: "codex", models: [], slashCommands: [], skills: [] },
      { instanceId: "a", driver: "codex", models: null, slashCommands: [], skills: [] },
      { instanceId: "b", driver: "codex", models: null, slashCommands: null, skills: null },
    ];
    for (const deltas of [
      [],
      [deltasList[0]],
      [deltasList[1]],
      [deltasList[2]],
      [deltasList[3]],
      [deltasList[4]],
      [deltasList[5]],
      [deltasList[6]],
      [deltasList[7]],
      deltasList,
      [{ instanceId: "z", driver: "x", models: [], slashCommands: [], skills: [], extra: 1 }],
    ]) r("applyServerProviderDeltas", [prevForDeltas, deltas]);
    r("applyServerProviderDeltas", [[], [{ instanceId: "a", driver: "x", models: [{ id: "m" }], slashCommands: [], skills: [] }]]);
    const prevSources = [
      src("s1", "2027-01-01T00:00:00.000Z", [acct("a1", "2027-01-01T00:00:00.000Z"), acct("a2", "2027-01-01T00:00:00.000Z")]),
      src("s2", "2027-01-01T00:00:00.000Z", [acct("b1", "2027-01-01T00:00:00.000Z")]),
      src("s3", "2027-01-01T00:00:00.000Z", [acct("dup", "2027-01-01T00:00:00.000Z"), acct("dup", "2027-01-01T00:00:00.000Z")]),
    ];
    for (const next of [
      [],
      prevSources,
      [src("s1", "2027-01-02T00:00:00.000Z", [acct("a1", "2027-01-01T00:00:00.000Z"), acct("a2", "2027-01-01T00:00:00.000Z")]), prevSources[1], prevSources[2]],
      [src("s1", "2027-01-01T00:00:00.000Z", [acct("a1", "2027-01-02T00:00:00.000Z"), acct("a2", "2027-01-01T00:00:00.000Z")]), prevSources[1], prevSources[2]],
      [src("s1", "2027-01-01T00:00:00.000Z", [acct("a1", "2027-01-01T00:00:00.000Z"), acct("a2", "2027-01-03T00:00:00.000Z")]), prevSources[1], prevSources[2]],
      [src("s1", "2027-01-01T00:00:00.000Z", [acct("a2", "2027-01-02T00:00:00.000Z"), acct("a1", "2027-01-01T00:00:00.000Z")]), prevSources[1], prevSources[2]],
      [src("s1", "2027-01-01T00:00:00.000Z", [acct("a1", "2027-01-02T00:00:00.000Z")]), prevSources[1], prevSources[2]],
      [src("s1", "2027-01-01T00:00:00.000Z", []), prevSources[1], prevSources[2]],
      [src("s3", "2027-01-01T00:00:00.000Z", [acct("dup", "2027-01-02T00:00:00.000Z"), acct("dup", "2027-01-02T00:00:00.000Z")]), prevSources[1], prevSources[2]],
      [src("s2", "2027-01-01T00:00:00.000Z", [acct("b1", "2027-01-02T00:00:00.000Z")]), prevSources[0], prevSources[2]],
      [src("s2", "2027-01-01T00:00:00.000Z", [acct(" ", "2027-01-02T00:00:00.000Z")]), prevSources[0], prevSources[2]],
      [src("s2", "2027-01-01T00:00:00.000Z", [acct("", "2027-01-02T00:00:00.000Z")]), prevSources[0], prevSources[2]],
      [prevSources[0], src("s2", "2027-01-02T00:00:00.000Z", [acct("b1", "2027-01-02T00:00:00.000Z")]), prevSources[2]],
      [prevSources[0], prevSources[1], src("s3", "2027-01-01T00:00:00.000Z", [acct("dup", "2027-01-02T00:00:00.000Z")])],
      [src("s9", "2027-01-02T00:00:00.000Z", [acct("x", "2027-01-02T00:00:00.000Z")]), prevSources[1], prevSources[2]],
    ]) r("usageLimitSourceCheckStamps", [prevSources, next]);
    const sourceStamps = [
      [{ id: "s1", checkedAt: "2027-01-02T00:00:00.000Z" }],
      [{ id: "s1", accounts: [{ index: 0, id: "a1", checkedAt: "2027-01-03T00:00:00.000Z" }] }],
      [{ id: "s1", accounts: [{ index: 0, id: "a2", checkedAt: "2027-01-03T00:00:00.000Z" }] }],
      [{ id: "s1", accounts: [{ index: 0, id: "unknown", checkedAt: "2027-01-03T00:00:00.000Z" }] }],
      [{ id: "s1", accounts: [{ index: 0, id: "a1", checkedAt: "2027-01-01T00:00:00.000Z" }] }],
      [{ id: "s1", checkedAt: "2027-01-02T00:00:00.000Z", accounts: [{ index: 0, id: "a1", checkedAt: "2027-01-03T00:00:00.000Z" }, { index: 1, id: "a2", checkedAt: "2027-01-04T00:00:00.000Z" }] }],
      [{ id: "s1", accounts: [] }],
      [{ id: "s1", accounts: [{ index: 0, id: "dup", checkedAt: "2027-01-03T00:00:00.000Z" }] }],
      [{ id: "s3", accounts: [{ index: 0, id: "dup", checkedAt: "2027-01-03T00:00:00.000Z" }] }],
      [{ id: "s2", checkedAt: "2027-01-02T00:00:00.000Z" }, { id: "s2", checkedAt: "2027-01-05T00:00:00.000Z" }],
      [{ id: "s9", checkedAt: "2027-01-02T00:00:00.000Z" }],
      [{ id: "s1", checkedAt: "2027-01-01T00:00:00.000Z" }],
    ];
    for (const prev of [[], prevSources, [src("s1", "2027-01-01T00:00:00.000Z", [acct("a1", "2027-01-01T00:00:00.000Z")])]]) {
      for (const stampList of [[], ...sourceStamps]) r("applyUsageLimitSourceCheckStamps", [prev, stampList]);
    }
    const configs = [
      { providers: [], extra: 1 },
      { providers: [prov("a", { usageLimits: { checkedAt: "u1" }, versionAdvisory: { checkedAt: "v1" } }), prov("b")], serverTime: "2027-01-01T00:00:00.000Z", lastEventLoopStall: 5, settings: {} },
      { providers: [prov("a")], serverTime: null },
      { providers: [prov("a")], lastEventLoopStall: 0, environmentThemes: [], usageLimitSources: [], hostPressure: {} },
    ];
    for (const config of configs) r("serverConfigSnapshotUnchangedEvent", [config]);
    for (const [cached, event] of [
      [
        { providers: [prov("a")], settings: {}, environmentThemes: [], usageLimitSources: [], hostPressure: {}, serverTime: "t0", lastEventLoopStall: 1, other: 2 },
        { version: 1, type: "snapshotUnchanged", providerCheckStamps: [{ instanceId: "a", checkedAt: "t1" }], serverTime: "t1", lastEventLoopStall: 2 },
      ],
      [
        { providers: [prov("a")], settings: {}, environmentThemes: [], usageLimitSources: [], hostPressure: {}, serverTime: "t0", lastEventLoopStall: 1 },
        { version: 1, type: "snapshotUnchanged" },
      ],
      [
        { providers: [prov("a", { usageLimits: { checkedAt: "u0" } })], settings: {} },
        { version: 1, type: "snapshotUnchanged", providerCheckStamps: [] },
      ],
      [
        { providers: [prov("a")], settings: {}, environmentThemes: [], usageLimitSources: [], hostPressure: {} },
        { version: 1, type: "snapshotUnchanged", providerCheckStamps: [{ instanceId: "a", checkedAt: "t2" }], serverTime: "t2" },
      ],
      [
        { providers: [], settings: {}, environmentThemes: [] },
        { version: 1, type: "snapshotUnchanged", lastEventLoopStall: 7 },
      ],
    ] as Array<[Record<string, unknown>, Record<string, unknown>]>) r("expandSnapshotUnchangedConfig", [cached, event]);
    for (const section of ["update-refused-old-service-launcher", "x", ""]) r("updatingTroubleshootingUrl", [section]);
    const descriptorsA = [{ id: "x", choices: [{ value: "a" }] }, { id: "y", choices: [] }];
    const descriptorsB = [{ id: "z" }];
    const descriptorsC = [{ id: "w" }];
    const model = (id: string, descriptors?: unknown[], extra: Record<string, unknown> = {}) => ({
      id,
      ...(descriptors === undefined ? {} : { capabilities: { optionDescriptors: descriptors, extraCap: true, ...extra } }),
    });
    const providerWithModels = (instanceId: string, models: unknown[], extra: Record<string, unknown> = {}) => ({ instanceId, driver: "codex", models, ...extra });
    for (const providers of [
      [],
      [providerWithModels("a", [model("m1")])],
      [providerWithModels("a", [model("m1", []), model("m2")])],
      [providerWithModels("a", [model("m1", descriptorsA), model("m2", descriptorsA)])],
      [providerWithModels("a", [model("m1", descriptorsA), model("m2", descriptorsA), model("m3", descriptorsB)])],
      [providerWithModels("a", [model("m1", descriptorsA), model("m2", descriptorsA)]), providerWithModels("b", [model("m3", descriptorsA), model("m4", descriptorsB), model("m5", descriptorsB)])],
      [
        providerWithModels("a", [model("m1", descriptorsA)], {
          workspaceSnapshots: [{ checkedAt: "t", models: [model("m2", descriptorsA), model("m3", descriptorsB)] }],
        }),
        providerWithModels("b", [model("m4", descriptorsB)]),
      ],
      [
        providerWithModels("a", [model("m1", descriptorsA)], { workspaceSnapshots: [{ checkedAt: "t", models: [model("m2", descriptorsB)] }, { checkedAt: "t2" }] }),
      ],
      [providerWithModels("a", [model("m1", descriptorsC), model("m2", descriptorsC)], { extraProvider: true })],
      [providerWithModels("a", [model("m1", descriptorsA, { other: 1 }), model("m2", descriptorsA)])],
      [{ instanceId: "a", driver: "codex" }],
    ] as Array<Array<Record<string, unknown>>>) {
      r("compactProviderModelCapabilities", [providers]);
    }
    const compacted = M6["server.ts"].compactProviderModelCapabilities([
      providerWithModels("a", [model("m1", descriptorsA), model("m2", descriptorsA)]),
    ]);
    const profiles = compacted.modelCapabilityProfiles;
    for (const [providers, profileMap] of [
      [[], null],
      [[providerWithModels("a", [model("m1")])], undefined],
      [[providerWithModels("a", [model("m1")])], profiles],
      [compacted.providers, profiles],
      [compacted.providers, { ...profiles, extra: descriptorsB }],
      [compacted.providers, { ...profiles, p0: null }],
      [
        [providerWithModels("a", [model("m1", undefined, { optionProfileId: "p0" }), model("m2", undefined, { optionProfileId: "missing" })]), providerWithModels("b", [model("m3", descriptorsB)], { workspaceSnapshots: [{ checkedAt: "t", models: [model("m4", undefined, { optionProfileId: "p0" })] }] })],
        profiles,
      ],
      [[providerWithModels("a", [model("m1", undefined, { optionProfileId: "toString" })])], profiles],
    ] as Array<[unknown[], unknown]>) {
      r("expandProviderModelCapabilities", [providers, profileMap]);
    }
  }

  // --- settingsSecretValue ---
  {
    const r = (fn: string, args: unknown[]) => record6("settingsSecretValue", fn, args);
    const ref = (provider: string, reference: string, extra: Record<string, unknown> = {}) => ({ provider, reference, ...extra });
    for (const value of [
      ref("personal", "x"),
      ref("personal", "x", { extra: 1 }),
      ref(" personal ", "x"),
      ref("personal", " x "),
      ref("personal", "a\nb"),
      ref("personal", "a\rb"),
      ref("", "x"),
      ref("-bad", "x"),
      ref("personal", ""),
      ref("personal", " "),
      ref("personal", "\t"),
      ref("personal", "a\tb"),
      ref("personal", "x".repeat(1024)),
      ref("personal", "x".repeat(1025)),
      ref("a".repeat(64), "x"),
      ref("a".repeat(65), "x"),
      ref("1Pass", "a b"),
      { provider: "personal" },
      { reference: "x" },
      { provider: "personal", reference: 5 },
      { provider: 5, reference: "x" },
      null, "str", 5, true, [], [ref("personal", "x")],
    ]) r("isSecretReference", [value]);
    for (const value of [
      null, "str", 5, true, [], {},
      ref("personal", "x"),
      ref("personal", "x", { extra: 1 }),
      { nested: ref("personal", "x") },
      { a: { b: { c: ref("personal", "x") } } },
      { list: [1, "x", ref("personal", "x")] },
      { list: [1, "x", { provider: "personal" }] },
      { provider: "personal", reference: "x", deep: { more: true } },
      { "": ref("personal", "x") },
    ]) r("containsSecretReference", [value]);
    for (const value of ["literal", "", "a b", "x".repeat(10), null, ref("personal", "x"), 5, true, [], {}]) {
      r("settingsSecretLiteral", [value]);
    }
    for (const [settings, slots] of [
      [{}, [{ field: "a", value: "v1" }]],
      [{ a: "old", b: 2 }, [{ field: "a", value: "new" }]],
      [{ a: "old", b: 2 }, [{ field: "c", value: "new" }]],
      [{ secrets: { one: "1", two: "2" }, other: true }, [{ field: "secrets", key: "one", value: "x" }]],
      [{ secrets: { one: "1" } }, [{ field: "secrets", key: "two", value: "y" }]],
      [{}, [{ field: "secrets", key: "k", value: "v" }]],
      [{}, [{ field: "a", value: "v1" }, { field: "b", value: "v2" }]],
      [{}, [{ field: "s", key: "a", value: "1" }, { field: "s", key: "b", value: "2" }]],
      [{ s: { a: "0", b: "0" } }, [{ field: "s", key: "b", value: "1" }, { field: "s", key: "c", value: "2" }]],
      [{ a: 1 }, [{ field: "a", key: "k", value: "v" }]],
      [{ a: "x" }, [{ field: "a", key: null, value: "y" }]],
      [{ a: { k: "1" } }, [{ field: "a", key: "k", value: "2" }]],
    ] as Array<[Record<string, unknown>, Array<Record<string, unknown>>]>) {
      r("withSettingsSecrets", [settings, slots]);
    }
  }

  // --- readAloud ---
  {
    const r = (fn: string, args: unknown[]) => record6("readAloud", fn, args);
    const catalog = (fallback: boolean, models: unknown[]) => ({ defaultModel: "", apiKeyProvider: null, supportsModelSelection: false, supportsVoiceSelection: false, speedAppliedByProvider: fallback, models });
    for (const [cat, model] of [
      [catalog(false, []), "m1"],
      [catalog(true, []), "m1"],
      [catalog(false, [{ id: "m1", speedAppliedByProvider: true }]), "m1"],
      [catalog(true, [{ id: "m1", speedAppliedByProvider: false }]), "m1"],
      [catalog(true, [{ id: "m1" }]), "m1"],
      [catalog(false, [{ id: "m1" }]), "m1"],
      [catalog(false, [{ id: "m1", speedAppliedByProvider: null }]), "m1"],
      [catalog(true, [{ id: "m2", speedAppliedByProvider: false }]), "m1"],
      [catalog(false, [{ id: "m1", speedAppliedByProvider: true }, { id: "m2", speedAppliedByProvider: false }]), "m2"],
      [catalog(true, [{ id: "m1", speedAppliedByProvider: true }, { id: "m1", speedAppliedByProvider: false }]), "m1"],
    ] as Array<[unknown, string]>) r("speechSpeedAppliedByProvider", [cat, model]);
  }

  // --- browserProfile ---
  {
    const r = (fn: string, args: unknown[]) => record6("browserProfile", fn, args);
    const profiles = [
      { id: "default", name: "Default", kind: "persistent" },
      { id: "incognito", name: "Incognito", kind: "incognito" },
      { id: "work", name: "Work", kind: "persistent", extra: 1 },
    ];
    for (const [list, id] of [
      [profiles, "default"], [profiles, "work"], [profiles, "nope"], [profiles, undefined], [profiles, null],
      [[], "default"],
      [[{ id: "dup", name: "A", kind: "persistent" }, { id: "dup", name: "B", kind: "persistent" }], "dup"],
    ] as Array<[unknown[], unknown]>) r("findBrowserProfile", [list, id]);
    for (const id of ["default", "incognito", "Default", "custom", "", "default ", "persistent"]) r("isBuiltInBrowserProfileId", [id]);
    for (const userProfiles of [
      [],
      [{ id: "work", name: "Work", kind: "persistent" }],
      [{ id: "work", name: "Work", kind: "incognito" }],
      [{ id: "default", name: "Mine", kind: "persistent" }],
      [{ id: "incognito", name: "Mine", kind: "persistent" }],
      [{ id: "work", name: "Work", kind: "persistent" }, { id: "work", name: "Work 2", kind: "persistent" }],
      [{ id: "work", name: "Work", kind: "persistent", extra: true }, { id: "play", name: "Play", kind: "incognito", extra: 2 }],
      [{ id: "a", name: "A" }],
    ]) r("resolveBrowserProfiles", [userProfiles]);
  }

  // --- acpRegistry ---
  {
    const r = (fn: string, args: unknown[]) => record6("acpRegistry", fn, args);
    for (const agentId of [
      "claude-code", "a", "1agent", "a_b.c-d", "A", "-a", "_a", "a/b", "a b", "", null, undefined,
      "agent.with.dots", "agent--dash", "z9", "a".repeat(100),
    ]) r("officialAcpRegistryIconUrlForAgentId", [agentId]);
    for (const icon of [
      "https://cdn.agentclientprotocol.com/registry/v1/latest/foo.svg",
      "https://CDN.AgentClientProtocol.com/registry/v1/latest/Foo.SVG",
      "https://cdn.agentclientprotocol.com:443/registry/v1/latest/foo.svg",
      "https://cdn.agentclientprotocol.com/registry/v1/latest/foo.svg?x=1",
      "https://cdn.agentclientprotocol.com/registry/v1/latest/foo.svg#frag",
      "https://cdn.agentclientprotocol.com/",
      "https://cdn.agentclientprotocol.com",
      "http://cdn.agentclientprotocol.com/registry/v1/latest/foo.svg",
      "https://example.com/registry/v1/latest/foo.svg",
      "https://cdn.agentclientprotocol.com:8443/foo.svg",
      "https://user@cdn.agentclientprotocol.com/foo.svg",
      "https://user:pass@cdn.agentclientprotocol.com/foo.svg",
      "not a url", "", null, undefined, "https://cdn.agentclientprotocol.com/a/../b",
      " https://cdn.agentclientprotocol.com/x ",
    ]) r("resolveOfficialAcpRegistryIconUrl", [icon]);
  }

  // --- orchestratorMcp ---
  {
    const r = (fn: string, args: unknown[]) => record6("orchestratorMcp", fn, args);
    for (const id of ["thread:abc", "t1", "", "caf\u00e9", "a:b:c"]) r("threadMoveMessageId", [id]);
    for (const message of [
      { id: "thread:import:abc:continue", linkedSender: { environmentId: "e" } },
      { id: "thread:import:abc:continue", linkedSender: null },
      { id: "thread:import:abc:continue" },
      { id: "thread:import:ABC:continue", linkedSender: {} },
      { id: "thread:import::continue", linkedSender: {} },
      { id: "thread:import:0:continue", linkedSender: {} },
      { id: "thread:import:abc:continue ", linkedSender: {} },
      { id: "thread:import:abc", linkedSender: {} },
      { id: "thread:import:g:continue", linkedSender: {} },
      { id: "thread:import:abc:continue:extra", linkedSender: {} },
      { id: "xthread:import:abc:continue", linkedSender: {} },
      { id: "thread:import:0123456789abcdef:continue", linkedSender: {} },
    ]) r("isThreadMoveMessage", [message]);
    for (const [threadId, requestIds] of [
      ["t1", []], ["t1", ["r1"]], ["t1", ["r1", "r2"]], ["t1", ["r1", "r2", "r3"]], ["", ["a", "b"]], ["caf\u00e9", ["q"]],
    ]) r("orchestratorMcpQuestionBlocksSend", [threadId, requestIds]);
    for (const input of [
      { threadId: "t1", parentThreadId: "p1", callerIsParent: true },
      { threadId: "t1", parentThreadId: null, callerIsParent: true },
      { threadId: "t1", parentThreadId: "p1", callerIsParent: false },
      { threadId: "t1", parentThreadId: null, callerIsParent: false },
      { threadId: "t1", parentThreadId: "", callerIsParent: false },
      { threadId: "caf\u00e9", parentThreadId: "p\u00e9", callerIsParent: false },
    ]) r("orchestratorMcpReadOnlySubagentSend", [input]);
    for (const thread of [
      { lineage: { relationshipToParent: "subagent" }, creationSource: "provider" },
      { lineage: { relationshipToParent: "subagent" }, creationSource: "user" },
      { lineage: { relationshipToParent: "subagent" } },
      { lineage: { relationshipToParent: "fork" }, creationSource: "provider" },
      { lineage: {}, creationSource: "provider" },
    ]) r("orchestratorMcpThreadReadOnly", [thread]);
    for (const arg of [
      { handoff: { state: "departed", environmentId: "e1", label: "Env", threadId: "t1", extra: 1 } },
      { handoff: { state: "departed", environmentId: "e1", label: "", threadId: "t1" } },
      { handoff: { state: "arrived", environmentId: "e1", label: "Env", threadId: "t1" } },
      { handoff: { environmentId: "e1", label: "Env", threadId: "t1" } },
      { handoff: null },
      { handoff: undefined },
      {},
    ]) r("orchestratorMcpThreadMovedTo", [arg]);
    for (const [delivery, promote] of [
      ["queued", { environmentId: "e1", threadId: "t1", queuedRunId: "q1" }],
      ["queued", { threadId: "t1", queuedRunId: "q1" }],
      ["queued", { threadId: "t1", queuedRunId: "q1", environmentId: "e1" }],
      ["queued", { environmentId: "e\"x", threadId: "t\n1", queuedRunId: "q\\1" }],
      ["queued", { environmentId: "caf\u00e9", threadId: "\u{1F600}", queuedRunId: "q" }],
      ["queued", { environmentId: "e1", threadId: "t1", queuedRunId: "q1", extra: true }],
      ["started", { environmentId: "e1", threadId: "t1", queuedRunId: "q1" }],
      ["steered", { threadId: "t1", queuedRunId: "q1" }],
      ["restarted", { threadId: "t1", queuedRunId: "q1" }],
      ["queued ", { threadId: "t1", queuedRunId: "q1" }],
    ] as Array<[string, Record<string, unknown>]>) r("orchestratorMcpQueueSendNext", [delivery, promote]);
    for (const run of [
      { environmentId: "e1", threadId: "t1", runId: "r1" },
      { threadId: "t1", runId: "r1" },
      { threadId: "t\"1", runId: "r\n1", environmentId: "e\\1" },
      { threadId: "caf\u00e9", runId: "\u{1F600}" },
      { environmentId: "e1", threadId: "t1", runId: "r1", extra: 1 },
      { threadId: "t1", runId: "r1", environmentId: null },
    ]) r("orchestratorMcpOutsideLaunchNext", [run]);
  }

  // --- worktreeSetup ---
  {
    const r = (fn: string, args: unknown[]) => record6("worktreeSetup", fn, args);
    for (const id of ["check-project", "fetch", "checkout", "submodules", "setup-script", "agent", "x", ""]) {
      r("pendingWorktreeSetupStage", [id]);
      r("worktreeSetupStageLabel", [id]);
    }
  }

  writeJson("pure_functions_slice6.json", pure6Modules);
  const slice6CaseCount = Object.values(pure6Modules).reduce((n, m) => n + m.cases.length, 0);
  console.log(`pure_functions_slice6.json: ${Object.keys(pure6Modules).length} modules, ${slice6CaseCount} cases`);
}
