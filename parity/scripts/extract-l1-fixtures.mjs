#!/usr/bin/env node
import {
  canonicalizeJson,
  ensureContractsDeps,
  loadContractsModule,
  loadSchema,
  sha256,
  sourceProvenance,
  writeGolden,
} from "./lib/common.mjs";
import {
  STRIPPED_FIELDS_BY_SCHEMA,
  STRIPPED_REASON,
  isStrippedSchema,
  stripPathsFromValue,
  telemetryStrippingBlock,
} from "./lib/telemetry-strip.mjs";

const CONTRACTS = "packages/contracts/src";

function cleanMessage(message) {
  return String(message)
    .replace(/\u001b\[[0-9;]*m/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function main() {
  ensureContractsDeps();
  const Schema = await loadSchema();
  const load = (file) => loadContractsModule(`${CONTRACTS}/${file}`);
  const [base, rpcMod, assets, orch, orchIdTable, modelSelection, auth, settings, scheduledTask, terminal, guestShare, previewAutomation, providerInstance, providerSetup, chatAttachment, device, environment, projectMod, pullRequest, acpRegistry, canonicalDigest] =
    await Promise.all([
      load("baseSchemas.ts"),
      load("rpc.ts"),
      load("assets.ts"),
      load("orchestrationV2.ts"),
      load("orchestrationV2IdTable.ts"),
      load("modelSelection.ts"),
      load("auth.ts"),
      load("settings.ts"),
      load("scheduledTask.ts"),
      load("terminal.ts"),
      load("guestShare.ts"),
      load("previewAutomation.ts"),
      load("providerInstance.ts"),
      load("providerSetup.ts"),
      load("chatAttachment.ts"),
      load("device.ts"),
      load("environment.ts"),
      load("project.ts"),
      load("pullRequest.ts"),
      load("acpRegistry.ts"),
      load("canonicalDigest.ts"),
    ]);

  const rpcSchema = (method, side = "payloadSchema") => {
    const rpc = rpcMod.WsRpcGroup.requests.get(method);
    if (!rpc) throw new Error(`RPC not found: ${method}`);
    return rpc[side];
  };

  const Shape = Schema.Union([
    Schema.Struct({ kind: Schema.Literal("circle"), radius: Schema.Number, at: Schema.DateTimeUtc }),
    Schema.Struct({ kind: Schema.Literal("square"), side: Schema.Number }),
  ]);
  const ForwardCompatibleSettings = Schema.Struct({
    mode: base.ForwardCompatibleOptional(Schema.Literals(["a", "b"])),
  });
  const IdTablePage = orchIdTable.withRecordIdTable(
    Schema.Struct({
      rows: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          count: Schema.Number,
          parentIds: Schema.Array(Schema.String),
          mergedId: Schema.optional(Schema.String),
          item: Schema.Struct({ ownerId: Schema.NullOr(Schema.String), legacyId: Schema.Number }),
        }),
      ),
      idTable: Schema.optionalKey(Schema.Literal(true)),
    }),
    () => null,
  );

  const schemas = {
    ThreadId: base.ThreadId,
    IsoDateTime: base.IsoDateTime,
    GitRefName: base.GitRefName,
    TrimmedNonEmptyString: base.TrimmedNonEmptyString,
    ForwardCompatibleArrayShape: base.ForwardCompatibleArray(Shape),
    ForwardCompatibleSettings,
    ForwardCompatibleUnionShape: base.ForwardCompatibleUnion(Shape.members, "kind"),
    ForwardCompatibleUnionArrayShape: base.ForwardCompatibleUnionArray(Shape.members, "kind"),
    ModelSelection: modelSelection.ModelSelection,
    AssetCreateUrlInput: assets.AssetCreateUrlInput,
    AssetCreateUrlResult: assets.AssetCreateUrlResult,
    AttachmentCreateUploadUrlResult: assets.AttachmentCreateUploadUrlResult,
    VcsCreateWorktreeInput: rpcSchema("vcs.createWorktree"),
    DispatchCommandInput: rpcSchema("orchestration.dispatchCommand"),
    SubscribeThreadOutput: orch.OrchestrationV2RpcSchemas.subscribeThread.output,
    SubscribeThreadInput: orch.OrchestrationV2SubscribeThreadInput,
    ThreadLaunchWorkspaceStrategy: orch.OrchestrationV2ThreadLaunchWorkspaceStrategy,
    TurnItemJson: orch.OrchestrationV2TurnItemJson,
    DomainEventJson: orch.OrchestrationV2DomainEventJson,
    ThreadHistoryPage: orch.OrchestrationV2ThreadHistoryPage,
    CheckpointScopeJson: orch.OrchestrationV2CheckpointScopeJson,
    ShellHttpSnapshot: orch.OrchestrationV2ShellHttpSnapshot,
    ShellStreamItem: orch.OrchestrationV2ShellStreamItem,
    ThreadShellPatch: orch.OrchestrationV2ThreadShellPatch,
    ArchivedShellSnapshot: orch.OrchestrationV2ArchivedShellSnapshot,
    OlderSettledThreadsPage: orch.OrchestrationV2OlderSettledThreadsPage,
    IdTablePage,
    AuthEnvironmentScopes: auth.AuthEnvironmentScopes,
    AuthGrantScopes: auth.AuthGrantScopes,
    AuthSessionState: auth.AuthSessionState,
    ServerSettings: settings.ServerSettings,
    ServerSettingsPatch: settings.ServerSettingsPatch,
    ClientSettingsSchema: settings.ClientSettingsSchema,
    ProviderInstanceEnvironment: providerInstance.ProviderInstanceEnvironment,
    ScheduledTaskUpsertSchedule: scheduledTask.ScheduledTaskUpsertSchedule,
    ScheduledTaskSchedule: scheduledTask.ScheduledTaskSchedule,
    TerminalOpenInput: terminal.TerminalOpenInput,
    TerminalAttachInput: terminal.TerminalAttachInput,
    GuestRedeemRequest: guestShare.GuestRedeemRequest,
    PreviewAutomationEvaluateInput: previewAutomation.PreviewAutomationEvaluateInput,
    ProviderAuthState: providerSetup.ProviderAuthState,
    ChatAttachment: chatAttachment.ChatAttachment,
    DeviceServiceState: device.DeviceServiceState,
    ExecutionEnvironmentDescriptor: environment.ExecutionEnvironmentDescriptor,
    OrchestrationProjectShell: (await loadContractsModule(`${CONTRACTS}/orchestrationProject.ts`)).OrchestrationProjectShell,
    ProjectFaviconPath: projectMod.ProjectFaviconPath,
    ReceivedProjectIcon: projectMod.ReceivedProjectIcon,
    PullRequestListResult: pullRequest.PullRequestListResult,
    AcpRegistryManagedBinaryUninstallInput: acpRegistry.AcpRegistryManagedBinaryUninstallInput,
    AcpRegistryManagedBinaryUninstallResult: acpRegistry.AcpRegistryManagedBinaryUninstallResult,
  };
  const environmentAuthMod = await load("environmentHttp.ts");
  schemas.EnvironmentAuthInvalidError = environmentAuthMod.EnvironmentAuthInvalidError;

  const cases = [];
  const invalid = [];
  const seen = new Set();
  const skippedStripped = [];

  const skipStripped = (id, schemaName, source, kind) => {
    if (!isStrippedSchema(schemaName)) return false;
    skippedStripped.push({ id, schema: schemaName, source, kind, reason: STRIPPED_REASON });
    return true;
  };

  const makeStripper = (schemaName) => {
    const paths = STRIPPED_FIELDS_BY_SCHEMA[schemaName] ?? [];
    const strippedPaths = new Set();
    const strip = (value) => {
      if (paths.length === 0 || value === undefined) return value;
      const result = stripPathsFromValue(value, paths);
      for (const removed of result.removed) strippedPaths.add(removed);
      return result.value;
    };
    return { strip, strippedPaths: () => [...strippedPaths].sort() };
  };

  const addRoundtrip = (id, schemaName, input, source, note) => {
    if (seen.has(id)) throw new Error(`Duplicate fixture id ${id}`);
    seen.add(id);
    if (skipStripped(id, schemaName, source, "valid")) return;
    const schema = schemas[schemaName];
    if (!schema) throw new Error(`Unknown schema ${schemaName}`);
    const codec = Schema.toCodecJson(schema);
    const decode = Schema.decodeUnknownSync(codec);
    const encode = Schema.encodeSync(codec);
    let decoded, encoded, encoded2;
    try {
      decoded = decode(input);
      encoded = encode(decoded);
      encoded2 = encode(decode(encoded));
    } catch (error) {
      throw new Error(`fixture ${id}: ${error.message}`);
    }
    if (canonicalizeJson(encoded) !== canonicalizeJson(encoded2)) {
      throw new Error(`Round-trip mismatch for ${id}`);
    }
    const tsCanonical = canonicalizeJson(encoded);
    const stripper = makeStripper(schemaName);
    const parityInput = stripper.strip(input);
    const parityEncoded = stripper.strip(encoded);
    const strippedPaths = stripper.strippedPaths();
    const canonical = canonicalizeJson(parityEncoded);
    cases.push({
      id,
      schema: schemaName,
      source,
      mode: "roundtrip",
      ...(note ? { note } : {}),
      decodeInput: parityInput,
      expectedEncoded: parityEncoded,
      ...(strippedPaths.length > 0
        ? { strippedPaths, tsExpectedEncodedSha256: sha256(tsCanonical) }
        : {}),
      canonicalJson: canonical,
      canonicalSha256: sha256(canonical),
      canonicalJsonDigest: canonicalDigest.canonicalJsonDigest(parityEncoded),
    });
  };

  const addEncode = (id, schemaName, input, source, note) => {
    if (seen.has(id)) throw new Error(`Duplicate fixture id ${id}`);
    seen.add(id);
    if (skipStripped(id, schemaName, source, "valid")) return;
    const schema = schemas[schemaName];
    if (!schema) throw new Error(`Unknown schema ${schemaName}`);
    const codec = Schema.toCodecJson(schema);
    const encode = Schema.encodeSync(codec);
    let encoded;
    try {
      encoded = encode(input);
    } catch (error) {
      throw new Error(`fixture ${id}: ${error.message}`);
    }
    const tsCanonical = canonicalizeJson(encoded);
    const stripper = makeStripper(schemaName);
    const parityInput = stripper.strip(input);
    const parityEncoded = stripper.strip(encoded);
    const strippedPaths = stripper.strippedPaths();
    const canonical = canonicalizeJson(parityEncoded);
    cases.push({
      id,
      schema: schemaName,
      source,
      mode: "encode",
      ...(note ? { note } : {}),
      encodeInput: parityInput,
      expectedEncoded: parityEncoded,
      ...(strippedPaths.length > 0
        ? { strippedPaths, tsExpectedEncodedSha256: sha256(tsCanonical) }
        : {}),
      canonicalJson: canonical,
      canonicalSha256: sha256(canonical),
      canonicalJsonDigest: canonicalDigest.canonicalJsonDigest(parityEncoded),
    });
  };

  const addInvalid = (id, schemaName, input, source, note) => {
    if (seen.has(id)) throw new Error(`Duplicate fixture id ${id}`);
    seen.add(id);
    if (skipStripped(id, schemaName, source, "invalid")) return;
    const schema = schemas[schemaName];
    if (!schema) throw new Error(`Unknown schema ${schemaName}`);
    const codec = Schema.toCodecJson(schema);
    const decode = Schema.decodeUnknownSync(codec);
    let error;
    try {
      decode(input);
    } catch (caught) {
      error = caught;
    }
    if (!error) throw new Error(`Expected ${id} to fail decoding`);
    const stripper = makeStripper(schemaName);
    const parityInput = stripper.strip(input);
    const strippedPaths = stripper.strippedPaths();
    invalid.push({
      id,
      schema: schemaName,
      source,
      ...(note ? { note } : {}),
      ...(strippedPaths.length > 0 ? { strippedPaths } : {}),
      decodeInput: parityInput,
      errorTag: error._tag ?? error.constructor?.name ?? "Error",
      errorName: error.constructor?.name ?? "Error",
      errorMessage: cleanMessage(error.message).slice(0, 260),
    });
  };

  // --- baseSchemas ---
  addRoundtrip("base.ThreadId.valid", "ThreadId", "thread-1", `${CONTRACTS}/baseSchemas.test.ts`, "branded ID string");
  addRoundtrip("base.IsoDateTime.utc", "IsoDateTime", "2026-10-05T00:00:00.000Z", `${CONTRACTS}/baseSchemas.test.ts`);
  addRoundtrip("base.GitRefName.branch", "GitRefName", "feature/compact-shell", `${CONTRACTS}/baseSchemas.test.ts`);
  addRoundtrip("base.TrimmedNonEmptyString.padded", "TrimmedNonEmptyString", "  padded  ", `${CONTRACTS}/baseSchemas.test.ts`, "decode trims edge whitespace");
  addRoundtrip(
    "base.ForwardCompatibleArray.drops-unknown-and-broken",
    "ForwardCompatibleArrayShape",
    [
      { kind: "circle", radius: 1, at: "2026-10-05T00:00:00.000Z" },
      { kind: "triangle" },
      { kind: "square", side: "wide" },
    ],
    `${CONTRACTS}/baseSchemas.test.ts`,
    "drops elements from newer servers or with broken payloads",
  );
  addRoundtrip(
    "base.ForwardCompatibleOptional.drops-future-value",
    "ForwardCompatibleSettings",
    { mode: "future" },
    `${CONTRACTS}/baseSchemas.test.ts`,
  );
  const addDecode = (id, schemaName, input, source, note) => {
    if (seen.has(id)) throw new Error(`Duplicate fixture id ${id}`);
    seen.add(id);
    if (skipStripped(id, schemaName, source, "valid")) return;
    const schema = schemas[schemaName];
    if (!schema) throw new Error(`Unknown schema ${schemaName}`);
    const codec = Schema.toCodecJson(schema);
    let decoded;
    try {
      decoded = Schema.decodeUnknownSync(codec)(input);
    } catch (error) {
      throw new Error(`fixture ${id}: ${error.message}`);
    }
    const expectedDecoded = JSON.parse(JSON.stringify(decoded));
    const tsCanonical = canonicalizeJson(expectedDecoded);
    const stripper = makeStripper(schemaName);
    const parityInput = stripper.strip(input);
    const parityDecoded = stripper.strip(expectedDecoded);
    const strippedPaths = stripper.strippedPaths();
    const canonical = canonicalizeJson(parityDecoded);
    cases.push({
      id,
      schema: schemaName,
      source,
      mode: "decode",
      ...(note ? { note } : {}),
      decodeInput: parityInput,
      expectedDecoded: parityDecoded,
      ...(strippedPaths.length > 0
        ? { strippedPaths, tsExpectedEncodedSha256: sha256(tsCanonical) }
        : {}),
      canonicalJson: canonical,
      canonicalSha256: sha256(canonical),
      canonicalJsonDigest: canonicalDigest.canonicalJsonDigest(parityDecoded),
    });
  };
  addDecode(
    "base.ForwardCompatibleUnion.unknown-member",
    "ForwardCompatibleUnionShape",
    { kind: "triangle", corners: 3 },
    `${CONTRACTS}/baseSchemas.test.ts`,
    "decodes a newer union member as UnknownUnionMember { tag: 'kind', value: 'triangle' }; unknown members are decode-only",
  );
  addInvalid(
    "base.ForwardCompatibleUnion.rejects-broken-known-member",
    "ForwardCompatibleUnionShape",
    { kind: "square", side: "wide" },
    `${CONTRACTS}/baseSchemas.test.ts`,
    "a known member with a broken payload must still fail",
  );
  addRoundtrip(
    "base.ForwardCompatibleUnionArray.drops-unknown",
    "ForwardCompatibleUnionArrayShape",
    [
      { kind: "triangle" },
      { kind: "circle", radius: 1, at: "2026-10-05T00:00:00.000Z" },
      { kind: "square", side: 2 },
    ],
    `${CONTRACTS}/baseSchemas.test.ts`,
  );

  // --- modelSelection ---
  addRoundtrip(
    "modelSelection.legacy-provider-migrates",
    "ModelSelection",
    { provider: "codex", model: "gpt-5-codex", options: [{ id: "reasoningEffort", value: "high" }] },
    `${CONTRACTS}/modelSelection.test.ts`,
    "legacy provider field migrates to instanceId",
  );
  addRoundtrip(
    "modelSelection.prefers-explicit-instanceId",
    "ModelSelection",
    { provider: "codex", instanceId: "codex_personal", model: "gpt-5-codex" },
    `${CONTRACTS}/modelSelection.test.ts`,
  );
  addRoundtrip(
    "modelSelection.object-options-normalized",
    "ModelSelection",
    {
      provider: "claudeAgent",
      model: "claude-opus-4-6",
      options: { effort: "max", fastMode: true, emptyStr: "   ", nullish: null, nested: { foo: 1 } },
    },
    `${CONTRACTS}/modelSelection.test.ts`,
    "legacy object options normalize to canonical array, dropping blank/null/nested values",
  );

  // --- rpc payload/result contracts ---
  const assetCases = [
    ["workspace-file-edge-space", { _tag: "workspace-file", threadId: "thread-1", path: " report.png" }],
    ["media-file-trailing-space", { _tag: "media-file", threadId: "thread-1", path: "/tmp/project/report.png " }],
    ["draft-workspace-file", { _tag: "draft-workspace-file", cwd: "/tmp/project ", path: " dir /report.png" }],
    ["project-favicon", { _tag: "project-favicon", cwd: "/tmp/project ", path: " icon.png" }],
    ["native-app-icon", { _tag: "native-app-icon", app: { _tag: "app-path", path: "/Applications/My.app " } }],
    [
      "source-control-media-asset",
      { _tag: assets.SOURCE_CONTROL_MEDIA_ASSET, cwd: "/tmp/project ", url: "https://raw.githubusercontent.com/owner/repo/main/shot.png" },
    ],
  ];
  for (const [name, resource] of assetCases) {
    addRoundtrip(
      `rpc.AssetCreateUrlInput.${name}`,
      "AssetCreateUrlInput",
      { resource },
      `${CONTRACTS}/rpc.test.ts`,
      "keeps edge spaces in asset paths and workspaces",
    );
  }
  addRoundtrip(
    "rpc.AssetCreateUrlResult.valid",
    "AssetCreateUrlResult",
    { relativeUrl: "/api/assets/token.sig/my%20file.png", expiresAt: 10_000 },
    `${CONTRACTS}/rpc.test.ts`,
  );
  addRoundtrip(
    "rpc.AssetCreateUrlResult.sourcePath-edge-space",
    "AssetCreateUrlResult",
    { relativeUrl: "/api/assets/token.sig/%20icon.png", expiresAt: 10_000, sourcePath: " icon.png" },
    `${CONTRACTS}/rpc.test.ts`,
  );
  addRoundtrip(
    "rpc.AttachmentCreateUploadUrlResult.valid",
    "AttachmentCreateUploadUrlResult",
    { relativeUrl: "/api/attachments/upload/token.sig", expiresAt: 10_000, attachmentId: "attachment" },
    `${CONTRACTS}/rpc.test.ts`,
  );
  addRoundtrip(
    "rpc.vcsCreateWorktree.payload",
    "VcsCreateWorktreeInput",
    { cwd: "/repo", refName: "main", newRefName: "feature/x", path: null },
    `${CONTRACTS}/rpc.test.ts`,
    "server picks a new worktree folder; null path is required for older servers",
  );
  addRoundtrip(
    "rpc.dispatchCommand.checkpoint-rollback",
    "DispatchCommandInput",
    { type: "checkpoint.rollback", commandId: "rollback-1", threadId: "thread-1", scopeId: "scope-1", checkpointId: "checkpoint-1" },
    `${CONTRACTS}/rpc.test.ts`,
  );
  addRoundtrip(
    "rpc.dispatchCommand.thread-stop",
    "DispatchCommandInput",
    { type: "thread.stop", commandId: "command-1", threadId: "thread-1" },
    `${CONTRACTS}/rpc.test.ts`,
  );
  addRoundtrip(
    "rpc.dispatchCommand.thread-create",
    "DispatchCommandInput",
    {
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: "command:create",
      threadId: "thread-1",
      projectId: "project-1",
      title: "Simple",
      modelSelection: { instanceId: "codex", model: "gpt-5.4-codex" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
    },
    `${CONTRACTS}/rpc.test.ts`,
  );
  addInvalid(
    "rpc.dispatchCommand.rejects-internal-checkpoint-rollback-fail",
    "DispatchCommandInput",
    { type: "checkpoint.rollback.fail", commandId: "forged-rollback-failure", threadId: "thread-1", requestId: "rollback-1", message: "Forged failure." },
    `${CONTRACTS}/rpc.test.ts`,
    "server-internal command must not decode as dispatchCommand payload",
  );
  addInvalid(
    "rpc.dispatchCommand.rejects-internal-run-output-submit",
    "DispatchCommandInput",
    { type: "run.output.submit", commandId: "forged-run-output", threadId: "thread-1", runId: "run-1", value: {} },
    `${CONTRACTS}/rpc.test.ts`,
    "server-internal command must not decode as dispatchCommand payload",
  );
  for (const badUrl of [
    "data:text/plain,hello",
    "file:///tmp/document",
    "https://other.example/document",
    "//other.example/document",
    "/api/assets/token/../../../other",
  ]) {
    addInvalid(
      `rpc.AssetCreateUrlResult.rejects-url-${sha256(badUrl).slice(0, 8)}`,
      "AssetCreateUrlResult",
      { relativeUrl: badUrl, expiresAt: 10_000 },
      `${CONTRACTS}/rpc.test.ts`,
      `rejects ${badUrl}`,
    );
    addInvalid(
      `rpc.AttachmentCreateUploadUrlResult.rejects-url-${sha256(badUrl).slice(0, 8)}`,
      "AttachmentCreateUploadUrlResult",
      { relativeUrl: badUrl, expiresAt: 10_000, attachmentId: "attachment" },
      `${CONTRACTS}/rpc.test.ts`,
      `rejects ${badUrl}`,
    );
  }
  addInvalid(
    "rpc.vcsCreateWorktree.rejects-git-hooks-path",
    "VcsCreateWorktreeInput",
    { cwd: "/repo", refName: "main", newRefName: "feature/x", path: "/repo/.git/hooks" },
    `${CONTRACTS}/rpc.test.ts`,
  );

  // --- orchestrationV2 ---
  addRoundtrip(
    "orchestrationV2.ThreadLaunchWorkspaceStrategy.trailing-space",
    "ThreadLaunchWorkspaceStrategy",
    { type: "worktree", baseRef: "main", repositories: [{ path: "/shop/ui " }] },
    `${CONTRACTS}/orchestrationV2.test.ts`,
    "preserves trailing spaces in picked repository paths",
  );
  const now = "2026-04-20T00:00:00.000Z";
  const knownItem = {
    id: "item-known",
    type: "system_notice",
    threadId: "thread-1",
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: null,
    startedAt: null,
    completedAt: null,
    updatedAt: now,
    message: "Hello",
  };
  addRoundtrip("orchestrationV2.TurnItemJson.system-notice", "TurnItemJson", knownItem, `${CONTRACTS}/orchestrationV2.test.ts`);
  const { message: _knownMessage, ...knownItemWithoutMessage } = knownItem;
  addInvalid(
    "orchestrationV2.TurnItemJson.system-notice-missing-message",
    "TurnItemJson",
    { ...knownItemWithoutMessage, id: "item-broken" },
    `${CONTRACTS}/orchestrationV2.test.ts`,
    "a known item with a broken payload must not be skipped",
  );
  addRoundtrip(
    "orchestrationV2.DomainEventJson.provider-session-detached",
    "DomainEventJson",
    {
      id: "event-1",
      type: "provider-session.detached",
      threadId: "thread-1",
      occurredAt: now,
      payload: { providerSessionId: "provider-session-1", detachedAt: now },
    },
    `${CONTRACTS}/orchestrationV2.test.ts`,
  );
  addRoundtrip(
    "orchestrationV2.SubscribeThreadInput.minimal",
    "SubscribeThreadInput",
    { threadId: "thread-1" },
    `${CONTRACTS}/orchestrationV2.test.ts`,
  );
  addRoundtrip(
    "orchestrationV2.SubscribeThreadInput.accept-text-deltas",
    "SubscribeThreadInput",
    { threadId: "thread-1", acceptTextDeltas: true },
    `${CONTRACTS}/orchestrationV2.test.ts`,
  );
  addRoundtrip(
    "orchestrationV2.SubscribeThreadOutput.text-delta-message",
    "SubscribeThreadOutput",
    {
      kind: "text-delta",
      sequence: 10,
      target: "message",
      id: "msg-1",
      mirrorItemId: "item-1",
      offset: 5,
      chunk: " world",
      occurredAt: "2026-04-20T00:00:01.000Z",
      updatedAt: now,
      mirrorUpdatedAt: "2026-04-20T00:00:01.000Z",
      done: true,
    },
    `${CONTRACTS}/orchestrationV2.test.ts`,
  );
  addRoundtrip(
    "orchestrationV2.SubscribeThreadOutput.text-delta-turn-item",
    "SubscribeThreadOutput",
    {
      kind: "text-delta",
      sequence: 11,
      target: "turn-item",
      id: "reasoning-1",
      offset: 12,
      chunk: " next step",
      occurredAt: "2026-04-20T00:00:01.000Z",
    },
    `${CONTRACTS}/orchestrationV2.test.ts`,
  );
  addRoundtrip(
    "orchestrationV2.SubscribeThreadOutput.text-delta-plan",
    "SubscribeThreadOutput",
    {
      kind: "text-delta",
      sequence: 12,
      target: "plan",
      id: "plan-1",
      mirrorItemId: "plan-item-1",
      offset: 8,
      chunk: "\n- step 2",
      occurredAt: "2026-04-20T00:00:01.000Z",
    },
    `${CONTRACTS}/orchestrationV2.test.ts`,
  );
  const futureTurnItem = {
    ...knownItemWithoutMessage,
    id: "item-future",
    type: "hologram",
    beam: "ref-1",
  };
  const projectionWithUnknown = {
    thread: {
      createdBy: "user",
      creationSource: "web",
      id: "thread-1",
      projectId: "project-1",
      title: "Thread",
      providerInstanceId: "codex",
      modelSelection: { instanceId: "codex", model: "gpt-5-codex" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "thread-1" },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      deletedAt: null,
    },
    runs: [],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages: [],
    plans: [],
    turnItems: [futureTurnItem, knownItem],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems: [
      { position: 0, visibility: "local", sourceThreadId: "thread-1", sourceItemId: "item-future", item: futureTurnItem },
      { position: 1, visibility: "local", sourceThreadId: "thread-1", sourceItemId: "item-known", item: knownItem },
    ],
    updatedAt: now,
  };
  addRoundtrip(
    "orchestrationV2.SubscribeThreadOutput.snapshot-drops-unknown-turn-item",
    "SubscribeThreadOutput",
    { kind: "snapshot", snapshotSequence: 1, projection: projectionWithUnknown },
    `${CONTRACTS}/orchestrationV2.test.ts`,
    "unknown turn item types are dropped from snapshots; known items remain",
  );
  addDecode(
    "orchestrationV2.SubscribeThreadOutput.event-drops-unknown-turn-item",
    "SubscribeThreadOutput",
    {
      kind: "event",
      sequence: 2,
      event: { id: "event-2", type: "turn-item.updated", threadId: "thread-1", occurredAt: now, payload: futureTurnItem },
    },
    `${CONTRACTS}/orchestrationV2.test.ts`,
    "turn-item event for an unknown type becomes unknown-event (decode-only; servers never send unknown thread events)",
  );
  addRoundtrip(
    "orchestrationV2.ThreadHistoryPage.drops-unknown-turn-item",
    "ThreadHistoryPage",
    {
      snapshotSequence: 1,
      items: [
        { position: 0, visibility: "local", sourceThreadId: "thread-1", sourceItemId: "item-future", item: futureTurnItem },
        { position: 1, visibility: "local", sourceThreadId: "thread-1", sourceItemId: "item-known", item: knownItem },
      ],
      nextCursor: null,
      hasMoreHistory: false,
    },
    `${CONTRACTS}/orchestrationV2.test.ts`,
  );
  const scope = {
    id: "scope-1",
    threadId: "thread-1",
    runId: "run-1",
    nodeId: "node-1",
    parentScopeId: null,
    providerThreadId: null,
    kind: "manual",
    ordinalWithinParent: 1,
    advancesAppRunCount: false,
    createdAt: now,
    cwd: " /tmp/repo ",
    repositoryPath: " /tmp/repo ",
  };
  addRoundtrip(
    "orchestrationV2.CheckpointScopeJson.edge-spaces",
    "CheckpointScopeJson",
    scope,
    `${CONTRACTS}/orchestrationV2.test.ts`,
    "keeps edge whitespace in cwd and repositoryPath",
  );
  addInvalid(
    "orchestrationV2.CheckpointScopeJson.rejects-blank-cwd",
    "CheckpointScopeJson",
    { ...scope, cwd: " " },
    `${CONTRACTS}/orchestrationV2.test.ts`,
  );
  addInvalid(
    "orchestrationV2.CheckpointScopeJson.rejects-blank-repositoryPath",
    "CheckpointScopeJson",
    { ...scope, repositoryPath: "\t" },
    `${CONTRACTS}/orchestrationV2.test.ts`,
  );

  // Shell wire compaction: minimal compact wire from orchestrationV2ShellWire.test.ts.
  const minimalWire = {
    schemaVersion: 1,
    snapshotSequence: 1,
    compactShell: true,
    projects: [
      {
        id: "project:alpha-workspace",
        title: "Minimal",
        workspaceRoot: "/workspace/minimal",
        createdAt: "2026-10-01T00:00:00.000Z",
      },
    ],
    threads: [
      {
        id: "thread:minimal",
        projectId: "project:alpha-workspace",
        title: "Minimal thread",
        modelSelection: { instanceId: "codex-default-instance", model: "gpt-5.4-codex" },
        createdAt: "2026-10-01T00:00:00.000Z",
      },
    ],
  };
  addRoundtrip(
    "orchestrationV2.ShellHttpSnapshot.minimal-compact-wire",
    "ShellHttpSnapshot",
    minimalWire,
    `${CONTRACTS}/orchestrationV2ShellWire.test.ts`,
    "compact wire expands defaults (updatedAt, providerInstanceId, lineage) and re-encodes compactly",
  );
  const decodedMinimal = Schema.decodeUnknownSync(Schema.toCodecJson(schemas.ShellHttpSnapshot))(minimalWire);
  addEncode(
    "orchestrationV2.ShellHttpSnapshot.minimal-compact-wire-encode",
    "ShellHttpSnapshot",
    { ...decodedMinimal, compactShell: true },
    `${CONTRACTS}/orchestrationV2ShellWire.test.ts`,
    "compactShell=true strips default/derived fields and omits empty arrays",
  );
  addInvalid(
    "orchestrationV2.ShellHttpSnapshot.rejects-unknown-compactShell-version",
    "ShellHttpSnapshot",
    { ...minimalWire, compactShell: 2 },
    `${CONTRACTS}/orchestrationV2ShellWire.test.ts`,
  );
  addRoundtrip(
    "orchestrationV2.ShellStreamItem.cursor",
    "ShellStreamItem",
    { kind: "cursor", sequence: 15 },
    `${CONTRACTS}/orchestrationV2ShellWire.test.ts`,
  );
  addRoundtrip(
    "orchestrationV2.ThreadShellPatch.sparse-title",
    "ThreadShellPatch",
    { title: "Renamed" },
    `${CONTRACTS}/orchestrationV2ShellWire.test.ts`,
  );
  addRoundtrip(
    "orchestrationV2.ArchivedShellSnapshot.empty-compact",
    "ArchivedShellSnapshot",
    { schemaVersion: 1, snapshotSequence: 9, compactShell: true, idTable: true },
    `${CONTRACTS}/orchestrationV2ShellWire.test.ts`,
    "empty projects/threads arrays are omitted on the wire and restored on decode",
  );
  addRoundtrip(
    "orchestrationV2.OlderSettledThreadsPage.empty-compact",
    "OlderSettledThreadsPage",
    { snapshotSequence: 9, compactShell: true, threads: [], counts: [] },
    `${CONTRACTS}/orchestrationV2ShellWire.test.ts`,
  );
  addRoundtrip(
    "orchestrationV2.ArchivedShellInput.compact-flags",
    "SubscribeThreadInput",
    { threadId: "thread-1" },
    `${CONTRACTS}/orchestrationV2ShellWire.test.ts`,
  );

  // --- id table ---
  const idTableValue = {
    rows: [
      { id: "row:a", count: 7, parentIds: ["row:b"], item: { ownerId: "row:b", legacyId: 3 } },
      { id: "row:b", count: 3, parentIds: [], item: { ownerId: null, legacyId: 0 } },
    ],
  };
  addEncode(
    "orchestrationV2IdTable.interns-record-ids",
    "IdTablePage",
    { ...idTableValue, idTable: true },
    `${CONTRACTS}/orchestrationV2IdTable.test.ts`,
    "idTable=true interns id/*Id/*Ids slots and numbers in an ids table",
  );
  addRoundtrip(
    "orchestrationV2IdTable.expands-record-ids",
    "IdTablePage",
    {
      rows: [
        { id: 0, count: 7, parentIds: [1], item: { ownerId: 1, legacyId: 2 } },
        { id: 1, count: 3, parentIds: [], item: { ownerId: null, legacyId: 3 } },
      ],
      ids: ["row:a", "row:b", 3, 0],
    },
    `${CONTRACTS}/orchestrationV2IdTable.test.ts`,
    "decoding an ids table restores strings/numbers; re-encoding without idTable emits the plain form",
  );
  addRoundtrip(
    "orchestrationV2IdTable.plain-form",
    "IdTablePage",
    { rows: [{ id: "row:a", count: 1, parentIds: [], item: { ownerId: null, legacyId: 1 } }] },
    `${CONTRACTS}/orchestrationV2IdTable.test.ts`,
  );

  // --- auth ---
  addRoundtrip("auth.AuthEnvironmentScopes.legacy-review-write", "AuthEnvironmentScopes", ["review:write"], `${CONTRACTS}/auth.test.ts`);
  addRoundtrip("auth.AuthEnvironmentScopes.standard", "AuthEnvironmentScopes", ["orchestration:operate", "settings:write"], `${CONTRACTS}/auth.test.ts`);
  addInvalid("auth.AuthGrantScopes.rejects-legacy-review-write", "AuthGrantScopes", ["review:write"], `${CONTRACTS}/auth.test.ts`, "legacy scope is readable but not grantable");
  addRoundtrip(
    "auth.AuthSessionState.drops-unknown-permissions",
    "AuthSessionState",
    {
      authenticated: true,
      auth: {
        policy: "loopback-browser",
        bootstrapMethods: [],
        sessionMethods: [],
        sessionCookieName: "session",
      },
      scopes: ["orchestration:operate"],
      permissions: ["future:permission"],
    },
    `${CONTRACTS}/auth.test.ts`,
    "unknown response permissions are dropped without widening scopes",
  );
  addRoundtrip(
    "auth.EnvironmentAuthInvalidError.session-expired",
    "EnvironmentAuthInvalidError",
    {
      _tag: "EnvironmentAuthInvalidError",
      code: "auth_invalid",
      reason: "invalid_credential",
      credentialFailureReason: "session_expired",
      traceId: "trace-1",
    },
    `${CONTRACTS}/auth.test.ts`,
  );
  addRoundtrip(
    "auth.EnvironmentAuthInvalidError.legacy-no-failure-reason",
    "EnvironmentAuthInvalidError",
    { _tag: "EnvironmentAuthInvalidError", code: "auth_invalid", reason: "invalid_credential", traceId: "trace-old" },
    `${CONTRACTS}/auth.test.ts`,
  );
  addRoundtrip(
    "auth.EnvironmentAuthInvalidError.future-failure-reason-dropped",
    "EnvironmentAuthInvalidError",
    {
      _tag: "EnvironmentAuthInvalidError",
      code: "auth_invalid",
      reason: "invalid_credential",
      credentialFailureReason: "future_reason",
      traceId: "trace-future",
    },
    `${CONTRACTS}/auth.test.ts`,
  );

  // --- settings ---
  addRoundtrip(
    "settings.ServerSettings.empty-defaults",
    "ServerSettings",
    {},
    `${CONTRACTS}/settings.test.ts`,
    "decode({}) produces the full default ServerSettings snapshot",
  );
  addRoundtrip(
    "settings.ServerSettingsPatch.storage-cleanup",
    "ServerSettingsPatch",
    { storageCleanup: { worktreeKeepWhen: "tracked-changes" } },
    `${CONTRACTS}/settings.test.ts`,
  );
  addInvalid(
    "settings.ServerSettingsPatch.rejects-unknown-worktreeKeepWhen",
    "ServerSettingsPatch",
    { storageCleanup: { worktreeKeepWhen: "unknown" } },
    `${CONTRACTS}/settings.test.ts`,
  );
  addRoundtrip(
    "settings.ServerSettings.legacy-writing-style-normalized",
    "ServerSettings",
    { sourceControlWritingStyle: "  Prefer concise wording.\nKeep issue references.  " },
    `${CONTRACTS}/settings.test.ts`,
    "legacy string writing style normalizes to mode/customInstructions snapshot",
  );
  addInvalid(
    "settings.ServerSettingsPatch.rejects-legacy-writing-style",
    "ServerSettingsPatch",
    { sourceControlWritingStyle: "Prefer concise wording." },
    `${CONTRACTS}/settings.test.ts`,
  );
  addRoundtrip(
    "settings.ServerSettings.secret-provider-environment",
    "ServerSettings",
    {
      providerInstances: {
        codex: {
          driver: "codex",
          environment: [
            {
              name: "OPENAI_API_KEY",
              sensitive: true,
              value: "",
              secret: { provider: "personal", reference: "op://Private/OpenAI/credential" },
            },
            { name: "BASE_URL", value: "https://example.test" },
          ],
        },
      },
    },
    `${CONTRACTS}/settings.test.ts`,
    "secret references are stored in a layout older builds still decode",
  );
  for (const [label, secret] of [
    ["provider-with-space", { provider: "My Vault", reference: "op://a/b/c" }],
    ["blank-reference", { provider: "personal", reference: " " }],
    ["newline-reference", { provider: "personal", reference: "op://Private/OpenAI\n/credential" }],
    ["overlong-reference", { provider: "personal", reference: "x".repeat(1025) }],
  ]) {
    addInvalid(
      `settings.ServerSettings.rejects-secret-${label}`,
      "ServerSettings",
      {
        providerInstances: {
          codex: {
            driver: "codex",
            environment: [{ name: "OPENAI_API_KEY", sensitive: true, value: "", secret }],
          },
        },
      },
      `${CONTRACTS}/settings.test.ts`,
    );
  }
  addRoundtrip(
    "settings.ClientSettingsSchema.confirmQuit-legacy-true",
    "ClientSettingsSchema",
    { confirmQuit: true },
    `${CONTRACTS}/settings.test.ts`,
    "legacy boolean confirmQuit migrates to hold/direct",
  );
  addRoundtrip(
    "settings.ClientSettingsSchema.confirmQuit-legacy-false",
    "ClientSettingsSchema",
    { confirmQuit: false },
    `${CONTRACTS}/settings.test.ts`,
  );
  addRoundtrip(
    "settings.ServerSettings.device-host-legacy-ssh",
    "ServerSettings",
    { deviceHosts: [{ id: "mini", label: "Mac mini", target: "user@mini", port: 2222 }] },
    `${CONTRACTS}/settings.test.ts`,
    "legacy device hosts without kind decode as ssh",
  );
  addInvalid(
    "settings.ServerSettings.rejects-duplicate-device-host",
    "ServerSettings",
    {
      deviceHosts: [
        { id: "mini", label: "Mac mini", target: "user@mini", port: 2222 },
        { id: "mini", label: "Mac mini", target: "user@mini", port: 2222 },
      ],
    },
    `${CONTRACTS}/settings.test.ts`,
  );
  addInvalid(
    "settings.ServerSettings.rejects-reserved-local-host",
    "ServerSettings",
    { deviceHosts: [{ id: "local", label: "Local", target: "user@mini", port: 2222 }] },
    `${CONTRACTS}/settings.test.ts`,
  );
  addRoundtrip(
    "providerInstance.ProviderInstanceEnvironment.secret-reference-wire",
    "ProviderInstanceEnvironment",
    [
      {
        name: "OPENAI_API_KEY",
        value: "",
        sensitive: true,
        secret: { provider: "personal", reference: "op://Private/OpenAI/credential" },
      },
      { name: "BASE_URL", value: "https://example.test", sensitive: false },
    ],
    `${CONTRACTS}/settings.test.ts`,
  );

  // --- scheduledTask ---
  addRoundtrip("scheduledTask.UpsertSchedule.once-offset", "ScheduledTaskUpsertSchedule", { type: "once", runAt: "2026-11-03T09:00:00.000-08:00" }, `${CONTRACTS}/scheduledTask.test.ts`);
  for (const runAt of ["2026-11-03T09:00", "2026-13-03T09:00Z", "2026-02-30T09:00Z", "9999-12-31T23:30-01:00", "0000-01-01T00:00+00:01", "tomorrow"]) {
    addInvalid(
      `scheduledTask.UpsertSchedule.rejects-once-${sha256(runAt).slice(0, 8)}`,
      "ScheduledTaskUpsertSchedule",
      { type: "once", runAt },
      `${CONTRACTS}/scheduledTask.test.ts`,
      `rejects ${runAt}`,
    );
  }
  addRoundtrip("scheduledTask.UpsertSchedule.webhook-filter-path", "ScheduledTaskUpsertSchedule", { type: "webhook", filters: [{ path: "body.items[].name", op: "exists" }] }, `${CONTRACTS}/scheduledTask.test.ts`);
  for (const path of ["body.", "body..action", "body.action.", "query.", "body.a. .b", "unknown.action"]) {
    addInvalid(
      `scheduledTask.UpsertSchedule.rejects-filter-${sha256(path).slice(0, 8)}`,
      "ScheduledTaskUpsertSchedule",
      { type: "webhook", filters: [{ path, op: "exists" }] },
      `${CONTRACTS}/scheduledTask.test.ts`,
      `rejects filter path ${path}`,
    );
  }
  addRoundtrip(
    "scheduledTask.Schedule.legacy-filter-path-readable",
    "ScheduledTaskSchedule",
    { type: "webhook", signature: null, filters: [{ path: "body..action", op: "exists" }] },
    `${CONTRACTS}/scheduledTask.test.ts`,
    "legacy invalid filter path stays readable on decode",
  );
  for (const replayKey of ["literal", "{{body.bad", "{{unknown.field}}"]) {
    addInvalid(
      `scheduledTask.UpsertSchedule.rejects-dedupe-${sha256(replayKey).slice(0, 8)}`,
      "ScheduledTaskUpsertSchedule",
      { type: "webhook", dedupe: { replayKey } },
      `${CONTRACTS}/scheduledTask.test.ts`,
      `rejects dedupe template ${replayKey}`,
    );
  }

  // --- terminal ---
  const termInput = { threadId: "thread-1", terminalId: "term-1", cwd: "/tmp/wt ", worktreePath: "/tmp/wt " };
  addRoundtrip("terminal.TerminalOpenInput.edge-space", "TerminalOpenInput", termInput, `${CONTRACTS}/terminal.test.ts`);
  addRoundtrip("terminal.TerminalAttachInput.edge-space", "TerminalAttachInput", termInput, `${CONTRACTS}/terminal.test.ts`);

  // --- guestShare / previewAutomation / providerSetup / chatAttachment / device / environment / project / pullRequest / acpRegistry ---
  addRoundtrip("guestShare.GuestRedeemRequest.valid", "GuestRedeemRequest", { credential: "invite", name: "Maya Chen" }, `${CONTRACTS}/guestShare.test.ts`);
  for (const [index, name] of ["Maya\nowner", "Maya\u2028owner", "Maya\u2029owner", "Maya\u0007", "Theo\u202E (owner)", "Theo\u2066x"].entries()) {
    addInvalid(
      `guestShare.GuestRedeemRequest.rejects-name-${index}`,
      "GuestRedeemRequest",
      { credential: "invite", name },
      `${CONTRACTS}/guestShare.test.ts`,
    );
  }
  addRoundtrip("previewAutomation.EvaluateInput.trims", "PreviewAutomationEvaluateInput", { expression: "1+1 " }, `${CONTRACTS}/previewAutomation.test.ts`);
  addInvalid("previewAutomation.EvaluateInput.rejects-blank", "PreviewAutomationEvaluateInput", { expression: " \n " }, `${CONTRACTS}/previewAutomation.test.ts`);
  addRoundtrip(
    "providerSetup.ProviderAuthState.drops-future-methods-and-interaction",
    "ProviderAuthState",
    {
      instanceId: "cursor",
      phase: "waiting",
      flowId: null,
      authorizationUrl: null,
      expiresAt: null,
      message: null,
      methods: [
        { id: "browser", name: "Browser", description: null, type: "agent" },
        { id: "passkey", name: "Browser", description: null, type: "passkey" },
      ],
      interaction: { type: "passkey", id: "passkey" },
      credentialOwner: "keychain",
    },
    `${CONTRACTS}/providerSetup.test.ts`,
  );
  addInvalid(
    "providerSetup.ProviderAuthState.rejects-script-url",
    "ProviderAuthState",
    {
      instanceId: "cursor",
      phase: "waiting",
      flowId: "flow",
      authorizationUrl: "javascript:alert(document.domain)",
      expiresAt: null,
      message: null,
    },
    `${CONTRACTS}/providerSetup.test.ts`,
  );
  addRoundtrip(
    "chatAttachment.ChatAttachment.file-past-cap",
    "ChatAttachment",
    {
      type: "file",
      id: "thread-1-00000000-0000-4000-8000-000000000004-mp4",
      name: "recording.mp4",
      mimeType: "video/mp4",
      sizeBytes: 300 * 1024 * 1024,
    },
    `${CONTRACTS}/chatAttachment.test.ts`,
    "large file encodes clamped sizeBytes + fullSizeBytes and decodes back to the full size",
  );
  addRoundtrip(
    "chatAttachment.ChatAttachment.future-type",
    "ChatAttachment",
    {
      type: "somethingnew",
      id: "thread-1-00000000-0000-4000-8000-000000000003-glb",
      name: "scene.glb",
      mimeType: "model/gltf-binary",
      sizeBytes: 12,
    },
    `${CONTRACTS}/chatAttachment.test.ts`,
  );
  const deviceSummary = { label: "Host", platforms: [], hubInstalled: true, agentDeviceInstalled: true };
  const deviceState = {
    hosts: [
      { ...deviceSummary, id: "local", kind: "local" },
      { ...deviceSummary, id: "eas", kind: "eas" },
      { ...deviceSummary, id: "pool", kind: "simlock" },
    ],
    hostStatus: "ready",
    hostStatuses: {},
    devices: [],
    sessions: [],
    onboardingCompleted: true,
    agentAccessEnabled: true,
    hubBasePath: "/api/device-hub",
    revision: 1,
  };
  addEncode(
    "device.DeviceServiceState.hosts-encode",
    "DeviceServiceState",
    deviceState,
    `${CONTRACTS}/device.test.ts`,
    "encodes eas/simlock hosts into easHosts/simlockHosts where older clients do not look",
  );
  const deviceWire = Schema.encodeSync(Schema.toCodecJson(schemas.DeviceServiceState))(deviceState);
  addRoundtrip(
    "device.DeviceServiceState.hosts-wire",
    "DeviceServiceState",
    deviceWire,
    `${CONTRACTS}/device.test.ts`,
    "decodes easHosts/simlockHosts back into the combined hosts array",
  );
  const descriptor = {
    environmentId: "environment-1",
    label: "Local",
    platform: { os: "darwin", arch: "arm64" },
    serverVersion: "0.0.32",
    capabilities: { repositoryIdentity: true },
  };
  addRoundtrip("environment.ExecutionEnvironmentDescriptor.base", "ExecutionEnvironmentDescriptor", descriptor, `${CONTRACTS}/environment.test.ts`);
  addRoundtrip(
    "environment.ExecutionEnvironmentDescriptor.drops-future-installation",
    "ExecutionEnvironmentDescriptor",
    { ...descriptor, capabilities: { ...descriptor.capabilities, serverInstallation: { kind: "future-manager" } } },
    `${CONTRACTS}/environment.test.ts`,
  );
  addRoundtrip(
    "environment.ExecutionEnvironmentDescriptor.t3-launcher-edge-spaces",
    "ExecutionEnvironmentDescriptor",
    {
      ...descriptor,
      capabilities: {
        ...descriptor.capabilities,
        serverInstallation: { kind: "t3-launcher", launcher: "/opt/bin/t3 ", baseDir: " /data/t3 " },
      },
    },
    `${CONTRACTS}/environment.test.ts`,
  );
  addRoundtrip("project.ProjectFaviconPath.svg", "ProjectFaviconPath", "brand/icon.svg", `${CONTRACTS}/project.test.ts`);
  addRoundtrip("project.ProjectFaviconPath.icns", "ProjectFaviconPath", "Resources/AppIcon.icns", `${CONTRACTS}/project.test.ts`);
  addRoundtrip("project.ProjectFaviconPath.edge-space", "ProjectFaviconPath", " logo.png", `${CONTRACTS}/project.test.ts`);
  addInvalid("project.ProjectFaviconPath.rejects-env", "ProjectFaviconPath", ".env", `${CONTRACTS}/project.test.ts`);
  addInvalid("project.ProjectFaviconPath.rejects-blank", "ProjectFaviconPath", "   ", `${CONTRACTS}/project.test.ts`);
  addRoundtrip(
    "project.OrchestrationProjectShell.unknown-icon-dropped",
    "OrchestrationProjectShell",
    {
      id: "project-1",
      title: "Project",
      workspaceRoot: "/tmp/project",
      defaultModelSelection: null,
      scripts: [],
      projectIcon: { kind: "image", url: "https://example.com/a.png" },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    `${CONTRACTS}/project.test.ts`,
  );
  addRoundtrip(
    "pullRequest.PullRequestListResult.minimal",
    "PullRequestListResult",
    {
      viewers: { "github.com": "bilal" },
      providers: [],
      entries: [],
      errors: [],
      truncated: false,
      nextCursors: {},
    },
    `${CONTRACTS}/pullRequest.test.ts`,
  );
  addRoundtrip(
    "acpRegistry.AcpRegistryManagedBinaryUninstallInput.trims",
    "AcpRegistryManagedBinaryUninstallInput",
    { agentId: "  example-agent  " },
    `${CONTRACTS}/acpRegistry.test.ts`,
  );
  addInvalid(
    "acpRegistry.AcpRegistryManagedBinaryUninstallInput.rejects-traversal",
    "AcpRegistryManagedBinaryUninstallInput",
    { agentId: "../example-agent" },
    `${CONTRACTS}/acpRegistry.test.ts`,
  );

  // --- function vectors (pure helpers exercised by existing tests) ---
  const functionVectors = [
    {
      id: "canonicalDigest.key-order-independent",
      fn: "canonicalJsonDigest",
      source: `${CONTRACTS}/server.test.ts`,
      args: [{ a: 1, b: { y: true, x: "hi" } }],
      expected: canonicalDigest.canonicalJsonDigest({ a: 1, b: { y: true, x: "hi" } }),
      extraArgs: [{ b: { x: "hi", y: true }, a: 1 }],
      expectedExtra: canonicalDigest.canonicalJsonDigest({ b: { x: "hi", y: true }, a: 1 }),
    },
    {
      id: "canonicalDigest.unicode",
      fn: "canonicalJsonDigest",
      source: `${CONTRACTS}/server.test.ts`,
      args: [{ a: 1, b: { y: "é漢", x: "hi" } }],
      expected: canonicalDigest.canonicalJsonDigest({ a: 1, b: { y: "é漢", x: "hi" } }),
    },
  ];
  const sessionCases = [
    { session: { authenticated: true, scopes: ["orchestration:operate"], permissions: ["filesystem:read"] }, scope: "settings:write", expected: false },
    { session: { authenticated: true, scopes: [], permissions: ["filesystem:read"] }, scope: "filesystem:read", expected: true },
    { session: { authenticated: true, scopes: ["orchestration:operate"], auth: {} }, scope: "settings:write", expected: true },
    { session: { authenticated: true, scopes: ["orchestration:operate"], auth: { serverUpdateScope: "environment:maintain" } }, scope: "settings:write", expected: false },
    { session: { authenticated: true, scopes: ["settings:write"], auth: {} }, scope: "settings:write", expected: true },
    { session: { authenticated: false, scopes: ["orchestration:operate"], auth: {} }, scope: "settings:write", expected: false },
    { session: { authenticated: true, scopes: ["orchestration:operate"], auth: {} }, scope: "access:write", expected: false },
  ];
  for (const [index, testCase] of sessionCases.entries()) {
    functionVectors.push({
      id: `auth.sessionGrantsScope.case-${index}`,
      fn: "sessionGrantsScope",
      source: `${CONTRACTS}/auth.test.ts`,
      args: [testCase.session, testCase.scope],
      expected: auth.sessionGrantsScope(testCase.session, testCase.scope),
      assertExpected: testCase.expected,
    });
  }
  functionVectors.push(
    {
      id: "terminal.retainedTerminalHistory.clipped-csi",
      fn: "retainedTerminalHistory",
      source: `${CONTRACTS}/terminal.test.ts`,
      args: ["\u001b]0;title\u001b[?2004hREADY", 15],
      expected: terminal.retainedTerminalHistory("\u001b]0;title\u001b[?2004hREADY", 15),
    },
    {
      id: "terminal.retainedTerminalHistory.st",
      fn: "retainedTerminalHistory",
      source: `${CONTRACTS}/terminal.test.ts`,
      args: ["\u001b]0;title\u001b\\READY", 10],
      expected: terminal.retainedTerminalHistory("\u001b]0;title\u001b\\READY", 10),
    },
    {
      id: "terminal.chunkTerminalWrite.splits",
      fn: "chunkTerminalWrite",
      source: `${CONTRACTS}/terminal.test.ts`,
      args: ["y".repeat(terminal.TERMINAL_WRITE_MAX_LENGTH * 2 + 5)],
      expected: terminal.chunkTerminalWrite("y".repeat(terminal.TERMINAL_WRITE_MAX_LENGTH * 2 + 5)).map((chunk) => chunk.length),
    },
  );
  for (const vector of functionVectors) {
    if ("assertExpected" in vector && vector.expected !== vector.assertExpected) {
      throw new Error(`Function vector ${vector.id} produced ${vector.expected}, test expects ${vector.assertExpected}`);
    }
    if (vector.extraArgs !== undefined && vector.expected !== vector.expectedExtra) {
      throw new Error(`Function vector ${vector.id} extra args mismatch`);
    }
  }

  const casesWithStrippedPaths = cases.filter((c) => c.strippedPaths?.length > 0);
  const validGolden = {
    schemaVersion: 1,
    provenance: sourceProvenance(),
    counts: {
      validCases: cases.length,
      roundtripCases: cases.filter((c) => c.mode === "roundtrip").length,
      encodeCases: cases.filter((c) => c.mode === "encode").length,
      decodeCases: cases.filter((c) => c.mode === "decode").length,
      functionVectors: functionVectors.length,
      casesWithStrippedPaths: casesWithStrippedPaths.length,
      skippedStrippedFixtures: skippedStripped.filter((s) => s.kind === "valid").length,
    },
    telemetryStripping: telemetryStrippingBlock({
      compact: true,
      skippedFixtures: skippedStripped.filter((s) => s.kind === "valid"),
      casesWithStrippedPaths: casesWithStrippedPaths.map((c) => ({
        id: c.id,
        schema: c.schema,
        strippedPaths: c.strippedPaths,
      })),
      note: "Fixtures for pure telemetry/agent-feedback schemas are not emitted. For mixed schemas, decodeInput/encodeInput and expectedEncoded have stripped telemetry paths removed and list them in strippedPaths; canonicalJson/hash/digest are computed over the stripped (parity) value. tsExpectedEncodedSha256 records the hash of the full TS wire output for audit.",
    }),
    notes: [
      "Canonical JSON = sorted object keys (undefined omitted), no whitespace, arrays in order; matches packages/contracts/src/canonicalDigest.ts canonicalizeJson.",
      "decodeInput is wire JSON; expectedEncoded is encode(decode(decodeInput)) through Schema.toCodecJson(schema), minus telemetry paths listed in strippedPaths (see telemetryStripping).",
      "canonicalJson is the byte-for-byte string Blood must reproduce; canonicalJsonDigest is the 64-bit FNV-1a digest from canonicalDigest.ts.",
      "encodeInput (mode=encode) is a semantic value passed directly to encode; expectedEncoded is its wire JSON.",
      "expectedDecoded (mode=decode) is the decoded semantic value for decode-only cases (unknown/future union members); canonicalJson is computed from it.",
      "Sources cite the test file where the vector originates; 'generated' vectors are schema round-trips not copied from a test.",
      "Fixtures with strippedPaths omit telemetry/agent-feedback fields from the parity target per the telemetry hard rule; expectedEncoded/canonicalJson already exclude them.",
    ],
    cases,
    functionVectors,
  };
  const invalidGolden = {
    schemaVersion: 1,
    provenance: sourceProvenance(),
    counts: {
      invalidCases: invalid.length,
      skippedStrippedFixtures: skippedStripped.filter((s) => s.kind === "invalid").length,
    },
    telemetryStripping: telemetryStrippingBlock({
      compact: true,
      skippedFixtures: skippedStripped.filter((s) => s.kind === "invalid"),
      note: "Invalid fixtures for pure telemetry/agent-feedback schemas are not emitted. Mixed-schema invalid fixtures keep telemetry paths out of decodeInput when present.",
    }),
    notes: [
      "Each case must be rejected by the Blood decoder for the same schema.",
      "errorTag/errorName are the Effect Schema error identity; errorMessage is a sanitized excerpt of the TS message for reference (messages may include union alternatives).",
      "Fixtures for stripped telemetry/agent-feedback schemas are not emitted per the telemetry hard rule.",
    ],
    cases: invalid,
  };

  const r1 = writeGolden("L1-contracts/canonical-json-fixtures.json", validGolden);
  const r2 = writeGolden("L1-contracts/invalid-input-fixtures.json", invalidGolden);
  console.log(
    `wrote L1-contracts/canonical-json-fixtures.json (${r1.bytes} bytes): ${cases.length} cases (${validGolden.counts.roundtripCases} roundtrip, ${validGolden.counts.encodeCases} encode, ${validGolden.counts.decodeCases} decode), ` +
      `${functionVectors.length} function vectors, ${casesWithStrippedPaths.length} with strippedPaths, ${validGolden.counts.skippedStrippedFixtures} stripped-schema fixtures skipped`,
  );
  console.log(
    `wrote L1-contracts/invalid-input-fixtures.json (${r2.bytes} bytes): ${invalid.length} invalid cases, ` +
      `${invalidGolden.counts.skippedStrippedFixtures} stripped-schema fixtures skipped`,
  );
}

await main();
