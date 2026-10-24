#!/usr/bin/env bash
set -euo pipefail
script="$(realpath "${BASH_SOURCE[0]}")"
cd "$(dirname "$script")"

export SABLE_DEV_ALLOWED_HOSTS="${SABLE_DEV_ALLOWED_HOSTS:-sable-test.shadowdrake.org}"

if [[ "${1:-}" == "-d" || "${1:-}" == "--detach" ]]; then
  log="$(mktemp -t sable-vite-dev.XXXXXX.log)"
  nohup setsid "$script" > "$log" 2>&1 < /dev/null &
  disown
  echo "started in background, pid $!"
  echo "log: $log"
  exit 0
fi

# The WASM build needs wasm-opt and wasm-bindgen on PATH and a larger rustc stack.
if [[ "${1:-}" == "--wasm" || ! -f src/generated/wasm/sable_model.js ]]; then
  mise_tools="$HOME/.local/share/mise/installs"
  export PATH="$mise_tools/github-web-assembly-binaryen/133/bin:$mise_tools/github-wasm-bindgen-wasm-bindgen/0.2.129:$PATH"
  export RUST_MIN_STACK=33554432
  pnpm wasm:dev
fi
exec pnpm exec vite dev --host
