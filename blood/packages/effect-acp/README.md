# effect-acp (Blood)

Blood 0.0.30 port of `@t3tools/effect-acp`. Additive under `blood/`; upstream TypeScript is
untouched. Package `name: "effect_acp"`, `caps: []`, `test_caps: [.Fs]`, deps `contracts` and
`regex` (`.Blood`).

Run from `blood/`:

```sh
export PATH="$HOME/.blood/toolchains/v0.0.30:$PATH"
blood check packages/effect-acp
blood test packages/effect-acp
```

## Modules

| TS source | Blood module | Tests | Coverage |
| --- | --- | --- | --- |
| `schema.ts`, `_generated/schema*.gen.ts` | `src/schema_runtime.blood`, `src/schema_v1.blood` (272 schemas), `src/schema_v2.blood` (265 schemas), `src/schema_tests.blood` | 12 | JSON descriptor schema runtime (Bool/Null/Json/Str/Int/Num/Literal*/Array/Record/Struct/Union/Ref, struct key order, unknown-key dropping, rest/optionalKey, first-match unions, protocol errors preserve `data: null`); 265 v2 + 272 v1 valid decode byte-for-byte, 632 invalid rejected, 15 curated vectors. |
| `meta.ts`, `errors.ts`, `protocol.ts` | `src/meta.blood`, `src/errors.blood`, `src/protocol.blood`, `src/protocol_tests.blood` | 8 | protocol constants/method tables, request ids (`RPC_REQUEST_ID_START` 1073741824), error constructors/to-protocol mapping, wire decode, `acpRequestIdentity` (`$t3:jsonrpc:`), NdJsonFramer, outgoing frame normalization, RawNotificationBuffer caps. |
| `client.ts` normalization | `src/client_normalize.blood`, `src/client_normalize_tests.blood` | 8 | pure v1/v2 normalization (content blocks, tool call content/update, config options, session updates, MCP server/resume/fork/initialize request+response, permission requests, notice updates). |
| `client.ts` live peer helpers | `src/client_runtime.blood`, `src/client_runtime_tests.blood` | 5 | JSON-RPC request id allocation, outgoing request/notification/response frame builders, pending-call correlation (`AcpJsonRpcPeer`), inbound line decoding into peer events (`Request`/`Notification`/`ResponseSuccess`/`ResponseError`), wire error wrapping, startup (90s)/cancel (15s)/poll timeout constants, error payload helpers, negotiated protocol generation, v2 idle-state prompt response extraction. |

## Notes

- Slice 1 (schema/meta/errors/protocol/normalization) had 20 tests; slice 2 adds the 5
  `client_runtime` tests (25 total).
- The Effect `AcpProtocol` service, RPC client/server layers, stdio stream adapter, `agent.ts`,
  `rpc.ts`, `compat.ts` runtime and the effectful `client.ts` connection lifecycle are not
  ported; `provider_acp.acp_session_runtime` drives the pure framing/peer helpers synchronously
  over `std.sys` pipes.
- Telemetry is not ported.
