#!/usr/bin/env bash
set -euo pipefail

# Run from the project directory. CI sets LOCAL_CONSTANTS (always true in build-and-test) and LOCAL_SDK when the SDK was built in the same run.
locals=()
if [ "${LOCAL_CONSTANTS:-false}" = "true" ]; then
  locals+=("file:../constants")
fi
if [ "${LOCAL_SDK:-false}" = "true" ]; then
  locals+=("file:../sdk")
fi

if [ "${#locals[@]}" -gt 0 ]; then
  npm install --no-save --install-links "${locals[@]}"
  # Clear any semver-mismatched nested copy (e.g. 0.2.0 inside @kasakame/sdk when local constants bumped to 0.3.0) so @kasakame/sdk resolves the top-level local copy.
  if [ "${LOCAL_CONSTANTS:-false}" = "true" ]; then
    rm -rf node_modules/@kasakame/sdk/node_modules/@kasakame/constants
  fi
else
  npm ci
fi
