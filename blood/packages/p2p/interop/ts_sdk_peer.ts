/// TS SDK <-> Blood adapter live relay interop: spawns `blood run p2p_interop.peer.main` (Blood
/// endpoint A) and dials it with the pinned blood-p2p TS SDK (`@anomaly/p2p/bun`, Bun FFI).
///
/// Usage (from blood/):
///   BLOOD_P2P_SDK_TS=/path/to/blood-p2p/sdk/ts \
///   BLOOD_P2P_LIB=/path/to/blood-p2p/.build/libblood_p2p.dylib \
///   P2P_RELAY_URL=ws://127.0.0.1:28080/ws \
///   bun packages/p2p/interop/ts_sdk_peer.ts
const sdkDir = process.env.BLOOD_P2P_SDK_TS
if (!sdkDir) {
  console.error("BLOOD_P2P_SDK_TS must point at the pinned blood-p2p/sdk/ts directory")
  process.exit(2)
}
const sdkBun = await import(`${sdkDir.replace(/\/$/, "")}/src/bun.ts`)
const sdkSignal = await import(`${sdkDir.replace(/\/$/, "")}/src/signal.ts`)
const bind = sdkBun.bind as (options: Record<string, unknown>) => Promise<any>
const identityFromSeed = sdkSignal.identityFromSeed as (seed: Uint8Array) => Promise<{ publicKey: Uint8Array; id: string }>

const hexToBytes = (hex: string): Uint8Array => {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}
const bytesToHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")

const relayUrl = process.env.P2P_RELAY_URL ?? "ws://127.0.0.1:28080/ws"
const seedAHex = process.env.P2P_PEER_SEED ?? "51".repeat(32)
const seedA = hexToBytes(seedAHex)
const seedB = new Uint8Array(32).fill(0x52)
const idA = await identityFromSeed(seedA)

const bloodDir = new URL("../../..", import.meta.url).pathname
const bloodBin = process.env.BLOOD_BIN ?? "blood"
const child = Bun.spawn([bloodBin, "run", "p2p_interop.peer.main"], {
  cwd: bloodDir,
  env: { ...process.env, P2P_RELAY_URL: relayUrl, P2P_PEER_SEED: seedAHex },
  stdout: "pipe",
  stderr: "pipe",
})

const cleanup = async (code: number) => {
  try {
    child.kill()
  } catch {}
  await child.exited.catch(() => 0)
  process.exit(code)
}

const epB = await bind({
  secretKey: seedB,
  relayUrl,
  stunAddr: false,
  udp: false,
  ...(process.env.BLOOD_P2P_LIB ? { libPath: process.env.BLOOD_P2P_LIB } : {}),
})

let conn: any = null
let lastErr: unknown = null
const deadline = Date.now() + 15_000
while (Date.now() < deadline) {
  if (child.exitCode !== null) {
    const errText = await new Response(child.stderr).text()
    console.error(`blood peer exited early (${child.exitCode}): ${errText}`)
    await epB.close()
    await cleanup(3)
  }
  try {
    conn = await epB.connect(idA.publicKey, { protocol: "t3code/ws/1", timeoutMs: 3_000 })
    break
  } catch (e) {
    lastErr = e
    await Bun.sleep(250)
  }
}
if (!conn) {
  console.error("connect failed:", lastErr)
  await epB.close()
  await cleanup(4)
}

const stream = conn.openStream()
await stream.write(new TextEncoder().encode("ping"))
const reply = await Promise.race([stream.read(), Bun.sleep(5_000).then(() => null)])
const replyText = reply ? new TextDecoder().decode(reply) : ""
if (replyText !== "pong") {
  console.error(`expected pong, got ${JSON.stringify(replyText)}`)
  await epB.close()
  await cleanup(5)
}
const exitCode = await child.exited
if (exitCode !== 0) {
  const errText = await new Response(child.stderr).text()
  console.error(`blood peer failed (${exitCode}): ${errText}`)
  await epB.close()
  await cleanup(6)
}
const pathInfo = typeof conn.pathInfo === "function" ? conn.pathInfo() : null
console.log(`ts-sdk interop ok: blood=${idA.id.slice(0, 12)}… ts=${bytesToHex(seedB).slice(0, 4)}… protocol=t3code/ws/1 mode=${pathInfo?.mode ?? "?"} reply=${replyText}`)
await epB.close()
