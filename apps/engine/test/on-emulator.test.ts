import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { moreIn } from '../src/full-permission-lines.ts'
import { onEmulator, staysOnPhone } from '../src/on-emulator.ts'
import { callsIn } from '../src/shell.ts'

// A virtual phone of this computer: what an agent changes in the app on it is nobody's data, and a phone that somebody
// holds is another thing (on-emulator.ts).

const cwd = join(tmpdir(), 'vecdo-task-on-emulator')
const titlesOf = (line: string) => moreIn(line, { folders: cwd, folder: cwd, held: false }).map(({ title }) => title)

const CHANGE = `sqlite3 $DB \\"INSERT OR REPLACE INTO settings VALUES ('a','b'); SELECT * FROM settings;\\"`
const DELETE = 'sqlite3 $DB \\"DELETE FROM carts; SELECT count(*) FROM carts;\\"'

test('what changes an app on an emulator needs nobody, however the line calls adb', () => {
  for (const line of [
    `adb -s emulator-5554 shell "${CHANGE}"`,
    `adb -s emulator-5554 shell "${DELETE}; ls /data/data/org.shop.app/files"`,
    `~/Library/Android/sdk/platform-tools/adb -P 5147 -s emulator-5670 exec-out "${CHANGE}"`,
    `ADB="$HOME/Library/Android/sdk/platform-tools/adb"; "$ADB" -s emulator-5670 shell "${CHANGE}"`,
    `s() { timeout 60 ~/Library/Android/sdk/platform-tools/adb -s emulator-5670 "$@"; }; s shell "${CHANGE}"`,
    `for d in emulator-5554 emulator-5556; do adb -s $d shell "${DELETE}"; done`,
    `DEVICE=emulator-5554; adb -s "$DEVICE" shell "run-as org.shop.app ${DELETE}"`,
    `adb -s emulator-5554 shell "su 0 ${DELETE}"`,
    'adb -s emulator-5554 shell rm -rf /sdcard/Download/old',
    'adb -s emulator-5554 push a.sql /data/local/tmp/a.sql; adb -s emulator-5554 shell "sqlite3 /data/a.db < /data/local/tmp/a.sql"',
  ])
    expect(titlesOf(line), line).toEqual([])
})

test('a real phone, one that nobody can tell, and one of another computer are asked about as before', () => {
  for (const line of [
    // The phone of somebody, by its number or its address, and whichever is there.
    `adb -s R58M12ABCDE shell "${DELETE}"`,
    `adb -s 192.168.1.20:5555 shell "${DELETE}"`,
    `adb shell "${DELETE}"`,
    `adb -d shell "${DELETE}"`,
    `adb -e shell "${DELETE}"`,
    `adb -t 3 shell "${DELETE}"`,
    `adb -s emulator-x shell "${DELETE}"`,
    `adb -s emulator-5554 -s R58M12ABCDE shell "${DELETE}"`,
    // Only what runs tells which one it is.
    `adb -s "$DEVICE" shell "${DELETE}"`,
    `DEVICE=$(adb devices | tail -1 | cut -f1); adb -s "$DEVICE" shell "${DELETE}"`,
    `read DEVICE; DEVICE=emulator-5554; adb -s "$DEVICE" shell "${DELETE}"`,
    `for d in emulator-5554 R58M12ABCDE; do adb -s $d shell "${DELETE}"; done`,
    // An emulator of another computer.
    `adb -H 10.0.0.3 -s emulator-5554 shell "${DELETE}"`,
    `adb -L tcp:10.0.0.3:5037 -s emulator-5554 shell "${DELETE}"`,
    `ADB_SERVER_SOCKET=tcp:10.0.0.3:5037 adb -s emulator-5554 shell "${DELETE}"`,
    // Another program of that name.
    `./adb -s emulator-5554 shell "${DELETE}"`,
    `ADB=./wrap.sh; $ADB -s emulator-5554 shell "${DELETE}"`,
    `s() { echo; adb -s emulator-5554 "$@"; }; s shell "${DELETE}"`,
  ])
    expect(titlesOf(line), line).not.toEqual([])
})

test('from an emulator nothing else is let go: a password, a server, or the same words for this computer', () => {
  const on = (line: string) => `adb -s emulator-5554 shell "${line}"`
  expect(titlesOf(on('npm publish'))).not.toEqual([])
  expect(titlesOf(on('psql -h db.shop.example -c \\"DROP TABLE carts\\"'))).not.toEqual([])
  expect(titlesOf(on(`${DELETE}; vercel deploy --prod`))).not.toEqual([])
  // What stands beside it runs here, and a program that Vecdo does not know may do more with that line.
  expect(titlesOf(`${on('ls')}; ./other "ls; ${DELETE}"`)).not.toEqual([])
  expect(staysOnPhone('sqlite3 a.db "DELETE FROM a"; rm -r b')).toBe(true)
  for (const line of [
    '',
    'sqlite3 a.db "DELETE FROM a"; curl -X DELETE https://api.shop.example/a',
    '$X a.db',
    'su -c "rm a"',
  ])
    expect(staysOnPhone(line), line).toBe(false)
  const asked = 'adb -s emulator-5554 install app.apk'
  expect(onEmulator(asked.split(' '), callsIn(asked))).toBeNull()
})
