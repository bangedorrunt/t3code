#!/usr/bin/env bash
# Build the t3code web client island (wasm32) and the native SSR server.
# Usage: apps/web/scripts/build.sh [--dev]   (run from anywhere; builds in blood/)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
BLOOD="${BLOOD_BIN:-blood}"

if [[ -z "${BLOOD_WASM_LD:-}" ]]; then
  for cand in \
    "$HOME/.rustup/toolchains/1.99.1-aarch64-apple-darwin/lib/rustlib/aarch64-apple-darwin/bin/gcc-ld/wasm-ld" \
    "$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/lib/rustlib/aarch64-apple-darwin/bin/gcc-ld/wasm-ld"; do
    if [[ -x "$cand" ]]; then
      export BLOOD_WASM_LD="$cand"
      break
    fi
  done
fi

cd "$ROOT_DIR"
mkdir -p target

if [[ "${1:-}" == "--dev" ]]; then
  "$BLOOD" build t3web.wasm.bw_call -o target/app.wasm \
    --emit cdylib --target wasm32-unknown-unknown --dev
  "$BLOOD" build t3web.server.main -o target/webhost-server --dev
else
  "$BLOOD" build t3web.wasm.bw_call -o target/app.wasm \
    --emit cdylib --target wasm32-unknown-unknown --opt z --lto full
  "$BLOOD" build t3web.server.main -o target/webhost-server
fi

ls -l target/app.wasm target/webhost-server
