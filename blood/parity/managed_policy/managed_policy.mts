// Original source snapshot from packages/contracts/src/managedPolicy.ts
// (pure functions and constants, without Effect Schema imports).

export const RuntimeMode = {
  literals: ["approval-required", "auto-accept-edits", "auto", "full-access"] as const,
};
export type RuntimeMode = (typeof RuntimeMode.literals)[number];

export type ManagedPolicySummary = {
  readonly organization: string;
  readonly supportUrl?: string | undefined;
  readonly lockedSettings: ReadonlyArray<string>;
  readonly limits?: ManagedPolicyLimits | undefined;
};

export type ManagedPolicyLimits = {
  readonly maxRuntimeMode?: RuntimeMode | undefined;
  readonly clients?: ReadonlyArray<"desktop" | "local-browser" | "remote"> | undefined;
  readonly connect?: boolean | undefined;
  readonly webhookTasks?: boolean | undefined;
  readonly telemetry?: boolean | undefined;
  readonly browserCookieImport?: boolean | undefined;
  readonly previewTunnel?: boolean | undefined;
  readonly worktreeLayoutCommands?: boolean | undefined;
  readonly linkedEnvironments?: boolean | undefined;
  readonly mcpGateway?: boolean | undefined;
  readonly providers?: { readonly allowedDrivers?: ReadonlyArray<string> | undefined } | undefined;
  readonly updates?: { readonly mode: "auto" | "off" } | undefined;
};

export function managedUpdatesMessage(organization: string): string {
  return `${organization} manages T3 Code updates.`;
}

export function managedNightlyDeniedMessage(organization: string): string {
  return `${managedUpdatesMessage(organization)} Only stable releases can be installed.`;
}

export function isManagedSettingPath(
  summary: Pick<ManagedPolicySummary, "lockedSettings"> | undefined,
  path: string,
): boolean {
  if (summary === undefined) return false;
  return summary.lockedSettings.some(
    (locked) => locked === path || locked.startsWith(`${path}.`) || path.startsWith(`${locked}.`),
  );
}

export function managedPolicyDeniedMessage(organization: string, capability: string): string {
  return `${organization}'s policy does not allow ${capability}.`;
}

const RUNTIME_MODE_LABELS: Record<RuntimeMode, string> = {
  "approval-required": "Supervised",
  "auto-accept-edits": "Auto-accept edits",
  auto: "Auto",
  "full-access": "Full access",
};

export function managedRuntimeModeCeilingMessage(organization: string, ceiling: RuntimeMode) {
  return `${organization} limits threads to ${RUNTIME_MODE_LABELS[ceiling]}.`;
}

function isRuntimeModeAbove(mode: RuntimeMode, ceiling: RuntimeMode | undefined): boolean {
  if (ceiling === undefined) return false;
  return RuntimeMode.literals.indexOf(mode) > RuntimeMode.literals.indexOf(ceiling);
}

export function managedRuntimeModeDenial(
  summary: ManagedPolicySummary | undefined,
  mode: RuntimeMode,
): string | undefined {
  const ceiling = summary?.limits?.maxRuntimeMode;
  return summary !== undefined && ceiling !== undefined && isRuntimeModeAbove(mode, ceiling)
    ? managedRuntimeModeCeilingMessage(summary.organization, ceiling)
    : undefined;
}

export function clampManagedRuntimeMode(
  summary: ManagedPolicySummary | undefined,
  mode: RuntimeMode,
  modes: ReadonlyArray<RuntimeMode> = RuntimeMode.literals,
): RuntimeMode | undefined {
  const ceiling = summary?.limits?.maxRuntimeMode;
  if (!isRuntimeModeAbove(mode, ceiling)) return mode;
  return modes.findLast((candidate) => !isRuntimeModeAbove(candidate, ceiling));
}

const CAPABILITY_LABELS = {
  remoteClients: "connecting from other devices",
  connect: "T3 Connect",
  webhookTasks: "webhook tasks",
  browserCookieImport: "importing browser cookies",
  previewTunnel: "opening this machine's local servers on other devices",
  worktreeLayoutCommands: "project worktree layout commands",
  linkedEnvironments: "linked environments",
  mcpGateway: "the MCP gateway",
} as const;

export function managedCapabilityDenial(
  summary: ManagedPolicySummary | undefined,
  capability: keyof typeof CAPABILITY_LABELS,
): string | undefined {
  const limits = summary?.limits;
  if (summary === undefined || limits === undefined) return undefined;
  const denied =
    capability === "remoteClients"
      ? limits.clients !== undefined && !limits.clients.includes("remote")
      : limits[capability] === false;
  return denied
    ? managedPolicyDeniedMessage(summary.organization, CAPABILITY_LABELS[capability])
    : undefined;
}

export function allowsPreviewTunnel(config: {
  readonly settings: { readonly enablePreviewTunnel: boolean };
  readonly managedPolicy?: ManagedPolicySummary | undefined;
}): boolean {
  return (
    config.settings.enablePreviewTunnel && config.managedPolicy?.limits?.previewTunnel !== false
  );
}

export function isManagedDriverAllowed(
  summary: ManagedPolicySummary | undefined,
  driver: string,
): boolean {
  const allowed = summary?.limits?.providers?.allowedDrivers;
  return allowed === undefined || allowed.includes(driver);
}

export function managedUpdatesDenial(summary: ManagedPolicySummary | undefined) {
  return summary?.limits?.updates?.mode === "off"
    ? managedUpdatesMessage(summary.organization)
    : undefined;
}
