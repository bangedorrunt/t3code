# p2p TS SDK interop

The adapter is built on the pinned pure `blood-p2p` packages (`86eaf73502f3d351ded9b5ffea060f25c247b1b5`).
Two interop checks are available against the upstream TypeScript SDK (`blood-p2p/sdk/ts`, `@anomaly/p2p`):

1. **TS SDK test suite** — run `bun test` in `blood-p2p/sdk/ts`:
   - 42 pass / 4 skip (live network tests) / 1 fail: `test/sdk.test.ts:554`
     (`SignalClient > authed missing or invalid relay limits is rejected strictly`).
     The SDK rejects the malformed `authed` message correctly but leaves the server close
     reason empty instead of `invalid_authed`; it is an upstream TS SDK close-frame
     reporting mismatch, not a Blood adapter regression.
2. **TS SDK endpoint ↔ Blood adapter endpoint over the live relay** — `ts_sdk_peer.ts`
   spawns `blood run p2p_interop.peer.main` (Blood endpoint A, `t3code/ws/1`) and dials it from
   the Bun FFI SDK (`bind()` → `connect()` → `openStream()` → `"ping"`/`"pong"`).

```sh
# in one shell: start the pinned p2p-relay binary (see live tests)
cd blood
BLOOD_P2P_SDK_TS=/path/to/blood-p2p/sdk/ts \
BLOOD_P2P_LIB=/path/to/blood-p2p/.build/libblood_p2p.dylib \
P2P_RELAY_URL=ws://127.0.0.1:28080/ws \
bun packages/p2p/interop/ts_sdk_peer.ts
```

The Blood live relay tests (`src/live_relay_tests.blood`) exercise the same wire protocol
against the real `p2p-relay` server and are gated on `/tmp/t3code-p2p-live-relay-url`.
