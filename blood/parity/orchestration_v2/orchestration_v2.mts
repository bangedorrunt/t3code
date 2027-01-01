// Original source snapshot from packages/contracts/src/orchestrationV2.ts
// (pure functions and constants ported by the Blood unit, without Effect Schema imports).

export const WORKSPACE_MISSING_ERROR_CODE = "t3_workspace_missing";

const MISSING_WORKSPACE_MESSAGE_PREFIX =
  "This thread's workspace folder no longer exists or is not a directory: ";
const LEGACY_MISSING_WORKSPACE_MESSAGE_SUFFIX =
  ". Restore the folder at this path before retrying.";

export const missingWorkspaceMessage = (cwd: string) => MISSING_WORKSPACE_MESSAGE_PREFIX + cwd;

export function missingWorkspacePath(message: string | null | undefined): string | undefined {
  if (!message?.startsWith(MISSING_WORKSPACE_MESSAGE_PREFIX)) return undefined;
  const cwd = message.slice(MISSING_WORKSPACE_MESSAGE_PREFIX.length);
  return cwd.endsWith(LEGACY_MISSING_WORKSPACE_MESSAGE_SUFFIX)
    ? cwd.slice(0, -LEGACY_MISSING_WORKSPACE_MESSAGE_SUFFIX.length)
    : cwd;
}

export const linkOriginIsFenced = (origin: any) =>
  origin.access !== "full-access" && origin.adopted !== true;

export const isMovedThreadId = (threadId: string) => threadId.startsWith("thread:import:");

export const sideChatContextThreadId = (lineage: any) =>
  lineage.sideChat === true ? lineage.parentThreadId : (lineage.sideChatContextThreadId ?? null);

export const isListedThreadLineage = (lineage: any): boolean =>
  lineage.relationshipToParent !== "subagent" &&
  lineage.sideChat !== true &&
  lineage.workflowStep !== true;

export const isDelegatedAppThread = (thread: any): boolean =>
  thread.lineage.relationshipToParent === "subagent" || thread.delegatedFrom != null;

export function isProviderNativeSubagentThread(thread: any): boolean {
  return thread.lineage.relationshipToParent === "subagent" && thread.creationSource === "provider";
}

export const IDLE_COMPACTION_TEXT = "/compact";
export const ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES = [
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
] as const;

export const RUN_STOPPED_BY_USER_REASON = "Stopped by user";
export const RUN_STOPPED_BY_PROVIDER_REASON = "Stopped by the provider";

export const CHECKPOINT_TOO_LARGE_NOTICE =
  "Checkpoint skipped: over 256 MB of new data in a project folder. Its changes in this turn can't be shown as a diff, and a rewind may not restore it. To save checkpoints again, add large build or cache folders to .gitignore.";

export const ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE = "workspace_preparation_failed";
export const SKILL_REQUIRES_NEW_TURN_CODE = "skill_requires_new_turn";
export const ORCHESTRATION_V2_BACKGROUND_WORK_RUNNING_CODE = "background_work_running";
export const TOOL_STOPPED_AWAITING_APPROVAL = "awaiting-approval";

export function isCompactionCommandMessage(message: any): boolean {
  return (
    message.role === "user" &&
    message.text.trim().toLowerCase() === IDLE_COMPACTION_TEXT &&
    (message.attachments?.length ?? 0) === 0
  );
}

export type OrchestrationV2GoalCommand =
  | { readonly type: "show" }
  | { readonly type: "clear" }
  | { readonly type: "pause" }
  | { readonly type: "resume" }
  | { readonly type: "set"; readonly objective: string };

export function parseGoalCommand(message: any): OrchestrationV2GoalCommand | null {
  if ((message.attachments?.length ?? 0) > 0) return null;
  const match = /^\/goal(?:\s+([\s\S]*))?$/u.exec(message.text.trim());
  if (match === null) return null;
  const argument = (match[1] ?? "").trim();
  switch (argument.toLowerCase()) {
    case "":
    case "edit":
      return { type: "show" };
    case "clear":
      return { type: "clear" };
    case "pause":
      return { type: "pause" };
    case "resume":
      return { type: "resume" };
    default:
      return { type: "set", objective: argument };
  }
}

