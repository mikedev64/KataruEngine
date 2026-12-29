#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../libraries/kataru-compiler"
go test -v ./...
