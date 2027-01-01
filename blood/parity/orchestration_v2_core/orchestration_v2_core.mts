// Original source snapshot from apps/server/src/orchestration-v2:
//   ProjectionStore.ts          isSnoozed
//   ThreadSettlementService.ts  threadHasQueuedTurnStart, isAutoSettlementCandidate
//   EffectOutbox.ts             lanesForEffects
// Pure functions without Effect/Schema imports; DateTime.Utc values are ISO strings and
// epochMillis is Date.parse (the same millisecond arithmetic DateTime.toEpochMillis uses).

const epochMillis = (value: string | null | undefined): number | null =>
  value == null ? null : Date.parse(value);

/** Match client effectiveSnoozed so agents and sidebar agree. */
export function isSnoozed(thread: any, nowMs: number): boolean {
  const snoozedUntilMs = epochMillis(thread.snoozedUntil);
  if (snoozedUntilMs === null || snoozedUntilMs <= nowMs) return false;
  if ((thread.pendingGuestMessageCount ?? 0) > 0) return false;
  const snoozedAtMs = epochMillis(thread.snoozedAt);
  if (
    thread.pendingRuntimeRequest !== null &&
    (thread.pendingRuntimeRequest.kind !== "user_input" ||
      snoozedAtMs === null ||
      epochMillis(thread.pendingRuntimeRequest.createdAt)! > snoozedAtMs)
  ) {
    return false;
  }
  if (
    (thread.pendingBackgroundTasks ?? []).some(
      (task: any) =>
        task.needsUserAction === true &&
        (snoozedAtMs === null ||
          task.needsUserActionAt === undefined ||
          !(Date.parse(task.needsUserActionAt) <= snoozedAtMs)),
    )
  ) {
    return false;
  }
  const completedAtMs = epochMillis(thread.latestRunCompletedAt);
  const wokeOnError =
    thread.status === "failed" &&
    (snoozedAtMs === null || (completedAtMs !== null && completedAtMs > snoozedAtMs));
  return !wokeOnError;
}

const QUEUED_TURN_START_GRACE_MS = 2 * 60 * 1_000;

export function threadHasQueuedTurnStart(thread: any, nowMs: number): boolean {
  const messageAtMs = epochMillis(thread.latestUserMessageAt);
  if (messageAtMs === null || thread.status === "failed") return false;
  const age = nowMs - messageAtMs;
  if (Number.isNaN(age) || Math.abs(age) > QUEUED_TURN_START_GRACE_MS) return false;
  if (thread.latestRunId === null) return true;
  return [
    epochMillis(thread.latestRunRequestedAt),
    epochMillis(thread.latestRunStartedAt),
    epochMillis(thread.latestRunCompletedAt),
  ].every((value) => value === null || value < messageAtMs);
}

const isDelegatedAppThread = (thread: any): boolean =>
  thread.lineage.relationshipToParent === "subagent" || thread.delegatedFrom != null;

const backgroundWorkHoldsCompletion = (tasks: any[]): boolean =>
  tasks.some(
    (task) =>
      task.awaited === true || task.kind === "subagent" || task.kind === "background_task",
  );

const isPullRequestWatchTask = (task: any): boolean =>
  task.taskId.startsWith("pull-request-watch:");

export function isAutoSettlementCandidate(thread: any, nowMs: number): boolean {
  if (thread.archivedAt !== null || thread.settledOverride === "settled") return false;
  if (
    thread.settledOverride === "active" &&
    (thread.snoozedAt == null || !isSnoozed(thread, nowMs))
  ) {
    return false;
  }
  if (thread.pinnedAt != null || thread.autoSettleDisabledAt != null) return false;
  if (thread.pendingRuntimeRequest !== null) return false;
  if (thread.hasUnseenPermissionDenial === true && !isDelegatedAppThread(thread)) return false;
  if ((thread.pendingGuestMessageCount ?? 0) > 0) return false;
  if (thread.activityRunStatus != null) return false;
  const pendingTasks = thread.pendingBackgroundTasks ?? [];
  if (backgroundWorkHoldsCompletion(pendingTasks)) return false;
  if (pendingTasks.some(isPullRequestWatchTask)) return false;
  return !threadHasQueuedTurnStart(thread, nowMs);
}

const EFFECT_LANE_BY_TYPE: Record<string, string> = {
  "provider-turn.interrupt": "control",
  "runtime-request.respond": "control",
  "provider-session.detach": "control",
  "provider-session.apply-model-selection": "control",
  "provider-session.apply-thread-title": "control",
  "delegated-tasks.stop": "control",
  "provider-thread.rollback": "control",
  "provider-turn.start": "turns",
  "provider-turn.restart": "turns",
  "provider-turn.steer": "turns",
  "provider-runtime.continue": "turns",
  "thread-title.generate": "titles",
  "checkpoint.capture": "housekeeping",
  "scheduled-tasks.cleanup": "housekeeping",
  "terminal.cleanup": "housekeeping",
  "preview.cleanup": "housekeeping",
  "attachment.cleanup": "housekeeping",
  "thread-content.purge": "housekeeping",
};

export const lanesForEffects = (effects: ReadonlyArray<{ readonly request: { readonly type: string } }>): ReadonlyArray<string | undefined> => {
  const seen = new Set<string | undefined>();
  for (const effect of effects) {
    seen.add(EFFECT_LANE_BY_TYPE[effect.request.type]);
  }
  return Array.from(seen);
};
