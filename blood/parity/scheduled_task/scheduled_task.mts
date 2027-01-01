// Original source snapshot from packages/contracts/src/scheduledTask.ts
// (pure functions and constants, without Effect Schema imports).

export const MIN_SCHEDULED_TASK_INTERVAL_MS = 60_000;
export const MAX_WEBHOOK_DELIVERY_AGE_MINUTES = 24 * 60;
export const MAX_WEBHOOK_FILTERS = 16;

export type ScheduledTaskRunStatus = "never" | "running" | "succeeded" | "failed";
export type ScheduledTaskSendMode = "queue" | "auto";
export type ScheduledTaskThreadMode = "new_thread" | "continue" | "fresh_session";

/** Older tasks can store intervals shorter than the scheduler allows. */
export function scheduledTaskEffectiveIntervalMs(everyMs: number): number {
  return Math.max(everyMs, MIN_SCHEDULED_TASK_INTERVAL_MS);
}

export function isWebhookDedupeTemplate(template: string): boolean {
  const placeholders = /\{\{([^{}]*)\}\}/g;
  const matches = [...template.matchAll(placeholders)];
  const remainder = template.replace(placeholders, "");
  return (
    matches.length > 0 &&
    matches.every(([, expression]) =>
      /^(?:(?:body|headers|query)(?:\.\s*[^.\s][^.]*)*|request)$/.test(expression!.trim()),
    ) &&
    !remainder.includes("{{") &&
    !remainder.includes("}}")
  );
}

/** Servers before thread modes omit it; their bound tasks continue the conversation. */
export function scheduledTaskThreadMode(
  task: { readonly threadId: string | null; readonly threadMode?: ScheduledTaskThreadMode },
): ScheduledTaskThreadMode {
  return task.threadMode ?? (task.threadId === null ? "new_thread" : "continue");
}

/** The mode a run sends with. Only a continuing conversation has a turn to join; the rest queue. */
export function scheduledTaskEffectiveSendMode(
  task: { readonly threadId: string | null; readonly threadMode?: ScheduledTaskThreadMode; readonly sendMode: ScheduledTaskSendMode },
): ScheduledTaskSendMode {
  return scheduledTaskThreadMode(task) === "continue" ? task.sendMode : "queue";
}

/** The last run's status, or `queued` while its accepted message still waits behind a turn. */
export const reportedScheduledRunStatus = (
  task: { readonly lastRunStatus: ScheduledTaskRunStatus; readonly lastRunQueued?: boolean; readonly lastRunInProgress?: boolean },
): ScheduledTaskRunStatus | "queued" =>
  task.lastRunStatus !== "succeeded"
    ? task.lastRunStatus
    : task.lastRunQueued === true
      ? "queued"
      : task.lastRunInProgress === true
        ? "running"
        : "succeeded";
