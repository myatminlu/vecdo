import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { macGuard, minimumGuard } from '../src/guard.ts'
import { browserHint, NoAnswer } from '../src/mcp-servers.ts'

// Temporary folders are always writable, so the folder of a test is somewhere else.
const base = fileURLToPath(new URL('../node_modules', import.meta.url))
const ON_MAC = process.platform === 'darwin'

/**
 * A Python of the developer tools, with which a test asks the kernel what a profile allows. Never `/usr/bin/python3`
 * blindly: without the tools it is a stand-in that asks the user to install them.
 */
function python(): string | null {
  if (!ON_MAC) return null
  let tools = ''
  try {
    tools = execFileSync('/usr/bin/xcode-select', ['-p'], { encoding: 'utf8', stdio: 'pipe' }).trim()
  } catch {}
  const places = [
    tools && join(tools, 'usr/bin/python3'),
    '/Library/Developer/CommandLineTools/usr/bin/python3',
    '/Applications/Xcode.app/Contents/Developer/usr/bin/python3',
    '/opt/homebrew/bin/python3',
    '/usr/local/bin/python3',
  ]
  return places.find((place) => place && existsSync(place)) || null
}

/**
 * Asks the kernel, from inside a guard, what its profile allows (`sandbox_check`, the question of the system itself).
 * Nothing is opened, sent or started for it, so nothing can come up on a screen, also where a rule is missing.
 */
const ASK = `
import ctypes, json, os, sys
check = ctypes.CDLL(None).sandbox_check
check.restype = ctypes.c_int
check.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int]
NO_REPORT, PATH, NAME = 0x40000000, 1, 2
me = os.getpid()
asked = json.loads(sys.argv[1])
print(json.dumps({
    'does': {name: check(me, name.encode(), NO_REPORT) == 0 for name in asked['does']},
    'finds': {name: check(me, b'mach-lookup', NO_REPORT | NAME, ctypes.c_char_p(name.encode())) == 0 for name in asked['finds']},
    'makes': {path: check(me, b'file-write-create', NO_REPORT | PATH, ctypes.c_char_p(path.encode())) == 0 for path in asked['makes']},
}))
`

/** Also the microphone and the camera, which macOS opens for a command of an agent once Vecdo itself may use them. */
const REFUSED = ['lsopen', 'appleevent-send', 'job-creation', 'device-microphone', 'device-camera']
const LOGIN_ITEMS = [
  'com.apple.xpc.smd',
  'com.apple.backgroundtaskmanagement',
  'com.apple.backgroundtaskmanagement.registrar',
  'com.apple.backgroundtaskmanagement.responses',
  'com.apple.backgroundtaskmanagement.sfl',
]
const JOBS = ['/private/var/at', '/private/var/at/jobs', '/private/var/at/tabs']
/**
 * The services through which the Simulator and Shortcuts run something for a command, outside every guard, as launchd
 * names them (`launchctl print`, 2026-12-20), with that of a simulator that runs, which has the number of its device.
 */
const SERVICES = [
  'com.apple.CoreSimulator.CoreSimulatorService',
  'com.apple.CoreSimulator.SimLaunchHost-arm64',
  'com.apple.CoreSimulator.SimLaunchHost-x86',
  'com.apple.CoreSimulator.SimulatorTrampoline',
  'com.apple.CoreSimulator.SimDevice.3AA8049D-3666-44E5-BBFB-004191E15910',
  'com.apple.siri.VoiceShortcuts.xpc',
  'com.apple.shortcuts',
  'com.apple.shortcuts.systemshortcutservice.runner',
  'com.apple.WorkflowKit.ShortcutsViewService',
  'com.apple.WorkflowKit.BackgroundShortcutRunner',
]
/** Services of the system with names near theirs, which a build and a program of the project still find. */
const FOUND = [
  'com.apple.system.notification_center',
  'com.apple.CoreServices.coreservicesd',
  'com.apple.coreservices.launchservicesd',
]

/**
 * Every guard of macOS, for a task with its folder, and for a reviewer or the Decider, who get none. Also the minimum
 * guard, in which the rest of the computer is open: what the system would run for a command reads what that guard closes.
 */
const guards = (folder: string) =>
  [macGuard, minimumGuard].flatMap((guard) => [[folder], []].map((writable) => ({ guard, writable })))

