#!/usr/bin/env node
// Port of apps/server/scripts/acp-replay-agent.ts (Blood test harness fake agent).
// Replays a recorded ACP transcript (NDJSON) over stdio JSON-RPC. Environment:
//   T3_ACP_REPLAY_TRANSCRIPT       base64-encoded transcript NDJSON
//   T3_ACP_REPLAY_TRANSCRIPT_PATH  path to transcript NDJSON (instead of base64)
//   T3_ACP_REPLAY_STATUS_PATH      path for atomic progress/failure status JSON (required)
//   T3_ACP_REPLAY_WORKSPACE        substituted for <workspace> placeholders
import * as NodeFS from "node:fs";
import * as NodeReadline from "node:readline";

const encodedTranscript = process.env.T3_ACP_REPLAY_TRANSCRIPT;
const transcriptPath = process.env.T3_ACP_REPLAY_TRANSCRIPT_PATH;
const statusPath = process.env.T3_ACP_REPLAY_STATUS_PATH;
const replayWorkspace = process.env.T3_ACP_REPLAY_WORKSPACE ?? process.cwd();

if ((encodedTranscript === undefined && transcriptPath === undefined) || statusPath === undefined) {
  process.stderr.write("ACP replay requires transcript and status environment variables.\n");
  process.exit(2);
}

const replayStatusPath = statusPath;
function parseTranscript(text) {
  const trimmed = text.trim();
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed !== null && typeof parsed === "object" && Array.isArray(parsed.entries)) return parsed;
  } catch {
    // Fall through to NDJSON decoding.
  }
  const lines = trimmed.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) throw new Error("ACP replay transcript is empty");
  const header = JSON.parse(lines[0]);
  if (header.type !== "transcript_start") throw new Error("ACP replay transcript requires a transcript_start header");
  return {
    scenario: header.scenario,
    metadata: header.metadata,
    entries: lines.slice(1).map((line) => JSON.parse(line)),
  };
}

const transcript = parseTranscript(
  transcriptPath === undefined
    ? Buffer.from(encodedTranscript ?? "", "base64").toString("utf8")
    : NodeFS.readFileSync(transcriptPath, "utf8"),
);

function resumedCursor() {
  try {
    const previous = JSON.parse(NodeFS.readFileSync(replayStatusPath, "utf8"));
    const resumeAt = typeof previous.cursor === "number" ? previous.cursor : 0;
    return previous.failure === undefined && transcript.entries[resumeAt - 1]?.type === "runtime_exit"
      ? resumeAt
      : 0;
  } catch {
    return 0;
  }
}

let cursor = resumedCursor();
let stopped = false;
let nextAgentRequestId = 1;
const pendingClientRequestIds = new Map();
const pendingAgentRequestMethods = new Map();

