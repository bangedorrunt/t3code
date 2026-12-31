/**
 * Single source of truth for Thanh's telemetry hard rule.
 *
 * t3code's telemetry/analytics surface (F-SETTINGS-05) is not ported to Blood:
 * event projection, fleet sync, OTLP export, relay tracing, crash reports,
 * install-identity hashing, and agent-feedback telemetry are stripped.
 * Local-only diagnostics (logs, local trace spans, resource telemetry, CPU/power,
 * triage, startup crash logs) and provider usage/limits views stay in parity.
 *
 * Goldens mark stripped items instead of dropping them silently, so the ledger
 * stays a complete inventory of the TS repo while parity counts exclude them.
 */

export const TELEMETRY_RULE =
  "Telemetry hard rule (CREW.md, Thanh): t3code telemetry/analytics is stripped from the Blood port — no event projection, fleet sync, OTLP export, relay tracing, crash reports, install-identity hashing, or agent-feedback telemetry. Stripped features/tests/contracts are marked status=stripped and excluded from parity counts; local-only diagnostics (logs, local trace spans, resource telemetry, CPU/power, triage, local startup crash logs) and provider usage/limits views stay.";

export const STRIPPED_STATUS = "stripped";
export const STRIPPED_REASON =
  "F-SETTINGS-05 telemetry/analytics/agent-feedback is stripped from the port per the telemetry hard rule (CREW.md).";

export const STRIPPED_FEATURES = {
  "F-SETTINGS-05": {
    name: "Telemetry, privacy & agent feedback",
    reason:
      "Telemetry/analytics/agent-feedback surface: event projection, fleet sync, OTLP export, relay tracing, crash reports, install-identity hashing, and agent feedback are stripped from the port.",
  },
};

export const FEATURE_NOTES = {
  "F-SETTINGS-06":
    "Local-only diagnostics stay, including the self-improvement workflow (logs, local trace spans, resource telemetry, CPU/power, triage, local startup crash logs). The OTLP export/endpoint-check slice belongs to stripped F-SETTINGS-05 (server.checkOtlpEndpoint, Otlp* contracts, OtlpEndpointCheck.test.ts).",
};

/** Dedicated telemetry/analytics/agent-feedback test files (repo-relative paths). */
export const STRIPPED_TEST_FILES = [
  "apps/desktop/src/telemetry/DesktopLowPowerMode.test.ts",
  "apps/desktop/src/telemetry/DesktopTelemetryPublisher.test.ts",
  "apps/server/src/cloud/relayTracing.test.ts",
  "apps/server/src/feedback/FeedbackReport.test.ts",
  "apps/server/src/feedback/FeedbackService.test.ts",
  "apps/server/src/observability/OtlpEndpointCheck.test.ts",
  "apps/server/src/telemetry/AnalyticsService.test.ts",
  "apps/server/src/telemetry/HealthTelemetry.test.ts",
  "apps/server/src/telemetry/Identify.test.ts",
  "apps/server/src/telemetry/ProviderDimensions.test.ts",
  "apps/server/src/telemetry/ProviderUsageAnalytics.test.ts",
  "apps/web/src/components/settings/TelemetryExportSettings.browser.test.tsx",
  "apps/web/src/lib/telemetryFleet.logic.test.ts",
  "infra/relay/src/mobileTelemetry/sourceMap.test.ts",
  "infra/relay/stories/AccountDeletionAndTelemetry.story.ts",
  "infra/task-cache/src/telemetry.test.ts",
  "infra/task-cache/src/telemetryAuth.test.ts",
  "packages/shared/src/otelEnvironment.test.ts",
  "packages/shared/src/telemetryId.test.ts",
  "packages/shared/src/telemetryScrub.test.ts",
  "scripts/scenarios/corrected-telemetry-url-can-be-tested.e2e.ts",
];

export const STRIPPED_TEST_FILE_SET = new Set(STRIPPED_TEST_FILES);

export function isStrippedTestFile(relPath) {
  return STRIPPED_TEST_FILE_SET.has(relPath);
}

/**
 * Mixed test files that contain telemetry-related cases or references inside
 * otherwise non-telemetry suites. The files stay unported (not stripped as a
 * whole); strip the telemetry cases when porting them.
 */
