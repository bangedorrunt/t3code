#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  astTag,
  canonicalizeJson,
  ensureContractsDeps,
  fieldNames,
  literalValues,
  loadContractsModule,
  loadSchema,
  readText,
  repoRoot,
  sha256,
  sourceProvenance,
  tryJsonSchema,
  unionMembers,
  writeGolden,
} from "./lib/common.mjs";
import {
  STRIPPED_CONTRACT_SCHEMAS,
  STRIPPED_FIELDS_BY_SCHEMA,
  STRIPPED_REASON,
  STRIPPED_STATUS,
  isStrippedSchema,
  telemetryStrippingBlock,
} from "./lib/telemetry-strip.mjs";

const CONTRACTS_DIR = "packages/contracts/src";

const ORCH_RELATED_FILES = [
  "packages/contracts/src/orchestrationV2.ts",
  "packages/contracts/src/orchestrationV2ShellWire.ts",
  "packages/contracts/src/orchestrationV2IdTable.ts",
  "packages/contracts/src/orchestrationDispatch.ts",
  "packages/contracts/src/orchestrationProject.ts",
  "packages/contracts/src/applicationEvent.ts",
  "packages/contracts/src/providerPolicy.ts",
  "packages/contracts/src/providerInstance.ts",
  "packages/contracts/src/modelSelection.ts",
  "packages/contracts/src/checkpointDiff.ts",
  "packages/contracts/src/baseSchemas.ts",
];

const KEY_JSON_SCHEMAS = [
  "OrchestrationV2Command",
  "OrchestrationV2ThreadLaunchWorkspaceStrategy",
  "OrchestrationV2ThreadLaunchInput",
  "OrchestrationV2Run",
  "OrchestrationV2ConversationMessage",
  "OrchestrationV2ProviderCapabilities",
  "OrchestrationV2AppThread",
  "OrchestrationV2ThreadShell",
  "OrchestrationV2ShellSnapshot",
];

function lineIndex(relPath) {
  const lines = readText(relPath).split("\n");
  const map = new Map();
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^export\s+(?:const|class|function)\s+([A-Za-z_$][\w$]*)/);
    if (m && !map.has(m[1])) map.set(m[1], i + 1);
  }
  return map;
}

function exportNamesFromSource(relPath) {
  const lines = readText(relPath).split("\n");
  const names = new Set();
  for (const line of lines) {
    const m = line.match(/^export\s+(?:const|class|function)\s+([A-Za-z_$][\w$]*)/);
    if (m) names.add(m[1]);
  }
  return names;
}

function buildNameIndex(modules, Schema) {
  const bySchema = new Map();
  const byAst = new Map();
  for (const mod of modules) {
    for (const [name, value] of Object.entries(mod)) {
      let isSchema = false;
      try {
        isSchema = Schema.isSchema(value);
      } catch {
        isSchema = false;
      }
      if (!isSchema) continue;
      if (!bySchema.has(value)) bySchema.set(value, name);
      if (value.ast && !byAst.has(value.ast)) byAst.set(value.ast, name);
    }
  }
  return (schema) => {
    if (!schema) return null;
    return bySchema.get(schema) ?? (schema.ast ? byAst.get(schema.ast) : undefined) ?? null;
  };
}

function describeExport(name, schema, Schema) {
  const tag = astTag(schema);
  const fingerprint = tryJsonSchema(schema, Schema);
  const entry = {
    name,
    tag,
    ...(fingerprint.ok
      ? { jsonSchemaSha256: fingerprint.sha256, jsonSchemaBytes: fingerprint.bytes }
      : { jsonSchemaError: fingerprint.error }),
  };
  const fields = fieldNames(schema);
  if (fields.length > 0) entry.fields = fields;
  if (tag === "Union") {
    const members = unionMembers(schema);
    entry.unionMembers = members.length;
    const variants = [];
    for (const member of members) {
      const fieldsOfMember = member.fields ?? member.ast?.fields ?? {};
      const typeField = fieldsOfMember.type ?? fieldsOfMember.kind;
      if (!typeField) continue;
      const literals = literalValues(typeField.ast ?? typeField);
      if (literals.length > 0) variants.push(...literals);
    }
    if (variants.length > 0) entry.discriminantValues = [...new Set(variants)];
  }
  return entry;
}

function extractInternalCommandTypes(source) {
  const start = source.indexOf("const OrchestrationV2InternalCommand = Schema.Union([");
  if (start === -1) return [];
  const endMarker = source.indexOf("\nconst OrchestrationV2Dispatch", start);
  const end = endMarker === -1 ? source.length : endMarker;
  const block = source.slice(start, end);
  return [...block.matchAll(/type:\s*Schema\.Literal\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]);
}

