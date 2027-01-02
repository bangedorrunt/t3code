// Original source snapshot from apps/server/src/orchestration-v2/TurnItemPositionStore.ts (positionInput).
// Pure function without Effect/Schema imports.

export function positionInput(item: any, runOrdinal: any, moveToEnd: any): any {
  return {
    threadId: item.threadId,
    turnItemId: item.id,
    runId: item.runId,
    // Queued steers keep their submission order until their run starts (see Orchestrator).
    keepExisting: item.status === "pending",
    moveToEnd,
    ...(runOrdinal === undefined ? {} : { runOrdinal }),
    // A request that belongs to no run, its reply, and a failed delivery of that reply are
    // news. Clients would take a position ahead of the first run for history they have not
    // loaded, and drop it.
    ...(item.runId === null &&
    item.nodeId !== null &&
    (item.type === "approval_request" ||
      item.type === "user_input_request" ||
      item.type === "user_message" ||
      item.type === "error")
      ? { placement: "newest_run" as const }
      : {}),
  };
}
