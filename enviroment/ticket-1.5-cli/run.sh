#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
compiler_bin="$(mktemp)"
out="$PWD/bin"
mkdir -p "$out"
trap 'rm -f "$compiler_bin"' EXIT

(cd "$here/../../libraries/kataru-compiler" && go build -o "$compiler_bin" ./cmd/kataru-compiler)
"$compiler_bin" --in "$here/sample" --root "$here/sample" --out "$out/history" --types "$out/types/kataru.types.d.ts" --json
echo "--- archivos generados ---"
find "$out" -type f | sort
echo "--- story-manifest.json ---"
cat "$out/history/story-manifest.json"
echo
