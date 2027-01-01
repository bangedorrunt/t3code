// Original source snapshot from apps/server/src/orchestration-v2/NotificationMailbox.ts
// (delegatedCompletionText). Pure function without Effect/Schema imports.

export function delegatedCompletionText(taskIds: ReadonlyArray<string>): string {
  return taskIds.length === 1
    ? `Delegated task finished. Read the result with task_status ${JSON.stringify({ taskId: taskIds[0] })}`
    : `Delegated tasks finished. Call task_status once per taskId in ${JSON.stringify(taskIds)}`;
}