function writeStatus(failure) {
  const temporaryStatusPath = `${replayStatusPath}.${process.pid}.tmp`;
  NodeFS.writeFileSync(
    temporaryStatusPath,
    JSON.stringify({
      scenario: transcript.scenario,
      cursor,
      total: transcript.entries.length,
      ...(failure === undefined ? {} : { failure }),
    }),
    "utf8",
  );
  NodeFS.renameSync(temporaryStatusPath, replayStatusPath);
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const record = value;
    return `{${Object.keys(record)
      .toSorted()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function expandExpectedString(value) {
  return value.replaceAll("<workspace>", () => replayWorkspace);
}

function matchesExpected(expected, actual) {
  if (expected === "<any>") return true;
  if (typeof expected === "string" && typeof actual === "string") {
    const expanded = expandExpectedString(expected);
    if (!expanded.includes("<any>")) return expanded === actual;
    const parts = expanded.split("<any>");
    let offset = 0;
    for (const part of parts) {
      const index = actual.indexOf(part, offset);
      if (index === -1) return false;
      offset = index + part.length;
    }
    return true;
  }
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      expected.length === actual.length &&
      expected.every((entry, index) => matchesExpected(entry, actual[index]))
    );
  }
  if (typeof expected === "object" && expected !== null) {
    if (typeof actual !== "object" || actual === null || Array.isArray(actual)) return false;
    const expectedKeys = Object.keys(expected).toSorted();
    const actualKeys = Object.keys(actual).toSorted();
    return (
      stableStringify(expectedKeys) === stableStringify(actualKeys) &&
      expectedKeys.every((key) => matchesExpected(expected[key], actual[key]))
    );
  }
  return Object.is(expected, actual);
}

function stopWithFailure(detail, actual) {
  if (stopped) return;
  stopped = true;
  const entry = transcript.entries[cursor];
  const failure = {
    detail,
    cursor,
    expected: entry,
    ...(actual === undefined ? {} : { actual }),
  };
  writeStatus(failure);
  process.stderr.write(`ACP replay mismatch: ${JSON.stringify(failure)}\n`);
  process.exitCode = 1;
  process.stdin.pause();
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function pendingClientRequestId(method) {
  const ids = pendingClientRequestIds.get(method);
  const id = ids?.shift();
  if (ids !== undefined && ids.length === 0) pendingClientRequestIds.delete(method);
  return id;
}

function logicalIncoming(message) {
  if (typeof message.method === "string") {
    return {
      kind:
        message.id === undefined || message.id === null || message.id === ""
          ? "notification"
          : "request",
      method: message.method,
      ...(message.params === undefined ? {} : { params: message.params }),
    };
  }
  if (message.id === undefined || message.id === null) return undefined;
  const method = pendingAgentRequestMethods.get(String(message.id));
  if (method === undefined) return undefined;
  return {
    kind: "response",
    method,
    ...(message.result === undefined ? {} : { result: message.result }),
    ...(message.error === undefined ? {} : { error: message.error }),
  };
}

function materializeInbound(value) {
  if (typeof value === "string") return expandExpectedString(value);
  if (Array.isArray(value)) return value.map(materializeInbound);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, materializeInbound(entry)]),
  );
}

function inboundMessage(recorded) {
  const frame = materializeInbound(recorded);
  switch (frame.kind) {
    case "notification":
      return {
        jsonrpc: "2.0",
        method: frame.method,
        ...(frame.params === undefined ? {} : { params: frame.params }),
      };
    case "request": {
      const id = nextAgentRequestId;
      nextAgentRequestId += 1;
      pendingAgentRequestMethods.set(String(id), frame.method);
      return {
        jsonrpc: "2.0",
        id,
        method: frame.method,
        ...(frame.params === undefined ? {} : { params: frame.params }),
        headers: [],
      };
    }
    case "response": {
      const id = pendingClientRequestId(frame.method);
      if (id === undefined) {
        stopWithFailure(`No pending client request for ${frame.method}`, frame);
        return undefined;
      }
      return {
        jsonrpc: "2.0",
        id,
        ...(frame.result === undefined ? {} : { result: frame.result }),
        ...(frame.error === undefined ? {} : { error: frame.error }),
      };
    }
    default:
      return undefined;
  }
}

function flushInbound() {
  const messages = [];
  while (!stopped) {
    const entry = transcript.entries[cursor];
    if (entry === undefined || entry.type === "expect_outbound") break;
    if (entry.type === "runtime_exit") {
      if (entry.status !== "success" && entry.status !== "cancelled") {
        stopWithFailure(`Recorded runtime exit was ${entry.status ?? "unknown"}`, entry.error);
        break;
      }
      cursor += 1;
      if (cursor < transcript.entries.length) break;
      continue;
    }
    const frame = entry.frame;
    if (
      typeof frame !== "object" ||
      frame === null ||
      !["notification", "request", "response"].includes(frame.kind) ||
      typeof frame.method !== "string"
    ) {
      stopWithFailure("Invalid emit_inbound logical ACP frame", entry.frame);
      break;
    }
    const message = inboundMessage(frame);
    if (message === undefined) break;
    messages.push(message);
    cursor += 1;
  }
  if (!stopped) writeStatus();
  messages.forEach(send);
}

function handleMessage(message) {
  if (stopped) return;
  const actual = logicalIncoming(message);
  if (actual === undefined) {
    stopWithFailure("Could not identify outbound ACP frame", message);
    return;
  }
  const entry = transcript.entries[cursor];
  if (entry?.type !== "expect_outbound" || !matchesExpected(entry.frame, actual)) {
    stopWithFailure("Unexpected outbound ACP frame", actual);
    if (actual.kind === "request" && message.id !== undefined && message.id !== null) {
      send({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32603, message: "ACP replay frame mismatch" },
      });
    }
    return;
  }
  if (actual.kind === "request" && message.id !== undefined && message.id !== null) {
    const pending = pendingClientRequestIds.get(actual.method) ?? [];
    pending.push(message.id);
    pendingClientRequestIds.set(actual.method, pending);
  } else if (actual.kind === "response" && message.id !== undefined && message.id !== null) {
    pendingAgentRequestMethods.delete(String(message.id));
  }
  cursor += 1;
  flushInbound();
}

flushInbound();

const input = NodeReadline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", (line) => {
  if (stopped || line.trim().length === 0) return;
  try {
    handleMessage(JSON.parse(line));
  } catch (cause) {
    stopWithFailure("Failed to decode outbound ACP JSON-RPC", String(cause));
  }
});

input.on("close", () => {
  const processEnded = transcript.entries[cursor - 1]?.type === "runtime_exit";
  if (!stopped && cursor !== transcript.entries.length && !processEnded) {
    stopWithFailure("ACP replay input closed before transcript completion");
  }
});
