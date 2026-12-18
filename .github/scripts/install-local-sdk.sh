#!/usr/bin/env bash
set -euo pipefail

# Run from the project directory. Installs requested overlays in one atomic npm install so no later install reconciles away an earlier --no-save overlay.
packages=()
if [ "${LOCAL_CONSTANTS:-false}" = "true" ]; then
  packages+=("file:../constants")
fi
if [ "${LOCAL_SDK:-false}" = "true" ]; then
  packages+=("file:../sdk")
fi
if [ "${RELEASE_CONTRACTS:-false}" = "true" ]; then
  contracts_version=$(node -p "require('../contracts/package.json').version")
  packages+=("@kasakame/contracts@${contracts_version}")
fi

if [ "${#packages[@]}" -gt 0 ]; then
  npm install --no-save --install-links "${packages[@]}"
  # Clear any semver-mismatched nested copy (e.g. 0.2.0 inside @kasakame/sdk when local constants bumped to 0.3.0) so @kasakame/sdk resolves the top-level local copy.
  if [ "${LOCAL_CONSTANTS:-false}" = "true" ]; then
    rm -rf node_modules/@kasakame/sdk/node_modules/@kasakame/constants
  fi
else
  npm ci
fi
