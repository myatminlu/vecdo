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

const REFUSED = ['lsopen', 'appleevent-send', 'job-creation']
const LOGIN_ITEMS = [
  'com.apple.xpc.smd',
  'com.apple.backgroundtaskmanagement',
  'com.apple.backgroundtaskmanagement.registrar',
  'com.apple.backgroundtaskmanagement.responses',
  'com.apple.backgroundtaskmanagement.sfl',
]
const JOBS = ['/private/var/at', '/private/var/at/jobs', '/private/var/at/tabs']

/**
 * Every guard of macOS, for a task with its folder, and for a reviewer or the Decider, who get none. Also the minimum
 * guard, in which the rest of the computer is open: what the system would run for a command reads what that guard closes.
 */
const guards = (folder: string) =>
  [macGuard, minimumGuard].flatMap((guard) => [[folder], []].map((writable) => ({ guard, writable })))

test.runIf(python())(
  'the kernel refuses what would run outside the guard: an app, an event to one, a job, a login item, cron and at',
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
      finds: [...LOGIN_ITEMS, 'com.apple.system.notification_center'],
      makes: [...JOBS, note, elsewhere],
    }
    // The same rules in every guard.
    for (const { guard, writable } of guards(folder)) {
      const [file = '', ...args] = guard([python() ?? '', '-I', '-B', '-c', ASK, JSON.stringify(asked)], writable)
      const done = spawnSync(file, args, { cwd: folder, encoding: 'utf8' })
      expect(done.stderr).toBe('')
      const says = JSON.parse(done.stdout) as Record<'does' | 'finds' | 'makes', Record<string, boolean>>

      for (const name of REFUSED) expect(says.does[name], name).toBe(false)
      for (const name of LOGIN_ITEMS) expect(says.finds[name], name).toBe(false)
      for (const path of JOBS) expect(says.makes[path], path).toBe(false)
      // The controls: the question itself works, and what a command does itself stays allowed, like starting a program,
      // another service of the system and a file in a folder that is not closed.
      expect(says.does['process-fork']).toBe(true)
      expect(says.does['process-exec*']).toBe(true)
      expect(says.finds['com.apple.system.notification_center']).toBe(true)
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

test.runIf(ON_MAC)('the rules are in the profile of every guard, after the line that allows the rest', () => {
  // Only the rules are looked at here: sending an event to see it refused could make the system ask the user about it.
  for (const { guard, writable } of guards(base)) {
    const rules = (guard(['/usr/bin/true'], writable)[2] ?? '').split('\n')
    const allowed = rules.indexOf('(allow default)')
    for (const rule of ['(deny lsopen)', '(deny appleevent-send)', '(deny job-creation)']) {
      expect(rules.indexOf(rule), rule).toBeGreaterThan(allowed)
    }
    const lookups = rules.find((rule) => rule.startsWith('(deny mach-lookup ')) ?? ''
    for (const name of LOGIN_ITEMS) expect(lookups).toContain(`(global-name "${name}")`)
    expect(rules.indexOf(lookups)).toBeGreaterThan(allowed)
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
