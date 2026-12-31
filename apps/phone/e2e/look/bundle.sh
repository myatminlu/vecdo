#!/usr/bin/env bash
# Puts the JavaScript of now into an app that was built before, as react-native-xcode.sh does it.
set -euo pipefail
app=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
cd "$(dirname "$0")/../.."
out=$(mktemp -d)
pnpm exec expo export:embed --platform ios --dev false --minify false --reset-cache --entry-file node_modules/expo-router/entry.js \
  --bundle-output "$out/main.js" --assets-dest "$app"
hermes=$(node -p "const {dirname, join} = require('path'); const at = dirname(require.resolve('react-native/package.json')); join(dirname(require.resolve('hermes-compiler/package.json', { paths: [at] })), 'hermesc/osx-bin/hermesc')")
"$hermes" -emit-binary -max-diagnostic-width=80 -O -out "$app/main.jsbundle" "$out/main.js"
