#!/bin/sh
# Runs the real Claude Code through Vecdo's key proxy in a Linux container, against a stand-in of api.anthropic.com
# (scripts/key-proxy-container.ts). Needs Docker. Check it again when Claude Code changes: CLAUDE_CODE=2.1.340 by default.
# Never with a CLI on this computer itself: with a home of its own there, it makes the system ask for a keychain.
set -eu
cd "$(dirname "$0")/.."

pnpm_version=$(node -p "require('./package.json').packageManager.split('@')[1]")
claude_code=${CLAUDE_CODE:-2.1.340}
# Names of this run alone: other checks run in containers at the same time, and nothing here may touch theirs.
run=$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')
image=vecdo-key-proxy-check:$run
deps=vecdo-key-proxy-check-$run-deps
check=vecdo-key-proxy-check-$run
cleanup() {
  docker rm -f "$deps" "$check" >/dev/null 2>&1 || true
  docker image rm "$image" "$image-ready" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# With the network: Claude Code and the packages of Vecdo, in a copy of the code.
docker build -q --label "vecdo.key-proxy-check=$run" -t "$image" - >/dev/null <<EOF
FROM node:$(cat .node-version)
RUN npm install --global --silent @anthropic-ai/claude-code@$claude_code pnpm@$pnpm_version
EOF
git ls-files -co --exclude-standard |
  while IFS= read -r file; do if [ -e "$file" ]; then printf '%s\n' "$file"; fi; done |
  COPYFILE_DISABLE=1 tar --format=ustar -cf - -T - | # both options keep macOS file attributes out
  docker run -i --name "$deps" --label "vecdo.key-proxy-check=$run" "$image" \
    sh -euc 'mkdir /app && cd /app && tar -xf - && pnpm install --frozen-lockfile --silent'
docker commit "$deps" "$image-ready" >/dev/null

# Without the network: api.anthropic.com is the stand-in, as root for its port, with a certificate that only the proxy
# trusts. The check runs as the user "node", because Claude Code refuses to run without permissions as root.
docker run --rm --name "$check" --label "vecdo.key-proxy-check=$run" --network none \
  --add-host api.anthropic.com:127.0.0.1 "$image-ready" sh -euc '
  openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/lab-key.pem -out /tmp/lab-cert.pem -days 1 \
    -subj "/CN=api.anthropic.com" -addext "subjectAltName=DNS:api.anthropic.com" 2>/dev/null
  cd /app
  node scripts/key-proxy-container.ts api &
  for _ in $(seq 1 300); do [ -e /tmp/api-ready ] && break; sleep 0.1; done
  [ -e /tmp/api-ready ] || { echo "The stand-in of the API did not start" >&2; exit 1; }
  su node -s /bin/sh -c "cd /app && HOME=/home/node NODE_EXTRA_CA_CERTS=/tmp/lab-cert.pem node scripts/key-proxy-container.ts"
'