export function idleCompactionOf(message: any): string | undefined {
  if (!isCompactionCommandMessage(message)) return undefined;
  if (message.idleCompaction !== undefined) return message.idleCompaction;
  return message.createdBy === "agent" && message.creationSource === "server"
    ? "beforeCacheExpires"
    : undefined;
}

export function orchestrationV2SubagentDisplayStatus(subagent: any): string {
  return subagent.status === "idle" && subagent.parked === true ? "waiting" : subagent.status;
}

const NATIVE_SUBAGENT_STOP_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "githubCopilot"]);

export const canStopNativeSubagent = (subagent: any) =>
  subagent.origin === "provider_native" &&
  NATIVE_SUBAGENT_STOP_DRIVERS.has(subagent.driver) &&
  subagent.runId !== null &&
  subagent.nativeTaskRef?.strength === "strong" &&
  subagent.nativeTaskRef.nativeId !== null;

export function isOrchestrationV2WorkActive(status: string): boolean {
  return status === "pending" || status === "running" || status === "waiting";
}

export function isDeliveredProviderTurn(turn: any): boolean {
  return turn.promptDropped !== true;
}

export function latestProviderTurnForAttempt(providerTurns: ReadonlyArray<any>, attemptId: string | null | undefined): any | undefined {
  let latest: any | undefined;
  for (const turn of providerTurns) {
    if (attemptId == null || turn.runAttemptId !== attemptId) continue;
    if (latest === undefined || turn.ordinal > latest.ordinal) latest = turn;
  }
  return latest;
}

export function isQueuedProviderThreadPlaceholder(providerThread: any): boolean {
  return (
    providerThread.status === "not_loaded" &&
    providerThread.firstRunOrdinal === null &&
    providerThread.nativeThreadRef === null &&
    providerThread.providerSessionId === null
  );
}

export function isIntermediateCheckpointBaseline(checkpoint: any): boolean {
  return (
    checkpoint.appRunOrdinal === null &&
    checkpoint.runId === null &&
    checkpoint.ordinalWithinScope > 0
  );
}

export function repositoryRewindCheckpoint(checkpoints: ReadonlyArray<any>, targetOrdinal: number): any | null {
  let first: any | undefined;
  for (const checkpoint of checkpoints) {
    if (checkpoint.status !== "ready" || checkpoint.ordinalWithinScope < targetOrdinal) continue;
    if (first === undefined || checkpoint.ordinalWithinScope < first.ordinalWithinScope)
      first = checkpoint;
  }
  if (first === undefined) return null;
  if (first.ordinalWithinScope !== targetOrdinal && first.runId !== null) return null;
  const end = first.ordinalWithinScope;
  const unrecorded = checkpoints.some(
    (checkpoint) =>
      checkpoint.runId !== null &&
      (checkpoint.status === "error" || checkpoint.status === "missing") &&
      checkpoint.ordinalWithinScope > targetOrdinal &&
      checkpoint.ordinalWithinScope < end,
  );
  return unrecorded ? null : first;
}

export const latestResultCompletedAt = (shell: any) =>
  (shell.latestRunQuiet === true ? shell.lastResultAt : shell.latestRunCompletedAt) ?? null;

const LIVE_SHELL_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

export function isLiveSubagentShell(thread: any): boolean {
  return (
    (thread.activityRunStatus ?? null) !== null ||
    LIVE_SHELL_STATUSES.has(thread.status) ||
    thread.pendingRuntimeRequest !== null ||
    (thread.pendingBackgroundTasks?.length ?? 0) > 0
  );
}

export function orchestrationV2RunWorkStartedAt(run: any): any {
  return run.workStartedAt ?? run.startedAt ?? run.requestedAt;
}

const knownDomainEventTypes: ReadonlySet<string> = new Set([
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
]);

export function isKnownOrchestrationV2EventType(type: string): boolean {
  return knownDomainEventTypes.has(type);
}