async function main() {
  ensureContractsDeps();
  const Schema = await loadSchema();
  const srcDir = path.join(repoRoot, CONTRACTS_DIR);
  const files = fs
    .readdirSync(srcDir)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .sort();

  const catalog = [];
  const fileHashes = {};
  const moduleCache = new Map();
  for (const file of files) {
    const relPath = `${CONTRACTS_DIR}/${file}`;
    const source = readText(relPath);
    fileHashes[relPath] = sha256(source);
    const exported = exportNamesFromSource(relPath);
    const lines = lineIndex(relPath);
    let mod;
    try {
      mod = await loadContractsModule(relPath);
    } catch (error) {
      console.warn(`skip ${relPath}: ${error.message}`);
      continue;
    }
    moduleCache.set(relPath, mod);
    for (const [name, value] of Object.entries(mod)) {
      if (!exported.has(name)) continue;
      let isSchema = false;
      try {
        isSchema = Schema.isSchema(value);
      } catch {
        isSchema = false;
      }
      if (!isSchema) continue;
      const entry = describeExport(name, value, Schema);
      const record = {
        name,
        file,
        line: lines.get(name) ?? null,
        ...entry,
      };
      if (isStrippedSchema(name)) {
        record.status = STRIPPED_STATUS;
        record.strippedReason = STRIPPED_REASON;
      } else {
        const strippedFields = (STRIPPED_FIELDS_BY_SCHEMA[name] ?? []).filter((field) =>
          (entry.fields ?? []).includes(field),
        );
        if (strippedFields.length > 0) {
          record.strippedFields = strippedFields;
          record.strippedReason = STRIPPED_REASON;
        }
      }
      catalog.push(record);
    }
  }

  const strippedSchemas = catalog.filter((s) => s.status === STRIPPED_STATUS);
  const mixedSchemas = catalog.filter((s) => s.strippedFields?.length > 0);
  const catalogNames = new Set(catalog.map((s) => s.name));
  const missingStripped = Object.values(STRIPPED_CONTRACT_SCHEMAS)
    .flat()
    .filter((name) => !catalogNames.has(name));
  if (missingStripped.length > 0) {
    throw new Error(`Stripped telemetry schemas missing from catalog: ${missingStripped.join(", ")}`);
  }
  const missingMixed = Object.keys(STRIPPED_FIELDS_BY_SCHEMA).filter(
    (name) => !mixedSchemas.some((s) => s.name === name),
  );
  if (missingMixed.length > 0) {
    throw new Error(`Mixed telemetry schemas missing from catalog: ${missingMixed.join(", ")}`);
  }
  for (const s of mixedSchemas) {
    const expected = STRIPPED_FIELDS_BY_SCHEMA[s.name];
    const missingFields = expected.filter((f) => !(s.fields ?? []).includes(f));
    if (missingFields.length > 0) {
      throw new Error(`Schema ${s.name} missing expected stripped fields: ${missingFields.join(", ")}`);
    }
  }

  const schemaCatalog = {
    schemaVersion: 1,
    provenance: {
      ...sourceProvenance(),
      sources: fileHashes,
    },
    counts: {
      files: files.length,
      exportedSchemas: catalog.length,
      paritySchemas: catalog.length - strippedSchemas.length,
      strippedSchemas: strippedSchemas.length,
      mixedSchemasWithStrippedFields: mixedSchemas.length,
    },
    telemetryStripping: telemetryStrippingBlock({
      compact: true,
      strippedSchemaEntries: strippedSchemas.map((s) => `${s.file}:${s.name}`),
      mixedSchemaFields: Object.fromEntries(mixedSchemas.map((s) => [s.name, s.strippedFields])),
      note: "Schemas with status=stripped are telemetry/agent-feedback contracts excluded from parity. Schemas with strippedFields keep their non-telemetry fields for parity; Blood must ignore/remove those paths (and nested stripped schemas such as ObservabilitySettings) when comparing.",
    }),
    notes: [
      "Every exported Effect Schema value from packages/contracts/src/*.ts (tests excluded), in file/export order.",
      "tag is the Effect Schema AST _tag; fields lists top-level field names; discriminantValues lists literal values of a `type` or `kind` union discriminant.",
      "jsonSchemaSha256 hashes canonical JSON (sorted keys, no whitespace) of Schema.toJsonSchemaDocument(schema).",
      "Telemetry/agent-feedback schemas carry status=stripped (excluded from parity per the telemetry hard rule); mixed schemas list strippedFields.",
    ],
    schemas: catalog,
  };
  const r1 = writeGolden("L1-contracts/schema-catalog.json", schemaCatalog);
  console.log(
    `wrote L1-contracts/schema-catalog.json (${r1.bytes} bytes): ${catalog.length} exported schemas from ${files.length} files ` +
      `(${strippedSchemas.length} stripped, ${mixedSchemas.length} mixed with stripped fields; ${catalog.length - strippedSchemas.length} parity)`,
  );

  const orchModules = [];
  const orchFileHashes = {};
  const orchLineMaps = new Map();
  for (const relPath of ORCH_RELATED_FILES) {
    const source = readText(relPath);
    orchFileHashes[relPath] = sha256(source);
    orchLineMaps.set(relPath, lineIndex(relPath));
    orchModules.push(await loadContractsModule(relPath));
  }
  const nameOf = buildNameIndex(orchModules, Schema);
  const orch = moduleCache.get("packages/contracts/src/orchestrationV2.ts") ?? (await loadContractsModule("packages/contracts/src/orchestrationV2.ts"));
  const orchSource = readText("packages/contracts/src/orchestrationV2.ts");

  const describeVariants = (schema, withPayload) =>
    unionMembers(schema).map((member, index) => {
      const fields = member.fields ?? member.ast?.fields ?? {};
      const types = literalValues((fields.type ?? fields.kind)?.ast ?? fields.type ?? fields.kind);
      const entry = {
        index,
        types,
        fields: Object.keys(fields),
      };
      if (withPayload && fields.payload) {
        entry.payloadRef = nameOf(fields.payload) ?? "inline";
      }
      return entry;
    });

  const commandVariants = describeVariants(orch.OrchestrationV2Command, false);
  const eventVariants = describeVariants(orch.OrchestrationV2DomainEvent, true);
  const jsonEventVariants = describeVariants(orch.OrchestrationV2DomainEventJson, true);
  const commandTypes = commandVariants.flatMap((v) => v.types);
  const eventTypes = eventVariants.flatMap((v) => v.types);
  const jsonEventTypes = jsonEventVariants.flatMap((v) => v.types);

  const projection = orch.OrchestrationV2ThreadProjection;
  const projectionFields = Object.entries(projection.fields ?? {}).map(([name, schema]) => ({
    name,
    schemaRef: nameOf(schema),
    tag: astTag(schema),
  }));

  const projectionSectionNames = [
    "OrchestrationV2AppThread",
    "OrchestrationV2Run",
    "OrchestrationV2RunAttempt",
    "OrchestrationV2ExecutionNode",
    "OrchestrationV2Subagent",
    "OrchestrationV2ProviderSession",
    "OrchestrationV2ProviderThread",
    "OrchestrationV2ProviderTurn",
    "OrchestrationV2RuntimeRequest",
    "OrchestrationV2ConversationMessage",
    "OrchestrationV2PlanArtifact",
    "OrchestrationV2TurnItem",
    "OrchestrationV2CheckpointScope",
    "OrchestrationV2Checkpoint",
    "OrchestrationV2ContextHandoff",
    "OrchestrationV2ContextTransfer",
    "OrchestrationV2ProjectedTurnItem",
    "OrchestrationV2ThreadShell",
    "OrchestrationV2ShellSnapshot",
    "OrchestrationV2ShellStreamItem",
    "OrchestrationV2ThreadStreamItem",
    "OrchestrationV2StoredEvent",
  ];
  const projectionSections = {};
  for (const name of projectionSectionNames) {
    const schema = orch[name];
    if (!schema) {
      projectionSections[name] = { missing: true };
      continue;
    }
    const entry = { tag: astTag(schema), fields: fieldNames(schema) };
    if (astTag(schema) === "Union") {
      const variants = describeVariants(schema, false);
      entry.unionMembers = variants.length;
      entry.variantTypes = variants.flatMap((v) => v.types);
    }
    projectionSections[name] = entry;
  }

  const orchestrationV2Exports = Object.entries(orch)
    .filter(([, value]) => {
      try {
        return Schema.isSchema(value);
      } catch {
        return false;
      }
    })
    .map(([name, value]) => {
      const entry = describeExport(name, value, Schema);
      return {
        name,
        file: "orchestrationV2.ts",
        line: orchLineMaps.get("packages/contracts/src/orchestrationV2.ts")?.get(name) ?? null,
        ...entry,
      };
    });

  const relatedExports = [];
  for (const relPath of ORCH_RELATED_FILES) {
    if (relPath.endsWith("/orchestrationV2.ts")) continue;
    const mod = moduleCache.get(relPath) ?? (await loadContractsModule(relPath));
    const exported = exportNamesFromSource(relPath);
    for (const [name, value] of Object.entries(mod)) {
      if (!exported.has(name)) continue;
      try {
        if (!Schema.isSchema(value)) continue;
      } catch {
        continue;
      }
      relatedExports.push({
        name,
        file: path.basename(relPath),
        line: orchLineMaps.get(relPath)?.get(name) ?? null,
        ...describeExport(name, value, Schema),
      });
    }
  }

  const jsonSchemas = {};
  const jsonSchemaBytes = {};
  for (const name of KEY_JSON_SCHEMAS) {
    const schema = orch[name];
    if (!schema) continue;
    const doc = Schema.toJsonSchemaDocument(schema);
    jsonSchemas[name] = doc;
    jsonSchemaBytes[name] = Buffer.byteLength(canonicalizeJson(doc));
  }
  const rJson = writeGolden("L1-contracts/orchestration-v2-json-schemas.json", {
    schemaVersion: 1,
    provenance: sourceProvenance(),
    notes: [
      "Full draft-2020-12 JSON Schema documents from Effect Schema.toJsonSchemaDocument for key orchestration-v2 schemas.",
      "Larger schemas (OrchestrationV2DomainEvent, OrchestrationV2DomainEventJson, OrchestrationV2ThreadProjection, OrchestrationV2ThreadProjectionJson, OrchestrationV2TurnItem, OrchestrationV2StoredEvent) are catalogued structurally in orchestration-v2-catalog.json instead of duplicated here.",
    ],
    schemas: jsonSchemas,
  });

  const orchestrationCatalog = {
    schemaVersion: 1,
    provenance: {
      ...sourceProvenance(),
      sources: orchFileHashes,
    },
    counts: {
      publicCommands: commandVariants.length,
      publicCommandTypes: commandTypes.length,
      internalCommandTypes: extractInternalCommandTypes(orchSource).length,
      domainEventVariants: eventVariants.length,
      domainEventTypes: eventTypes.length,
      jsonEventTypes: jsonEventTypes.length,
      projectionFields: projectionFields.length,
      orchestrationV2Exports: orchestrationV2Exports.length,
      relatedExports: relatedExports.length,
      keyJsonSchemas: Object.keys(jsonSchemas).length,
    },
    commands: {
      schema: "OrchestrationV2Command",
      variants: commandVariants,
      types: commandTypes,
      internalTypes: extractInternalCommandTypes(orchSource),
      notes: [
        "OrchestrationV2Command is the dispatchCommand payload union (public commands only).",
        "internalTypes are in the non-exported OrchestrationV2InternalCommand union and are rejected by dispatchCommand payload validation.",
      ],
    },
    events: {
      schema: "OrchestrationV2DomainEvent",
      variants: eventVariants,
      types: eventTypes,
      jsonSchema: "OrchestrationV2DomainEventJson",
      jsonTypes: jsonEventTypes,
      notes: [
        "OrchestrationV2DomainEvent is the persisted/domain event union; OrchestrationV2DomainEventJson is the wire JSON codec with identical type names.",
      ],
    },
    projection: {
      schema: "OrchestrationV2ThreadProjection",
      fields: projectionFields,
      sections: projectionSections,
      shell: {
        schema: "OrchestrationV2ShellSnapshot",
        fields: fieldNames(orch.OrchestrationV2ShellSnapshot),
      },
    },
    exports: {
      orchestrationV2: orchestrationV2Exports,
      related: relatedExports,
    },
    jsonSchemas: {
      file: "orchestration-v2-json-schemas.json",
      names: Object.keys(jsonSchemas),
      bytes: jsonSchemaBytes,
    },
  };
  const r2 = writeGolden("L1-contracts/orchestration-v2-catalog.json", orchestrationCatalog);
  console.log(
    `wrote L1-contracts/orchestration-v2-catalog.json (${r2.bytes} bytes): ` +
      `${commandVariants.length} commands (${commandTypes.length} types, ${orchestrationCatalog.counts.internalCommandTypes} internal), ` +
      `${eventVariants.length} event variants (${eventTypes.length} types), ${projectionFields.length} projection fields`,
  );
  console.log(
    `wrote L1-contracts/orchestration-v2-json-schemas.json (${rJson.bytes} bytes): ${Object.keys(jsonSchemas).length} JSON Schemas`,
  );
  console.log(
    `orchestration-v2 exports: ${orchestrationV2Exports.length} in orchestrationV2.ts, ${relatedExports.length} in related files`,
  );
  console.log(
    `event payload refs: ${eventVariants.filter((v) => v.payloadRef && v.payloadRef !== "inline").length}/${eventVariants.length} named, ` +
      `inline ${eventVariants.filter((v) => v.payloadRef === "inline").length}`,
  );
}

await main();
