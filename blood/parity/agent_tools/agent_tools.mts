// Original source snapshot from packages/contracts/src/agentTools.ts
// (pure functions and constants, without Effect Schema imports).

const MCP_SERVER_NAME_PATTERN = /^[a-z][a-z0-9_-]*$/;
const MCP_SERVER_NAME_MAX_CHARS = 48;
/** T3's own server, which every session already gets. */
const T3_MCP_SERVER_NAME = "t3-code";
/** Reserved for T3's own servers: Codex also gets a direct-only `t3-code-direct`. */
const RESERVED_MCP_SERVER_NAMES: ReadonlySet<string> = new Set([
  T3_MCP_SERVER_NAME,
  "t3-code-direct",
]);

export type McpServerVariable = {
  readonly name: string;
  readonly value: string;
  readonly sensitive?: boolean;
  readonly valueRedacted?: boolean;
};

export type McpStdioTransport = {
  readonly type: "stdio";
  readonly command: string;
  readonly args: string[];
  readonly env: McpServerVariable[];
};

export type McpHttpTransport = {
  readonly type: "http";
  readonly url: string;
  readonly headers: McpServerVariable[];
};

export type McpServerTransport = McpStdioTransport | McpHttpTransport;

/** Variables as a provider needs them; a redacted value that never materialized is dropped. */
export function mcpServerVariableRecord(
  variables: ReadonlyArray<McpServerVariable>,
): Record<string, string> {
  const record: Record<string, string> = {};
  for (const variable of variables) {
    if (variable.valueRedacted === true && variable.value.length === 0) continue;
    record[variable.name] = variable.value;
  }
  return record;
}

/** What a row shows for a server: its command line or URL, never a secret. */
export function mcpServerTransportSummary(transport: McpServerTransport): string {
  return transport.type === "stdio"
    ? [transport.command, ...transport.args].join(" ")
    : transport.url;
}

const mcpServerNameBase = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .replace(/-+$/, "")
    .slice(0, MCP_SERVER_NAME_MAX_CHARS) || "server";

const numberedMcpServerName = (base: string, suffix: number) =>
  `${base.slice(0, MCP_SERVER_NAME_MAX_CHARS - String(suffix).length - 1)}-${suffix}`;

/** A name T3 accepts for a server an agent named `name`, unused among `taken`. */
export function suggestMcpServerName(name: string, taken: ReadonlySet<string>): string {
  const base = mcpServerNameBase(name);
  const free = (candidate: string) =>
    !taken.has(candidate) && !RESERVED_MCP_SERVER_NAMES.has(candidate);
  if (free(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = numberedMcpServerName(base, suffix);
    if (free(candidate)) return candidate;
  }
}

/** Whether `suggestMcpServerName` can pick `candidate` for a server an agent named `name`. */
export function isSuggestedMcpServerName(name: string, candidate: string): boolean {
  if (RESERVED_MCP_SERVER_NAMES.has(candidate)) return false;
  const base = mcpServerNameBase(name);
  const suffix = Number(/-(\d+)$/.exec(candidate)?.[1]);
  return candidate === base || (suffix >= 2 && candidate === numberedMcpServerName(base, suffix));
}
