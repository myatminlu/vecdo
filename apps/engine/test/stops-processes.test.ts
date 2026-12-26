import { expect, test } from 'vitest'
import { ownProcesses, stopsTooMuch } from '../src/stops-processes.ts'

const own = ownProcesses('/Applications/Vecdo.app/Contents/Resources/node/bin/node', [
  '/Applications/Vecdo.app/Contents/Resources/app/apps/engine/src/main.ts',
])
const onMac = (command: string) => stopsTooMuch(command, 'sh', 'darwin', own)

test.each([
  // The line that made the window of the owner black.
  'curl -s http://127.0.0.1:8973/bridge/stop >/dev/null; pkill -f "a/vite.config.mjs"; pkill -f ".data/look/vite.config.mjs" -u $(id -u) 2>/dev/null; sed -n 1,58p a.ts',
  'pkill -f "next dev" -9',
  'pkill vite -u 501',
  'kill $(pgrep -f vite -u 501)',
  'pgrep -f vite -u 501 | xargs kill -9',
  `/bin/zsh -lc 'pkill -f vite -u 501'`,
  `sudo -n bash -c 'pkill -f vite -u 501'`,
  'if true; then pkill -f vite -u 501; fi',
])('an option after the pattern does not run on a Mac: %s', (command) => {
  expect(onMac(command)).toMatch(/Put all options before the pattern/)
  // Linux takes options anywhere, and no app of a Mac runs there.
  expect(stopsTooMuch(command, 'sh', 'linux', [])).toBeNull()
})

test.each([
  ['pkill Vecdo', 'the window'],
  ['pkill -f Vecdo.app', 'the window'],
  ['pkill -if vecdo', 'the window'],
  ['pkill -9 -f -- "--type=renderer"', 'the window'],
  ['pkill -f gpu-process', 'a helper process'],
  ['pkill -f ""', 'the window'],
  ['pkill -af engine/src/main.ts', 'the engine'],
  ['pkill -v -f vite', 'the window'],
  ['killall Vecdo', 'the main process'],
  ['killall -9 node', 'the engine'],
  ['killall -m "^nod"', 'the engine'],
])('what would stop Vecdo itself does not run: %s', (command, what) => {
  expect(onMac(command)).toContain(`also matches ${what} of the app Vecdo`)
})

test.each([
  'pkill -f "next dev"',
  'pkill -u $(id -u) -f ".data/look/vite.config.mjs" 2>/dev/null',
  'pkill -u501 -f vite',
  'pkill -9 -f vite',
  'pkill -SIGKILL vite',
  'pkill -P 36012 2>/dev/null',
  'pkill -P $$',
  'pkill -f "$PATTERN"',
  'pkill -f "vecdo-6ea739e1/look-chrome-"',
  'pkill -f vite > "-log"',
  'pkill node', // spares the engine, which the agent comes from
  'pgrep -fl vite -u 501',
  'pgrep Vecdo',
  'killall vite',
  'killall -s node',
  'kill -9 4242',
  'git commit -m "explain pkill -f vite -u 501"',
])('all else goes as before: %s', (command) => {
  expect(onMac(command)).toBeNull()
})

test('an engine that does not run in the app of a Mac has no processes of the app to spare', () => {
  expect(ownProcesses('/opt/homebrew/bin/node', ['main.ts'])).toEqual([])
})
