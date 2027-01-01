#!/usr/bin/env bash
# look.sh <Vecdo.app> <way|large>: what a user sees one after the other, or every page with large letters and on white, all
# in Burmese. Nothing fails here: what is wrong is in the pictures and in the reports.
set -uo pipefail
set=$2
app=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
cd "$(dirname "$0")"
rm -rf "../looks-$2"
mkdir "../looks-$2"
# The same iPhone that iphone.sh takes after this.
phone=$(xcrun simctl list devices available --json | node -e '
  const { devices } = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
  const number = (text) => {
    const [, major, minor] = /(\d+)[-.](\d+)/.exec(text) ?? [0, 0, 0]
    return major * 100 + Number(minor)
  }
  const model = ({ name }) => Number(/iPhone (\d+) Pro$/.exec(name)?.[1] ?? 0)
  const [system] = Object.keys(devices).filter((key) => /iOS/.test(key) && devices[key].some(model)).sort((a, b) => number(b) - number(a))
  const [newest] = devices[system].toSorted((a, b) => model(b) - model(a))
  console.log(newest.udid)
')
xcrun simctl bootstatus "$phone" -b
xcrun simctl status_bar "$phone" override --time 9:41 --batteryState charged --batteryLevel 100
xcrun simctl spawn "$phone" defaults write com.apple.Accessibility ReduceMotionEnabled -bool true
xcrun simctl install "$phone" "$app"
look() {
  local name=$1 what=$2
  shift 2
  (mkdir -p "../looks-$set/$name" && cd "../looks-$set/$name" && maestro --device "$phone" test --format junit --output report.xml --debug-output debug --flatten-debug-output -e "NAME=$name" "$@" "../../look/$what") || true
}
# <name> "<flows>" <values>: what changed since the last look.
some() {
  for one in $2; do look "$1" "$one.yaml" "${@:3}"; mv "../looks-$set/$1/report.xml" "../looks-$set/$1/report-$one.xml"; done
}
long='The box needs a label with the number of the order and the name of the person who packed it.'
burmese='ဘူးပေါ်မှာ အော်ဒါနံပါတ်နဲ့ ထုပ်ပိုးတဲ့သူရဲ့ နာမည်ကို label ကပ်ပေးပါ။'
en=(-e 'WORDS=Add gift cards to the shop' -e "LONG=$long $long $long $long" -e LANGUAGE=English -e 'STOP=Stop everything' -e 'IDEA=Gift cards for regular customers' -e NEW=New -e PROJECT=Project -e BACK=Back -e CANCEL=Cancel -e 'SEARCH=Search tasks' -e 'ASK=Ask Vecdo Bot about this' -e 'TASK=.*Test the search.*' -e CLOSE=Close -e 'SLEEP=Let it sleep')
my=(-e 'WORDS=ဆိုင်ထဲမှာ လက်ဆောင်ကတ် ထည့်ပေးပါ' -e "LONG=$burmese $burmese $burmese $burmese" -e LANGUAGE=မြန်မာ -e 'STOP=အကုန် ရပ်မယ်' -e 'IDEA=ပုံမှန်ဝယ်သူတွေအတွက် လက်ဆောင်ကတ်' -e NEW=အသစ် -e PROJECT=Project -e BACK=ပြန်သွားမယ် -e CANCEL=မလုပ်တော့ဘူး -e 'SEARCH=Task ရှာမယ်' -e 'ASK=ဒီအကြောင်း Bot ကို မေးမယ်' -e 'TASK=.*Search စမ်းတာ.*' -e CLOSE=ပိတ်မယ် -e 'SLEEP=Mac ကို sleep လုပ်ကြည့်မယ်')
if [ "$set" = way ]; then
  xcrun simctl ui "$phone" appearance dark
  some my "way-1 way-2 way-3 way-4 way-5" "${my[@]}"
  xcrun simctl ui "$phone" appearance light
  some en "way-1 way-2 way-3" "${en[@]}"
else
  xcrun simctl ui "$phone" appearance light
  some light "1-pages 5-forms" "${my[@]}" -e 'LEAVE=Demo က ထွက်မယ်'
  xcrun simctl ui "$phone" content_size accessibility-large
  some large "1-pages 2-strip 3-over 4-ideas 5-forms" "${my[@]}" -e 'LEAVE=Demo က ထွက်မယ်'
fi
xcrun simctl ui "$phone" appearance dark
xcrun simctl ui "$phone" content_size large
xcrun simctl uninstall "$phone" dev.vecdo.phone
