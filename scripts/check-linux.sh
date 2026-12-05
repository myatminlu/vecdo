#!/bin/sh
# Runs the same checks as CI in a Linux container. Needs Docker.
# The container gets a copy of the code, so the node_modules on this computer are not touched.
# CPUS=1 gives it one processor, to find tests that only fail on slow computers, like the Macs of GitHub.
set -eu
cd "$(dirname "$0")/.."

pnpm_version=$(node -p "require('./package.json').packageManager.split('@')[1]")

git ls-files -co --exclude-standard |
  while IFS= read -r file; do if [ -e "$file" ]; then printf '%s\n' "$file"; fi; done |
  COPYFILE_DISABLE=1 tar --format=ustar -cf - -T - | # both options keep macOS file attributes out
  docker run --rm -i -e CI=1 ${CPUS:+--cpus "$CPUS"} "node:$(cat .node-version)" sh -euc "
    mkdir /app && cd /app && tar -xf -
    npm install --global --silent pnpm@$pnpm_version
    pnpm install --frozen-lockfile
    pnpm check
  "