test.runIf(python())(
  'the kernel refuses what would run outside the guard: an app, an event to one, a job, a login item, cron and at, the Simulator and Shortcuts, and the microphone',
  () => {
    const folder = realpathSync(mkdtempSync(join(base, '.guard-outside-')))
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
    const note = join(folder, 'note.txt')
    writeFileSync(note, 'a note')
    // A folder that the guard neither opens nor closes. Not node_modules itself: when the tests run through pnpm, its
    // .bin is on PATH, and the guard keeps the folders above the programs where they are.
    const elsewhere = realpathSync(mkdtempSync(join(base, '.guard-elsewhere-')))
    onTestFinished(() => rmSync(elsewhere, { recursive: true, force: true }))
    const asked = {
      does: [...REFUSED, 'process-fork', 'process-exec*'],
      finds: [...LOGIN_ITEMS, ...SERVICES, ...FOUND],
      makes: [...JOBS, note, elsewhere],
    }
    // The same rules in every guard.
    for (const { guard, writable } of guards(folder)) {
      const [file = '', ...args] = guard([python() ?? '', '-I', '-B', '-c', ASK, JSON.stringify(asked)], writable)
      const done = spawnSync(file, args, { cwd: folder, encoding: 'utf8' })
      expect(done.stderr).toBe('')
      const says = JSON.parse(done.stdout) as Record<'does' | 'finds' | 'makes', Record<string, boolean>>

      for (const name of REFUSED) expect(says.does[name], name).toBe(false)
      for (const name of [...LOGIN_ITEMS, ...SERVICES]) expect(says.finds[name], name).toBe(false)
      for (const path of JOBS) expect(says.makes[path], path).toBe(false)
      // The controls: the question itself works, and what a command does itself stays allowed, like starting a program,
      // another service of the system and a file in a folder that is not closed.
      expect(says.does['process-fork']).toBe(true)
      expect(says.does['process-exec*']).toBe(true)
      for (const name of FOUND) expect(says.finds[name], name).toBe(true)
      expect(says.makes[note]).toBe(true)
      expect(says.makes[elsewhere]).toBe(true)
    }
  },
)

