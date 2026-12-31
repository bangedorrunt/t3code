import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { it } from "@effect/vitest";
import type { ProviderReplayTranscript } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";

import { materializeReplayTranscriptWorkspace } from "@t3tools/provider-testing/replayTranscript";
import { FX_SUPPORTED_RUNTIME_MODES } from "@t3tools/provider-fx/testing";

import { AcpRegistryOrchestratorReplayHarness } from "./src/orchestration-v2/Adapters/AcpRegistryAdapter.testkit.ts";
import { ClaudeOrchestratorReplayHarness } from "./src/orchestration-v2/Adapters/ClaudeAdapter.testkit.ts";
import { CodexOrchestratorReplayHarness } from "./src/orchestration-v2/Adapters/CodexAdapter.testkit.ts";
import { CursorOrchestratorReplayHarness } from "./src/orchestration-v2/Adapters/CursorAdapter.testkit.ts";
import { FxOrchestratorReplayHarness } from "./src/orchestration-v2/Adapters/FxAdapter.testkit.ts";
import { KiroOrchestratorReplayHarness } from "./src/orchestration-v2/Adapters/KiroAdapter.testkit.ts";
import {
  materializeMuseReplayWorkspace,
  MuseOrchestratorReplayHarness,
} from "./src/orchestration-v2/Adapters/MuseAdapter.testkit.ts";
import { OpenCodeOrchestratorReplayHarness } from "./src/orchestration-v2/Adapters/OpenCodeAdapter.testkit.ts";
import {
  OPENCODE2_HTTP_PROTOCOL,
  OpenCode2OrchestratorReplayHarness,
} from "./src/orchestration-v2/Adapters/OpenCode2Adapter.testkit.ts";
import { PiOrchestratorReplayHarness } from "./src/orchestration-v2/Adapters/PiAdapter.testkit.ts";
import { providerRuntimeMode } from "./src/orchestration-v2/RuntimePolicy.ts";
import { ORCHESTRATOR_REPLAY_FIXTURES } from "./testkit/fixtures/index.ts";
import {
  readReplayFixtureTranscript,
  runReplayFixture,
} from "./testkit/ProviderReplayFixtures.ts";

type Fixture = (typeof ORCHESTRATOR_REPLAY_FIXTURES)[number];
type ProviderVariant = Fixture["providers"][number];

const DRIVER_FILTER = "__PARITY_CAPTURE_DRIVER__";

const HARNESSES: Record<string, unknown> = {
  acpRegistry: AcpRegistryOrchestratorReplayHarness,
  claudeAgent: ClaudeOrchestratorReplayHarness,
  codex: CodexOrchestratorReplayHarness,
  cursor: CursorOrchestratorReplayHarness,
  fx: FxOrchestratorReplayHarness,
  kiro: KiroOrchestratorReplayHarness,
  muse: MuseOrchestratorReplayHarness,
  opencode: OpenCodeOrchestratorReplayHarness,
  pi: PiOrchestratorReplayHarness,
};

const outDir = process.env.PARITY_CAPTURE_DIR;
if (!outDir) throw new Error("PARITY_CAPTURE_DIR is required");
const fullSet = new Set(
  (process.env.PARITY_CAPTURE_FULL ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean),
);
const eventsSet = new Set(
  (process.env.PARITY_CAPTURE_EVENTS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean),
);
fs.mkdirSync(outDir, { recursive: true });

function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`).join(",")}}`;
}

const sha256 = (text: string) => crypto.createHash("sha256").update(text).digest("hex");

const WORKSPACE_RE =
  /(?:\/private)?\/var\/folders\/[^"\s]*?\/t3-orchestrator-v2-[^"\s/]+-[A-Za-z0-9]+|\/tmp\/t3-orchestrator-v2-[^"\s/]+-[A-Za-z0-9]+/g;

function normalizeStrings(value: unknown, idMap: Map<string, string>): unknown {
  if (typeof value === "string") {
    let out = value.replace(WORKSPACE_RE, "<workspace>");
    for (const [id, replacement] of idMap) {
      if (out.includes(id)) out = out.split(id).join(replacement);
    }
    return out;
  }
  if (Array.isArray(value)) return value.map((item) => normalizeStrings(item, idMap));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = normalizeStrings(inner, idMap);
    }
    return out;
  }
  return value;
}

const renameRecordedThread =
  (recordedScenario: string, scenario: string) =>
  (transcript: ProviderReplayTranscript): ProviderReplayTranscript => ({
    ...transcript,
    entries: transcript.entries.map((entry) =>
      entry.type === "expect_outbound" &&
      Predicate.isObject(entry.frame) &&
      entry.frame.method === "thread/name/set" &&
      Predicate.isObject(entry.frame.params) &&
      entry.frame.params.name === `Replay fixture: ${recordedScenario}`
        ? {
            ...entry,
            frame: {
              ...entry.frame,
              params: { ...entry.frame.params, name: `Replay fixture: ${scenario}` },
            },
          }
        : entry,
    ),
  });

