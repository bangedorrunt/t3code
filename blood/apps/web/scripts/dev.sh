#!/usr/bin/env bash
# HMR dev loop for the t3code Blood web client using the locally patched blood-web `pkg/web/dev`.
# Usage: apps/web/scripts/dev.sh [--port 8545] [--no-build]
# Materializes blood/.blood-web (pinned checkout + blood/patches/blood-web-dev.patch), builds the
# patched supervisor into blood/target/t3web-dev, and runs it against the blood/ workspace.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
BLOOD="${BLOOD_BIN:-blood}"
PORT="8545"
BUILD=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="${2:-8545}"; shift 2 ;;
    --no-build) BUILD=0; shift ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

cd "$ROOT_DIR"
node tools/apply-blood-web-patch.mjs

if [[ "$BUILD" == "1" || ! -x target/t3web-dev ]]; then
  (cd .blood-web && "$BLOOD" build t3web.dev.main -o ../target/t3web-dev)
fi

exec ./target/t3web-dev --root "$ROOT_DIR" --port "$PORT" --blood "$BLOOD"
