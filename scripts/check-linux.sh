#!/bin/sh
# Runs the same checks as CI in a Linux container. Needs Docker.
# The container gets a copy of the code, so the node_modules on this computer are not touched.
# CPUS=1 gives it one processor, to find tests that only fail on slow computers, like the Macs of GitHub.
# The container is named after this worktree and this run, with the label vecdo.check.worktree, so that only the worktree
# that started it stops it: this script does, when the checks end, also after Ctrl+C or when it is stopped.
set -eu
cd "$(dirname "$0")/.."

pnpm_version=$(node -p "require('./package.json').packageManager.split('@')[1]")
# A name of Docker has letters, digits, "_", "." and "-".
name="vecdo-check-$(printf '%s' "$(basename "$PWD")" | tr -c 'A-Za-z0-9_.-' '-')-$$"

# Only the container of this run, whatever else runs on this computer. It is gone already when the checks ended.
stop_own() {
  status=$?
  if [ -n "${job:-}" ]; then
    # First the client, so that it starts no container after this, then the container, if it is still there. Killed,
    # because it passes other signals on to the container, whose shell ignores them.
    kill -KILL "$job" 2>/dev/null || true
    wait "$job" 2>/dev/null || true
  fi
  # Docker removes a container that ended a moment after its client: only a stop or Ctrl+C is worth a word.
  if docker rm -f "$name" >/dev/null 2>&1 && [ "$status" -ge 128 ]; then echo "Stopped the container $name" >&2; fi
  exit "$status"
}
trap stop_own EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# In the background, so that a signal reaches the traps at once, and not only once the container ends.
git ls-files -co --exclude-standard |
  while IFS= read -r file; do if [ -e "$file" ]; then printf '%s\n' "$file"; fi; done |
  COPYFILE_DISABLE=1 tar --format=ustar -cf - -T - | # both options keep macOS file attributes out
  docker run --rm -i -e CI=1 --name "$name" --label vecdo.check.worktree="$PWD" ${CPUS:+--cpus "$CPUS"} \
    "node:$(cat .node-version)" sh -euc "
    mkdir /app && cd /app && tar -xf -
    npm install --global --silent pnpm@$pnpm_version
    pnpm install --frozen-lockfile
    pnpm check
  " &
job=$!
wait "$job"
