#!/usr/bin/env node
import {
  ensureContractsDeps,
  findMatching,
  loadContractsModule,
  loadSchema,
  readText,
  sha256,
  sourceProvenance,
  splitTopLevel,
  stripComments,
  tryJsonSchema,
  writeGolden,
  canonicalizeJson,
} from "./lib/common.mjs";
import {
  STRIPPED_REASON,
  STRIPPED_RPC_METHODS,
  STRIPPED_STATUS,
  telemetryStrippingBlock,
} from "./lib/telemetry-strip.mjs";

const RPC_SOURCE = "packages/contracts/src/rpc.ts";
const ORCH_SOURCE = "packages/contracts/src/orchestrationV2.ts";

const IDENT_RE = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/;

function parseStringMap(source, marker) {
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`Could not find ${marker}`);
  const open = source.indexOf("{", start);
  const close = findMatching(source, open, "{", "}");
  const inner = stripComments(source.slice(open + 1, close));
  const out = {};
  for (const part of splitTopLevel(inner)) {
    const match = part.match(/^([A-Za-z_$][\w$]*)\s*:\s*"((?:[^"\\]|\\.)*)"$/);
    if (!match) throw new Error(`Unparsed entry in ${marker}: ${part.slice(0, 80)}`);
    out[match[1]] = JSON.parse(`"${match[2]}"`);
  }
  return out;
}

function parseRpcCalls(source) {
  const clean = stripComments(source);
  const calls = [];
  let index = 0;
  while ((index = clean.indexOf("Rpc.make(", index)) !== -1) {
    const open = clean.indexOf("(", index);
    const close = findMatching(clean, open, "(", ")");
    const args = splitTopLevel(clean.slice(open + 1, close));
    const before = clean.slice(Math.max(0, index - 160), index);
    const nameMatch = before.match(/const\s+([A-Za-z0-9_$]+)\s*=\s*$/);
    const rpcVar = nameMatch ? nameMatch[1] : null;
    const methodExpr = args[0].replace(/\s+/g, " ").trim();
    const options = {};
    if (args[1]?.trim().startsWith("{")) {
      const inner = args[1].trim().slice(1, -1);
      for (const part of splitTopLevel(inner)) {
        const match = part.match(/^([A-Za-z_$][\w$]*)\s*:\s*([\s\S]*)$/);
        if (!match) continue;
        options[match[1]] = match[2].replace(/\s+/g, " ").trim();
      }
    }
    calls.push({ rpcVar, methodExpr, options });
    index = close;
  }
  return calls;
}

function parseOrchestrationRpcSchemas(source) {
  const marker = "export const OrchestrationV2RpcSchemas = {";
  const start = source.indexOf(marker);
  if (start === -1) throw new Error("OrchestrationV2RpcSchemas not found");
  const open = source.indexOf("{", start);
  const close = findMatching(source, open, "{", "}");
  const inner = stripComments(source.slice(open + 1, close));
  const out = {};
  for (const part of splitTopLevel(inner)) {
    const match = part.match(/^([A-Za-z_$][\w$]*)\s*:\s*\{([\s\S]*)\}$/);
    if (!match) continue;
    const fields = {};
    for (const field of splitTopLevel(match[2])) {
      const fm = field.match(/^([A-Za-z_$][\w$]*)\s*:\s*([\s\S]*)$/);
      if (fm) fields[fm[1]] = fm[2].replace(/\s+/g, " ").trim();
    }
    out[match[1]] = fields;
  }
  return out;
}

function refEntry(sourceExpr, schema, Schema) {
  const fingerprint = tryJsonSchema(schema, Schema);
  const ref = sourceExpr ? sourceExpr.replace(/\s+/g, " ").trim() : "Schema.Void";
  const inline = sourceExpr !== undefined && !IDENT_RE.test(ref);
  return {
    ref,
    ...(inline ? { inline: true } : {}),
    ...(fingerprint.ok
      ? { jsonSchemaSha256: fingerprint.sha256, jsonSchemaBytes: fingerprint.bytes }
      : { jsonSchemaError: fingerprint.error }),
  };
}

