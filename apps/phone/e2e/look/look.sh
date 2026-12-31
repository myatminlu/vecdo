#!/usr/bin/env bash
# Looks at every page, in English on black and in Burmese on white with large letters, and at the lock. Nothing fails here:
# what is wrong is in the pictures and in the reports.
set -uo pipefail
app=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
cd "$(dirname "$0")"
rm -rf ../looks
mkdir ../looks
phone=$(xcrun simctl list devices booted --json | node -e '
  const { devices } = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
  console.log(Object.values(devices).flat()[0].udid)
')
look() {
  local name=$1 what=$2
  shift 2
  (mkdir -p "../looks/$name" && cd "../looks/$name" && maestro --device "$phone" test --format junit --output report.xml --debug-output debug --flatten-debug-output -e "NAME=$name" "$@" "../../look/$what") || true
}
words='The box needs a label with the number of the order and the name of the person who packed it.'
burmese='ဘူးပေါ်မှာ အော်ဒါနံပါတ်နဲ့ ထုပ်ပိုးတဲ့သူရဲ့ နာမည်ကို label ကပ်ပေးပါ။ Shop app ထဲမှာလည်း ပြပေးပါ။'
en=(-e "LONG=$words $words $words $words $words" -e PHOTOS=Photos -e 'SLEEP=Let it sleep' -e LANGUAGE=English -e HOME=Home -e BOARD=Board -e BOT=Bot -e IDEAS=Ideas -e LIBRARY=Library -e 'SETTINGS=Settings.*' -e 'FILES=Pictures and files.*'
  -e VIEW=View -e LIST=List -e 'SEARCH=Search tasks' -e CLOSE=Close -e 'TELL=Tell the Bot' -e NEW=New -e 'CHAT=Open the chat' -e 'TASK=.*Test the search.*')
my=(-e "LONG=$burmese $burmese $burmese $burmese" -e PHOTOS=ဓာတ်ပုံ -e SLEEP=အိပ်ခိုင်းကြည့်မယ် -e LANGUAGE=မြန်မာ -e HOME=ပင်မ -e BOARD=Board -e BOT=Bot -e IDEAS=Idea -e LIBRARY=အကုန် -e 'SETTINGS=ဆက်တင်.*' -e 'FILES=ပုံနဲ့ ဖိုင်.*'
  -e VIEW=ပြပုံ -e LIST=စာရင်း -e 'SEARCH=Task ရှာမယ်' -e CLOSE=ပိတ်မယ် -e 'TELL=Bot ကို ပြောပါ' -e NEW=အသစ် -e 'CHAT=Chat ကို ဖွင့်မယ်' -e 'TASK=.*ရှာတဲ့ကွက် စမ်းတာ.*')
xcrun simctl ui "$phone" appearance dark
look en . "${en[@]}"
xcrun simctl ui "$phone" appearance light
xcrun simctl ui "$phone" content_size accessibility-large
look my . "${my[@]}"
xcrun simctl ui "$phone" appearance dark
xcrun simctl ui "$phone" content_size large
# A face that this pretended phone knows, which looks at it every eight seconds.
xcrun simctl spawn "$phone" notifyutil -s com.apple.BiometricKit.enrollmentChanged 1
xcrun simctl spawn "$phone" notifyutil -p com.apple.BiometricKit.enrollmentChanged
(while true; do sleep 8; xcrun simctl spawn "$phone" notifyutil -p com.apple.BiometricKit_Sim.pearl.match; done) &
face=$!
look lock lock "${en[@]}"
kill "$face"
