// Original source snapshot from packages/contracts/src/baseSchemas.ts (trimUnescapedCliArgEdges).
export function trimUnescapedCliArgEdges(launchArgs: string): string {
  const start = launchArgs.trimStart();
  const trimmed = start.trimEnd();
  return trimmed.length < start.length && trimmed.endsWith("\\")
    ? start.slice(0, trimmed.length + 1)
    : trimmed;
}
