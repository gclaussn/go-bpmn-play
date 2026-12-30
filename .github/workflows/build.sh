#!/usr/bin/env bash

set -e

# extract release tag from go.mod
RELEASE_TAG_NAME=$(go list -m all | grep -e "github.com/gclaussn/go-bpmn v" | cut -d ' ' -f 2)

# build WebAssembly
GOOS=js GOARCH=wasm go build -ldflags "-X main.version=${RELEASE_TAG_NAME}" -o ./public/play.wasm ./cmd/play

# copy Go-specific JavaScript wrapper
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" ./public/

# build Github page
npm run build
