#!/usr/bin/env bash
# Runs the flows of this folder on the newest iPhone that Xcode has, for the CI: bash e2e/iphone.sh <the built Vecdo.app>
# What they show is in e2e/shots.
set -euo pipefail

app=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
cd "$(dirname "$0")"
rm -rf shots
mkdir shots

# The largest version of iOS, and there the newest iPhone Pro.
phone=$(xcrun simctl list devices available --json | node -e '
  const { devices } = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
  const number = (text) => {
    const [, major, minor] = /(\d+)[-.](\d+)/.exec(text) ?? [0, 0, 0]
    return major * 100 + Number(minor)
  }
  const model = ({ name }) => Number(/iPhone (\d+) Pro$/.exec(name)?.[1] ?? 0)
  const [system] = Object.keys(devices).filter((key) => /iOS/.test(key) && devices[key].some(model)).sort((a, b) => number(b) - number(a))
  const [newest] = devices[system].toSorted((a, b) => model(b) - model(a))
  console.error(`${newest.name}, ${system.split(".").at(-1)}`)
  console.log(newest.udid)
')
xcrun simctl bootstatus "$phone" -b
xcrun simctl status_bar "$phone" override --time 9:41 --batteryState charged --batteryLevel 100
xcrun simctl ui "$phone" appearance dark
# A page on which something always moves never comes to rest, and Maestro waits for that before each press.
xcrun simctl spawn "$phone" defaults write com.apple.Accessibility ReduceMotionEnabled -bool true
xcrun simctl install "$phone" "$app"

# This phone knows a face. It sees it for some seconds each time that a flow asks for that (parts/it-is-me.yaml), or the one
# of somebody else (parts/not-me.yaml), only twice, because after five in a row it looks at none any more.
xcrun simctl spawn "$phone" notifyutil -s com.apple.BiometricKit.enrollmentChanged 1
xcrun simctl spawn "$phone" notifyutil -p com.apple.BiometricKit.enrollmentChanged
node -e '
  const { execFileSync } = require("node:child_process")
  const { setTimeout } = require("node:timers/promises")
  const sees = { "/them": ["match", 4], "/somebody-else": ["nomatch", 2] }
  require("node:http").createServer(async ({ url }, answer) => {
    const [face, times] = sees[url]
    for (let n = 0; n < times; n += 1) {
      await setTimeout(1000)
      execFileSync("xcrun", ["simctl", "spawn", process.argv[1], "notifyutil", "-p", `com.apple.BiometricKit_Sim.pearl.${face}`])
    }
    answer.end()
  }).listen(8931, "localhost")
' "$phone" &
trap "kill $!" EXIT

cd shots
maestro --device "$phone" test --format junit --output report.xml --debug-output debug --flatten-debug-output ..