export const MIXED_TELEMETRY_TEST_FILES = [
  "apps/desktop/src/app/DesktopObservability.test.ts",
  "apps/desktop/src/backend/DesktopBackendConfiguration.test.ts",
  "apps/desktop/src/backend/DesktopBackendManager.test.ts",
  "apps/desktop/src/ipc/methods/window.test.ts",
  "apps/desktop/src/shell/DesktopShellEnvironment.test.ts",
  "apps/server/src/auth/RpcAuthorization.test.ts",
  "apps/server/src/cli/config.test.ts",
  "apps/server/src/cli/project.test.ts",
  "apps/server/src/environment/ServerEnvironment.test.ts",
  "apps/server/src/http.test.ts",
  "apps/server/src/mcp/McpHttpServer.test.ts",
  "apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.test.ts",
  "apps/server/src/orchestration-v2/ProviderSessionManager.test.ts",
  "apps/server/src/policy/ManagedPolicy.test.ts",
  "apps/server/src/serverLogger.test.ts",
  "apps/server/src/serverSettings.test.ts",
  "apps/server/src/ws.test.ts",
  "apps/web/src/components/settings/SettingInheritance.test.ts",
  "apps/web/src/components/settings/settingsSearch.test.ts",
  "apps/web/src/lib/runtime.test.ts",
  "apps/web/src/state/server.test.ts",
  "packages/contracts/src/server.test.ts",
  "packages/provider-core/src/server/orchestrationInstructions.test.ts",
  "packages/provider-core/src/server/runtimeInstructions.test.ts",
  "packages/provider-muse/src/server/adapter.test.ts",
  "scripts/dev-runner.test.ts",
];

/**
 * Pure telemetry/agent-feedback contract schemas: the whole exported schema is
 * stripped (not a parity target). Keyed by file name under packages/contracts/src.
 */
export const STRIPPED_CONTRACT_SCHEMAS = {
  "agentFeedback.ts": [
    "AgentFeedbackAnswerInput",
    "AgentFeedbackKind",
    "AgentFeedbackPreview",
    "AgentFeedbackRequestError",
    "AgentFeedbackRequestStatus",
    "AgentFeedbackTrace",
  ],
  "settings.ts": ["AgentFeedbackMode", "TelemetryTier", "ObservabilitySettings"],
  "relay.ts": ["RelayMobileTelemetrySignal"],
  "server.ts": [
    "ClientErrorSource",
    "OtlpEndpointCheckInput",
    "OtlpEndpointCheckResult",
    "OtlpEndpointSource",
    "OtlpSignal",
    "ServerReportClientErrorInput",
    "ServerSetTelemetryTierInput",
    "ServerTelemetryStatus",
    "TelemetryLockSource",
    "TelemetryLockedError",
  ],
};

/** Whole contract files that are telemetry/agent-feedback only. */
export const STRIPPED_CONTRACT_FILES = [
  "packages/contracts/src/agentFeedback.ts",
];

export const STRIPPED_SCHEMA_SET = new Set(
  Object.values(STRIPPED_CONTRACT_SCHEMAS).flat(),
);

export function isStrippedSchema(schemaName) {
  return STRIPPED_SCHEMA_SET.has(schemaName);
}

/**
 * Mixed contract schemas that keep most fields but have telemetry/OTLP/agent-feedback
 * fields stripped. Paths are relative to the schema's top-level object; Blood's
 * parity runner must ignore/remove these paths when comparing wire values.
 */