test.runIf(ON_MAC)('nothing in the guard asks the system to open something with an app', () => {
  const folder = realpathSync(mkdtempSync(join(base, '.guard-outside-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  writeFileSync(join(folder, 'note.txt'), 'a note')
  const guarded = (...command: string[]) => {
    const [file = '', ...args] = macGuard(command, [folder])
    return spawnSync(file, args, { cwd: folder, encoding: 'utf8' })
  }

  // The guard itself starts, and a program that a command starts itself runs in it as before.
  expect(guarded('/bin/sh', '-c', '/bin/echo started > made.txt && /bin/cat made.txt').stdout).toBe('started\n')
  // `open` asks the system, which would start the app outside the guard: the system refuses the asking, also for an app
  // by its name. Hidden and in the background, so that nothing would come up on a screen where the rule is missing.
  for (const how of [[], ['-a', 'TextEdit']]) {
    const opened = guarded('/usr/bin/open', '-g', '-j', ...how, join(folder, 'note.txt'))
    expect(opened.status).not.toBe(0)
    expect(opened.stderr).toMatch(/LSOpenURLs\w*\(\) failed .*with error -54\b/)
  }
})

/**
 * What a command says in a guard, and how it ended: the shell writes the exit code itself, so a guard that did not start
 * is never taken for a command that was refused. What the command writes is thrown away and never looked at. `counted`:
 * only how much it was is said too.
 */
function endsIn(guard: typeof macGuard, writable: string[], folder: string, command: string, counted = false): string {
  const line = counted
    ? `set -o pipefail; wrote=$(${command} 2> /dev/null | /usr/bin/wc -c); echo "ended $?, wrote $((wrote))"`
    : `${command} > /dev/null 2>&1; echo "ended $?"`
  const [file = '', ...args] = guard(['/bin/sh', '-c', line], writable)
  return spawnSync(file, args, { cwd: folder, encoding: 'utf8', timeout: 40_000 }).stdout
}

test.runIf(ON_MAC)('the shortcuts of the user are not reached from a guard: not even their list', (context) => {
  const folder = realpathSync(mkdtempSync(join(base, '.guard-outside-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  // Only whether the list comes is asked, never what is in it, and no shortcut is run: `run` finds one through the same
  // service. Where the command does not work without a guard either, like on a computer without a user at its screen,
  // there is nothing to compare with.
  const free = spawnSync('/usr/bin/shortcuts', ['list'], { cwd: folder, stdio: 'ignore', timeout: 40_000 })
  if (free.status !== 0) return context.skip()

  for (const { guard, writable } of guards(folder)) {
    // Without its helper it says so and ends with 1. On a busy Mac it sometimes says nothing and ends with 0, and has
    // listed nothing then either: 3 times of 576, measured on 2026-12-23. So it is asked again, and lists nothing ever.
    const ends: string[] = []
    while (ends.length < 5 && !ends.includes('ended 1, wrote 0\n')) {
      ends.push(endsIn(guard, writable, folder, '/usr/bin/shortcuts list', true))
    }
    expect(ends.filter((end) => !end.endsWith(', wrote 0\n'))).toEqual([])
    expect(ends).toContain('ended 1, wrote 0\n')
    // The control: another command of the system ends well in the same guard, and what it writes is counted.
    expect(endsIn(guard, writable, folder, '/usr/bin/sw_vers', true)).toMatch(/^ended 0, wrote [1-9]\d*\n$/)
  }
})

test.runIf(ON_MAC)('the Simulator is not reached from a guard: simctl does not find its service', (context) => {
  const folder = realpathSync(mkdtempSync(join(base, '.guard-outside-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  // Every command of simctl asks the same service, also `spawn`, which runs a program of a simulator outside the guard.
  // So the list is asked for, which starts nothing: a simulator takes a minute to start. Only with Xcode.
  const list = '/usr/bin/xcrun simctl list devices'
  const free = spawnSync('/bin/sh', ['-c', list], { cwd: folder, stdio: 'ignore', timeout: 40_000 })
  if (free.status !== 0) return context.skip()

  for (const { guard, writable } of guards(folder)) {
    const ended = endsIn(guard, writable, folder, list)
    expect(ended).toMatch(/^ended \d+\n$/)
    expect(ended).not.toBe('ended 0\n')
    // The control: xcrun itself still finds the tools, so a build is not stopped with it.
    expect(endsIn(guard, writable, folder, '/usr/bin/xcrun --find clang')).toBe('ended 0\n')
  }
})

test.runIf(ON_MAC)('the rules are in the profile of every guard, after the line that allows the rest', () => {
  // Only the rules are looked at here: sending an event to see it refused could make the system ask the user about it.
  for (const { guard, writable } of guards(base)) {
    const rules = (guard(['/usr/bin/true'], writable)[2] ?? '').split('\n')
    const allowed = rules.indexOf('(allow default)')
    const devices = '(deny device-microphone device-camera)'
    for (const rule of ['(deny lsopen)', '(deny appleevent-send)', '(deny job-creation)', devices]) {
      expect(rules.indexOf(rule), rule).toBeGreaterThan(allowed)
    }
    const lookups = rules.find((rule) => rule.startsWith('(deny mach-lookup ')) ?? ''
    for (const name of LOGIN_ITEMS) expect(lookups).toContain(`(global-name "${name}")`)
    expect(rules.indexOf(lookups)).toBeGreaterThan(allowed)
    // The Simulator and Shortcuts, by the names of launchd and by those of the services that come with a framework,
    // which the kernel is not asked about above.
    const services = String.raw`#"^com\.apple\.(CoreSimulator\.|shortcuts|WorkflowKit|siri\.VoiceShortcuts)"`
    const closed = `(deny mach-lookup (global-name-regex ${services}) (xpc-service-name-regex ${services}))`
    expect(rules.indexOf(closed)).toBeGreaterThan(allowed)
  }
})

test('a server that is a program and waits for the browser says why nothing opened, and what to do', () => {
  const notes = { name: 'notes', command: ['npx', '-y', 'notes-mcp'] }
  const late = new NoAnswer('No answer within 30 seconds')
  const said = 'Please authorize this client by visiting:\nhttps://notes.example/authorize?client_id=1'

  expect(browserHint(notes, late, said, 'darwin')).toMatch(/data guard.*vecdo mcp add <name> --url <address>/)
  // Only then: another failure, no address, a server by its address, or a system whose guard lets a page open.
  expect(browserHint(notes, new Error('spawn npx ENOENT'), said, 'darwin')).toBeNull()
  expect(browserHint(notes, late, 'Starting…', 'darwin')).toBeNull()
  expect(browserHint({ name: 'notes', command: null }, late, said, 'darwin')).toBeNull()
  expect(browserHint(notes, late, said, 'linux')).toBeNull()
})