async function main() {
  ensureContractsDeps();
  const Schema = await loadSchema();
  const rpcSource = readText(RPC_SOURCE);
  const orchSource = readText(ORCH_SOURCE);

  const wsMethods = parseStringMap(rpcSource, "export const WS_METHODS = {");
  const orchMethods = parseStringMap(orchSource, "export const ORCHESTRATION_V2_WS_METHODS = {");
  const rpcCalls = parseRpcCalls(rpcSource);
  const orchRpcSchemas = parseOrchestrationRpcSchemas(orchSource);

  const rpcModule = await loadContractsModule(RPC_SOURCE);
  const orchModule = await loadContractsModule(ORCH_SOURCE);
  const group = rpcModule.WsRpcGroup;
  if (!group?.requests) throw new Error("WsRpcGroup.requests not available");

  const byMethod = new Map();
  for (const call of rpcCalls) {
    let key = null;
    let table = null;
    let m = call.methodExpr.match(/^WS_METHODS\.([A-Za-z_$][\w$]*)$/);
    if (m) {
      key = m[1];
      table = wsMethods;
    } else {
      m = call.methodExpr.match(/^ORCHESTRATION_V2_WS_METHODS\.([A-Za-z_$][\w$]*)$/);
      if (m) {
        key = m[1];
        table = orchMethods;
      }
    }
    if (!key || !table) throw new Error(`Unrecognized Rpc.make method expression: ${call.methodExpr}`);
    if (!(key in table)) throw new Error(`Unknown method key ${key} in ${call.methodExpr}`);
    const method = table[key];
    if (byMethod.has(method)) throw new Error(`Duplicate Rpc.make for ${method}`);
    byMethod.set(method, { ...call, key, method });
  }

  const entriesFor = (table, sourceName) =>
    Object.entries(table).map(([key, method]) => {
      const call = byMethod.get(method);
      if (!call) throw new Error(`No Rpc.make call found for ${sourceName}.${key} (${method})`);
      const rpc = group.requests.get(method);
      if (!rpc) throw new Error(`Method ${method} is missing from WsRpcGroup`);
      const entry = {
        key,
        method,
        rpc: call.rpcVar,
        stream: call.options.stream === "true",
        payload: refEntry(call.options.payload, rpc.payloadSchema, Schema),
        success: refEntry(call.options.success, rpc.successSchema, Schema),
        error: refEntry(call.options.error, rpc.errorSchema, Schema),
      };
      if (method in STRIPPED_RPC_METHODS) {
        entry.status = STRIPPED_STATUS;
        entry.strippedReason = STRIPPED_RPC_METHODS[method] ?? STRIPPED_REASON;
      }
      return entry;
    });

  const wsEntries = entriesFor(wsMethods, "WS_METHODS");
  const orchEntries = entriesFor(orchMethods, "ORCHESTRATION_V2_WS_METHODS");
  const allEntries = [...wsEntries, ...orchEntries];
  const strippedEntries = allEntries.filter((e) => e.status === STRIPPED_STATUS);
  const missingStrippedMethods = Object.keys(STRIPPED_RPC_METHODS).filter(
    (method) => !allEntries.some((e) => e.method === method),
  );
  if (missingStrippedMethods.length > 0) {
    throw new Error(`Stripped RPC methods not found in tables: ${missingStrippedMethods.join(", ")}`);
  }

  const schemaTable = Object.entries(orchRpcSchemas).map(([key, fields]) => ({
    key,
    method: orchMethods[key] ?? null,
    inputRef: fields.input ?? null,
    outputRef: fields.output ?? null,
  }));

  const groupKeys = [...group.requests.keys()];
  const tableMethods = new Set([...Object.values(wsMethods), ...Object.values(orchMethods)]);
  const unregistered = [...tableMethods].filter((m) => !groupKeys.includes(m));
  const extraInGroup = groupKeys.filter((m) => !tableMethods.has(m));
  if (unregistered.length || extraInGroup.length) {
    throw new Error(
      `Method table mismatch: unregistered=${JSON.stringify(unregistered)} extra=${JSON.stringify(extraInGroup)}`,
    );
  }

  const golden = {
    schemaVersion: 1,
    provenance: {
      ...sourceProvenance(),
      sources: {
        [RPC_SOURCE]: sha256(rpcSource),
        [ORCH_SOURCE]: sha256(orchSource),
      },
    },
    counts: {
      wsMethods: wsEntries.length,
      orchestrationV2Methods: orchEntries.length,
      rpcGroupRequests: groupKeys.length,
      streamingRpcCount: allEntries.filter((e) => e.stream).length,
      orchestrationV2RpcSchemaEntries: schemaTable.length,
      strippedMethods: strippedEntries.length,
      parityMethods: allEntries.length - strippedEntries.length,
    },
    telemetryStripping: telemetryStrippingBlock({
      compact: true,
      strippedMethodEntries: strippedEntries.map((e) => e.method),
      note: "Methods with status=stripped are telemetry/agent-feedback RPCs excluded from parity. Methods whose payload/success/error reference mixed schemas (e.g. server.getConfig -> ServerConfig, subscribeServerConfig) stay in parity; see schema-catalog.json strippedFields for telemetry fields inside those schemas.",
    }),
    notes: [
      "Methods are listed in declaration order of WS_METHODS / ORCHESTRATION_V2_WS_METHODS.",
      "payload/success/error.ref is the exact schema expression from rpc.ts (or 'Schema.Void' when Rpc.make omitted it).",
      "inline=true means the expression is not a bare identifier; Blood must mirror its shape.",
      "jsonSchemaSha256 is sha256 of canonical JSON (sorted keys, no whitespace) of Schema.toJsonSchemaDocument(schema) at the source commit.",
      "orchestrationV2RpcSchemas records the named input/output schemas from OrchestrationV2RpcSchemas in orchestrationV2.ts.",
      "Methods with status=stripped are telemetry/agent-feedback RPCs excluded from parity per the telemetry hard rule.",
    ],
    wsMethods: {
      source: RPC_SOURCE,
      table: "WS_METHODS",
      entries: wsEntries,
    },
    orchestrationV2Methods: {
      sources: [ORCH_SOURCE, RPC_SOURCE],
      table: "ORCHESTRATION_V2_WS_METHODS",
      entries: orchEntries,
      rpcSchemas: schemaTable,
    },
  };

  const result = writeGolden("L1-contracts/ws-methods.json", golden);
  console.log(
    `wrote L1-contracts/ws-methods.json (${result.bytes} bytes, sha256 ${result.sha256.slice(0, 12)}): ` +
      `${wsEntries.length} WS_METHODS + ${orchEntries.length} ORCHESTRATION_V2_WS_METHODS = ${groupKeys.length} RPCs ` +
      `(${strippedEntries.length} stripped, ${groupKeys.length - strippedEntries.length} parity)`,
  );
}

await main();