export const STRIPPED_FIELDS_BY_SCHEMA = {
  ClientServerSettingsPatch: ["agentFeedback", "observability"],
  ClientSettingsSchema: ["telemetryTier", "telemetryTierUpdatedAt"],
  DesktopBackendBootstrap: [
    "otlpTracesUrl",
    "otlpMetricsUrl",
    "otlpLogsUrl",
    "desktopTelemetryFd",
    "desktopTelemetryControlFd",
  ],
  ExecutionEnvironmentCapabilities: ["otlpEndpointCheck", "agentFeedback", "telemetryTiers"],
  ManagedPolicyLimits: ["telemetry"],
  ManagedPolicySummaryLimits: ["telemetry"],
  ServerConfigSettingsUpdatedPayload: ["telemetry", "relayTracingAllowed"],
  ServerObservability: [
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
  ServerSettings: ["agentFeedback", "telemetryTier", "telemetryTierUpdatedAt", "observability"],
  ServerSettingsFullWire: [
    "agentFeedback",
    "telemetryTier",
    "telemetryTierUpdatedAt",
    "observability",
  ],
  ServerSettingsPatch: ["agentFeedback", "telemetryTier", "telemetryTierUpdatedAt", "observability"],
  ShellEnvironmentPatch: ["DO_NOT_TRACK", "T3CODE_TELEMETRY_ENABLED", "T3CODE_TELEMETRY_TIER"],
};

/** RPC methods (WS_METHODS / ORCHESTRATION_V2_WS_METHODS values) stripped from the port. */
export const STRIPPED_RPC_METHODS = {
  "agentFeedback.answerRequest": "Agent-feedback telemetry answer workflow (F-SETTINGS-05).",
  "server.checkOtlpEndpoint": "OTLP export endpoint connectivity check (F-SETTINGS-05).",
  "server.reportClientError": "Automatic client error report to analytics (F-SETTINGS-05).",
  "server.setTelemetryTier": "Telemetry tier selection/fleet sync (F-SETTINGS-05).",
};

/** Persistence migrations and tables stripped with agent-feedback telemetry. */
export const STRIPPED_MIGRATIONS = {
  108: "Creates agent_feedback telemetry table (F-SETTINGS-05).",
  121: "Adds agent_feedback.error_code column (F-SETTINGS-05).",
};

export const STRIPPED_TABLES = {
  agent_feedback: {
    migrations: [108, 121],
    reason: "Agent-feedback telemetry store (F-SETTINGS-05); ignore for Blood schema parity.",
  },
};

export const LOCAL_DIAGNOSTICS_KEPT = [
  "F-SETTINGS-06 local diagnostics (incl. self-improvement workflow): logs, local trace spans, resource telemetry (CPU/power/process/history), triage, mobile startup crash log",
  "apps/server/src/resourceTelemetry/** and apps/web ResourceTelemetryDiagnostics",
  "apps/server/src/observability local tracing/logs (BrowserTraceCollector, RpcInstrumentation, EventLoopMonitor, DefectReporter, heap snapshots) — OTLP export/check pieces stripped",
  "provider usage/limits views (packages/provider-* usageLimits, apps/web/apps/mobile usage views, client-runtime usage state)",
  "provider feedback upload (provider.uploadFeedback, threadFeedback) — user-initiated provider /feedback, not T3 telemetry",
  "capture feedback UI (gnome-extension captureFeedback, NativeCaptureFeedback)",
];

export const PROVIDER_FEEDBACK_KEPT = [
  "provider.uploadFeedback / ProviderUploadFeedback* contracts and threadFeedback client state: user-initiated provider /feedback, not T3 telemetry",
];

/** Delete dotted paths from a plain JSON value, returning the cleaned clone and removed paths. */
export function stripPathsFromValue(value, paths) {
  const removed = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { value, removed };
  }
  const clone = structuredClone(value);
  for (const dotted of paths) {
    const parts = dotted.split(".");
    let target = clone;
    let present = true;
    for (let i = 0; i < parts.length - 1; i++) {
      const next = target?.[parts[i]];
      if (!next || typeof next !== "object") {
        present = false;
        break;
      }
      target = next;
    }
    if (!present) continue;
    const leaf = parts[parts.length - 1];
    if (Object.prototype.hasOwnProperty.call(target, leaf)) {
      delete target[leaf];
      removed.push(dotted);
    }
  }
  return { value: clone, removed };
}

export function telemetryStrippingBlock(extra = {}) {
  const { compact = false, ...rest } = extra;
  const base = {
    rule: TELEMETRY_RULE,
    status: STRIPPED_STATUS,
    ...(compact ? {} : {
      features: Object.keys(STRIPPED_FEATURES),
      testFiles: STRIPPED_TEST_FILES,
      mixedTestFiles: MIXED_TELEMETRY_TEST_FILES,
      contractFiles: STRIPPED_CONTRACT_FILES,
      contractSchemas: STRIPPED_CONTRACT_SCHEMAS,
      strippedFieldsBySchema: STRIPPED_FIELDS_BY_SCHEMA,
      rpcMethods: Object.keys(STRIPPED_RPC_METHODS),
      migrations: Object.keys(STRIPPED_MIGRATIONS).map(Number),
      tables: Object.keys(STRIPPED_TABLES),
      localDiagnosticsKept: LOCAL_DIAGNOSTICS_KEPT,
      providerFeedbackKept: PROVIDER_FEEDBACK_KEPT,
    }),
  };
  return { ...base, ...rest };
}