const runVariant = (fixture: Fixture, provider: ProviderVariant) =>
  Effect.gen(function* () {
    const driver = String(provider.driver);
    let harness = HARNESSES[driver] as never;
    let buildInput = fixture.buildInput;
    const extra: Record<string, unknown> = {};
    if (driver === "opencode") {
      const transcript = yield* readReplayFixtureTranscript(provider.transcriptFile);
      harness = (
        transcript.protocol === OPENCODE2_HTTP_PROTOCOL
          ? OpenCode2OrchestratorReplayHarness
          : OpenCodeOrchestratorReplayHarness
      ) as never;
    }
    if (driver === "codex") {
      extra.materializeWorkspace = (transcript: ProviderReplayTranscript, workspace: string) =>
        Effect.succeed(materializeReplayTranscriptWorkspace(transcript, workspace));
      const recordedScenario = (provider as { recordedScenario?: string }).recordedScenario;
      if (recordedScenario !== undefined) {
        extra.transformTranscript = renameRecordedThread(recordedScenario, fixture.name);
      }
    }
    if (driver === "fx") {
      buildInput = () => {
        const fixtureInput = fixture.buildInput();
        return {
          ...fixtureInput,
          runtimeMode: providerRuntimeMode(
            fixtureInput.runtimeMode ?? "full-access",
            FX_SUPPORTED_RUNTIME_MODES,
          ),
        };
      };
    }
    if (driver === "muse") {
      extra.materializeWorkspace = materializeMuseReplayWorkspace;
    }
    const result = yield* runReplayFixture({
      fixtureName: fixture.name,
      buildInput,
      driver: provider,
      harness,
      ...extra,
    } as never);
    return result;
  }).pipe(Effect.provide(NodeCrypto.layerSecureRandom));

const variants = ORCHESTRATOR_REPLAY_FIXTURES.flatMap((fixture) =>
  fixture.providers.map((provider) => ({ fixture, provider })),
).filter(({ provider }) => String(provider.driver) === DRIVER_FILTER);

it.effect.each(
  variants.map(({ fixture, provider }) => [
    fixture.name,
    String(provider.driver),
    fixture,
    provider,
  ] as const),
)("captures %s/%s replay golden", ([fixtureName, driverName, fixture, provider]) =>
  runVariant(fixture, provider).pipe(
    Effect.tap((result) =>
      Effect.sync(() => {
        const key = `${fixtureName}__${driverName}`;
        const idMap = new Map<string, string>();
        result.domainEvents.forEach((event, index) => {
          idMap.set(event.id, `event:${String(index + 1).padStart(4, "0")}`);
        });
        const domainEvents = normalizeStrings(result.domainEvents, idMap);
        const projections = [...result.projections.entries()]
          .map(([threadId, projection]) => ({
            threadId: normalizeStrings(threadId, idMap),
            projection: normalizeStrings(projection, idMap),
          }))
          .sort((a, b) => String(a.threadId).localeCompare(String(b.threadId)));
        const shellSnapshot = normalizeStrings(result.shellSnapshot, idMap);
        const eventTypes = result.domainEvents.map((event) => event.type);
        const typeCounts: Record<string, number> = {};
        for (const type of eventTypes) typeCounts[type] = (typeCounts[type] ?? 0) + 1;

        const fingerprint = {
          fixture: fixtureName,
          driver: driverName,
          eventCount: domainEvents.length,
          eventTypes: typeCounts,
          eventTypeSequence: eventTypes,
          projectionsCount: projections.length,
          domainEventsSha256: sha256(canonicalizeJson(domainEvents)),
          projectionsSha256: sha256(canonicalizeJson(projections)),
          shellSnapshotSha256: sha256(canonicalizeJson(shellSnapshot)),
        };
        fs.writeFileSync(
          path.join(outDir, `${key}.fingerprint.json`),
          JSON.stringify(fingerprint),
        );

        if (fullSet.has(`${fixtureName}/${driverName}`)) {
          const golden: Record<string, unknown> = {
            fixture: fixtureName,
            driver: driverName,
            normalization: {
              workspace: "<workspace>",
              eventIds: "event:<ordinal>",
              note: "Temp workspace paths are replaced with <workspace>; event ids are replaced by ordinal placeholders in order of appearance.",
            },
            counts: {
              domainEvents: domainEvents.length,
              projections: projections.length,
            },
            domainEventTypes: eventTypes,
            projections,
            shellSnapshot,
          };
          if (eventsSet.has(`${fixtureName}/${driverName}`)) {
            golden.domainEvents = domainEvents;
          }
          fs.writeFileSync(
            path.join(outDir, `${key}.golden.json`),
            JSON.stringify(golden),
          );
        }
      }),
    ),
  ),
);
