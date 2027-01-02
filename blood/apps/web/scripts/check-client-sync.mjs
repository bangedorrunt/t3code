#!/usr/bin/env node
// Verifies the vendored client-runtime subset in apps/web/client/src matches
// blood/packages/client-runtime/src (modulo the `client_runtime.` -> `t3web.client.` namespace rename).
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const bloodDir = resolve(scriptDir, "../../..");
const modules = ["state", "query_cache", "selectors", "subscriptions", "command_queue"];
let failed = 0;

for (const mod of modules) {
  const sourcePath = join(bloodDir, "packages/client-runtime/src", `${mod}.blood`);
  const copyPath = join(bloodDir, "apps/web/client/src", `${mod}.blood`);
  const expected = readFileSync(sourcePath, "utf8").replaceAll("client_runtime.", "t3web.client.");
  const actual = readFileSync(copyPath, "utf8");
  if (expected === actual) {
    console.log(`OK ${mod}`);
  } else {
    failed += 1;
    console.error(`DRIFT ${mod}: apps/web/client/src/${mod}.blood differs from packages/client-runtime/src/${mod}.blood`);
  }
}

if (failed > 0) {
  console.error(`${failed} vendored client-runtime module(s) out of sync; re-copy and rewrite the namespace.`);
  process.exit(1);
}
console.log(`client-runtime sync OK (${modules.length} modules)`);
