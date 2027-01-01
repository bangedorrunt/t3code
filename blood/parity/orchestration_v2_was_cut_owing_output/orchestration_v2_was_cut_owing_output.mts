// Original source snapshot from apps/server/src/orchestration-v2/runOutput.ts (wasCutOwingOutput).
// Pure function without Effect/Schema imports.

export function wasCutOwingOutput(run: {
  readonly status: string;
  readonly outputSchema?: unknown;
  readonly output?: unknown;
}): boolean {
  return run.status === "cancelled" && run.outputSchema !== undefined && run.output === undefined;
}
