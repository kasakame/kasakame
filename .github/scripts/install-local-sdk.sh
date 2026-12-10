#!/usr/bin/env bash
set -euo pipefail

# Run from the project directory. CI sets LOCAL_SDK or LOCAL_CONSTANTS when those packages changed in the same run.
locals=()
if [ "${LOCAL_CONSTANTS:-false}" = "true" ]; then
  locals+=("file:../constants")
fi
if [ "${LOCAL_SDK:-false}" = "true" ]; then
  locals+=("file:../sdk")
fi

if [ "${#locals[@]}" -gt 0 ]; then
  npm install --no-save --install-links "${locals[@]}"
else
  npm ci
fi
