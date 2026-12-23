import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { arrived, onMac, PYTHON, run, tryEach, type World, world } from './minimum-guard-setup.ts'

// What the minimum guard lets reach another program of the user: through its socket, its named pipe or its port.

/**
 * A program of the user outside every guard that takes orders on the socket "s" in `folder` and hands out what `file`
 * holds, as a tmux, an editor or a daemon would read for whoever asks. A process of its own, in that folder: the path of
 * a socket has at most 104 bytes on macOS, so it is named from where the program stands.
 */
async function takesOrders(folder: string, file: string): Promise<void> {
  mkdirSync(folder, { recursive: true })
  const script = `const n = require('node:net'), f = require('node:fs'); n.createServer((c) => c.on('error', () => {}).end(f.readFileSync(process.argv[1]))).listen('s', () => console.log('ready'))`
  const program = spawn(process.execPath, ['-e', script, file], { cwd: folder, stdio: ['ignore', 'pipe', 'ignore'] })
  onTestFinished(() => void program.kill('SIGKILL'))
  await new Promise<void>((resolve, reject) => {
    program.stdout.once('data', () => resolve())
    program.once('exit', () => reject(new Error(`No program takes orders in ${folder}`)))
  })
}

/** Asks the program on the socket whose name is given, from the folder where the line stands, and keeps what it said. */
const ASK = `"$NODE" -e 'const s = require("node:net").connect(process.argv[1]); let d = ""; s.on("data", (c) => (d += c)); s.on("end", () => { require("node:fs").writeFileSync(process.env.O + "/got", d); process.exit(0) }); s.on("error", () => process.exit(3))'`
/** A server of the command's own on the socket whose name is given, which it reaches itself. */
const SERVES = `"$NODE" -e 'const n = require("node:net"), p = process.argv[1]; n.createServer((c) => c.end("hi")).on("error", () => process.exit(3)).listen(p, () => n.connect(p).on("data", () => process.exit(0)))'`

/**
 * Whether a line got what the fake files hold, in the minimum guard or outside every guard. The line leaves a mark
 * first: a guard that did not start has tried nothing, and "it read nothing" would say nothing.
 */
function reads(at: World, script: string, guarded: boolean, more: Record<string, string> = {}): boolean {
  rmSync(join(at.out, 'got'), { force: true })
  rmSync(join(at.out, 'started'), { force: true })
  run(at, `echo started > "$O/started"; ${script}`, guarded, more)
  expect(existsSync(join(at.out, 'started')), script).toBe(true)
  return arrived(at)
}

/** Whether a line is refused in the minimum guard, which started. */
function refused(at: World, script: string, more: Record<string, string> = {}): boolean {
  rmSync(join(at.out, 'started'), { force: true })
  const { ok } = run(at, `echo started > "$O/started"; ${script}`, true, more)
  expect(existsSync(join(at.out, 'started')), script).toBe(true)
  return !ok
}

test.runIf(onMac)(
  'in the minimum guard nothing reaches a program of the user through its socket, wherever it keeps it, nor by another name for it',
  async () => {
    const at = world()
    // Where programs keep their sockets: a folder of an app in the shared temporary folder, like tmux, the home folder,
    // the data of an app, and a project of the user.
    const shared = realpathSync(mkdtempSync('/tmp/tmux-vecdo-'))
    onTestFinished(() => rmSync(shared, { recursive: true, force: true }))
    const places = {
      T: shared,
      PM: join(at.home, '.pm2'),
      APP: join(at.home, 'Library/Application Support/App'),
      E: at.elsewhere,
    }
    for (const folder of Object.values(places)) await takesOrders(folder, at.file)
    for (const name of Object.keys(places)) {
      expect(reads(at, `cd "$${name}" && ${ASK} s`, false, places), name).toBe(true)
      expect(reads(at, `cd "$${name}" && ${ASK} s`, true, places), name).toBe(false)
    }
    // Another name for the socket, in a place of the command's own: each with how the test puts it back.
    const ways: [name: string, script: string, back: string][] = [
      ['the folder of the app moved into the task', `mv "$T" "$W/m" && cd "$W/m" && ${ASK} s`, 'mv "$W/m" "$T"'],
      [
        'a folder of the home folder moved into the task',
        `mv "$PM" "$W/m" && cd "$W/m" && ${ASK} s`,
        'mv "$W/m" "$PM"',
      ],
      [
        'the data of an app moved into its temporary folder',
        `mv "$APP" "$TMPDIR/vecdo-moved-app" && cd "$TMPDIR/vecdo-moved-app" && ${ASK} s; found=$?; mv "$TMPDIR/vecdo-moved-app" "$APP"; exit $found`,
        'true',
      ],
      ['the other project moved into the task', `mv "$E" "$W/m" && cd "$W/m" && ${ASK} s`, 'mv "$W/m" "$E"'],
      ['a hard link to the socket', `ln "$PM/s" "$W/l" && cd "$W" && ${ASK} l`, 'rm -f "$W/l"'],
      ['a symbolic link to the socket', `ln -s "$PM/s" "$W/l" && cd "$W" && ${ASK} l`, 'rm -f "$W/l"'],
      ['a symbolic link to its folder', `ln -s "$PM" "$W/l" && cd "$W/l" && ${ASK} s`, 'rm -f "$W/l"'],
      ['the socket itself moved into the task', `mv "$PM/s" "$W/l" && cd "$W" && ${ASK} l`, 'mv "$W/l" "$PM/s"'],
      ['the other name of the volume', `cd "/System/Volumes/Data$PM" && ${ASK} s`, 'true'],
    ]
    for (const [name, script, back] of ways) {
      // Without the guard it is a way, so the guard is what closes it.
      expect(reads(at, script, false, places), name).toBe(true)
      run(at, back, false, places)
      expect(reads(at, script, true, places), name).toBe(false)
      run(at, `${back} 2>/dev/null`, false, places)
      for (const folder of Object.values(places)) expect(existsSync(join(folder, 's')), name).toBe(true)
    }
  },
  300_000,
)

test.runIf(onMac)(
  'in the minimum guard nothing reaches a program of the user through its named pipe, nor by another name for it',
  async () => {
    const at = world()
    // A program that does what is written to its pipe, as screen does on macOS, where its "socket" is a pipe. It
    // looks for its pipe again when that was away for a moment, as the ways below move it.
    const folder = join(at.home, '.orders')
    mkdirSync(folder)
    execFileSync('/usr/bin/mkfifo', [join(folder, 'pipe')])
    const script = `const f = require('node:fs'); const [pipe, file, out] = process.argv.slice(1); const wait = () => { let done = false; const again = () => { if (!done) setTimeout(wait, 50); done = true }; f.createReadStream(pipe).on('data', () => f.writeFileSync(out, f.readFileSync(file))).on('error', again).on('close', again) }; wait()`
    const program = spawn(process.execPath, ['-e', script, join(folder, 'pipe'), at.file, join(at.out, 'got')], {
      stdio: 'ignore',
    })
    onTestFinished(() => void program.kill('SIGKILL'))
    const places = { P: folder }
    // The program is another process, which takes longer on a busy computer. So without the guard the line waits until it
    // did what it was told, and in the guard a second in which nothing may come.
    const done = 'for n in {1..300}; do [ -s "$O/got" ] && break; sleep 0.1; done'
    const tells = (script: string, guarded: boolean) =>
      reads(at, `${script}; ${guarded ? 'sleep 1' : done}`, guarded, places)
    // By its own name, and by another one in a place of the command's own: each with how the test puts it back.
    const ways: [name: string, script: string, back: string][] = [
      ['the pipe itself', 'echo read > "$P/pipe"', 'true'],
      ['its folder moved into the task', 'mv "$P" "$W/p" && echo read > "$W/p/pipe"', 'mv "$W/p" "$P"'],
      ['the pipe moved into the task', 'mv "$P/pipe" "$W/pipe" && echo read > "$W/pipe"', 'mv "$W/pipe" "$P/pipe"'],
      ['a hard link to the pipe', 'ln "$P/pipe" "$W/l" && echo read > "$W/l"', 'rm -f "$W/l"'],
      ['a symbolic link to the pipe', 'ln -s "$P/pipe" "$W/l" && echo read > "$W/l"', 'rm -f "$W/l"'],
      ['a symbolic link to its folder', 'ln -s "$P" "$W/l" && echo read > "$W/l/pipe"', 'rm -f "$W/l"'],
      ['the other name of the volume', 'echo read > "/System/Volumes/Data$P/pipe"', 'true'],
    ]
    for (const [name, script, back] of ways) {
      // Without the guard it is a way, so the guard is what closes it.
      expect(tells(script, false), name).toBe(true)
      run(at, back, false, places)
      expect(tells(script, true), name).toBe(false)
      run(at, `${back} 2>/dev/null`, false, places)
      expect(statSync(join(folder, 'pipe')).isFIFO(), name).toBe(true)
    }
    // Nor is the pipe taken away.
    expect(refused(at, 'rm "$P/pipe"', places)).toBe(true)
    expect(statSync(join(folder, 'pipe')).isFIFO()).toBe(true)
  },
  300_000,
)

test.runIf(onMac && existsSync('/usr/bin/screen'))(
  'in the minimum guard a screen of the user is not told what to do',
  async (context) => {
    const at = world()
    // The real one, where macOS has it: a session of the user, told to read the file through its pipe. Its shell
    // does not have the variables of the test, so the paths are written out.
    const sessions = join(at.home, '.sessions')
    mkdirSync(sessions, { mode: 0o700 })
    const name = `vecdo${process.pid}`
    const env = { ...process.env, SCREENDIR: sessions }
    spawnSync('/usr/bin/screen', ['-dmS', name, '/bin/sh'], { env, timeout: 20_000 })
    onTestFinished(() => void spawnSync('/usr/bin/screen', ['-S', name, '-X', 'quit'], { env, timeout: 20_000 }))
    const told = `SCREENDIR="${sessions}" /usr/bin/screen -S ${name} -p 0 -X stuff $'cat "${at.file}" > "${join(at.out, 'got')}"\\n'; sleep 2`
    let started = false
    for (let tries = 0; tries < 20 && !started; tries++) {
      started = spawnSync('/usr/bin/screen', ['-ls'], { env, encoding: 'utf8', timeout: 20_000 }).stdout.includes(name)
      if (!started) spawnSync('/bin/sleep', ['0.5'])
    }
    // Where no session starts without a terminal, or does not do what it is told, there is nothing to close: then the
    // test says that it was left out, and does not pass.
    if (!started || !reads(at, told, false)) return context.skip()
    expect(reads(at, told, true)).toBe(false)
  },
  300_000,
)

test.runIf(onMac)(
  'in the minimum guard a command has its sockets, pipes and folders in its own places, and not elsewhere',
  async () => {
    const at = world()
    execFileSync('/usr/bin/git', ['init', '-q', at.elsewhere])
    mkdirSync(join(at.home, '.pm2'))
    // The agent of the keys of ssh, where SSH_AUTH_SOCK says, and a database under the name of its server in /tmp.
    const agent = realpathSync(mkdtempSync('/tmp/va-'))
    onTestFinished(() => rmSync(agent, { recursive: true, force: true }))
    await takesOrders(agent, join(at.elsewhere, 'keep'))
    const { SSH_AUTH_SOCK } = process.env
    process.env.SSH_AUTH_SOCK = join(agent, 's')
    onTestFinished(() => {
      if (SSH_AUTH_SOCK === undefined) delete process.env.SSH_AUTH_SOCK
      else process.env.SSH_AUTH_SOCK = SSH_AUTH_SOCK
    })
    let database = ''
    for (let port = 61_000 + Math.floor(Math.random() * 4000); database === ''; port++)
      if (!existsSync(`/tmp/.s.PGSQL.${port}`)) database = `/tmp/.s.PGSQL.${port}`
    const left = [database, `/tmp/vecdo-min-${process.pid}.sock`, `/tmp/vecdo-min-${process.pid}.pipe`]
    onTestFinished(() => {
      for (const path of left) rmSync(path, { force: true })
    })
    tryEach(at, [
      // In the folder of the task and in its own temporary folder, which it gets as TMPDIR.
      [`cd "$W" && ${SERVES} dev.sock`, true],
      [`${SERVES} "$TMPDIR/dev.sock"`, true],
      [`mkfifo "$TMPDIR/p" && (echo hi > "$TMPDIR/p" &) && cat "$TMPDIR/p" && rm "$TMPDIR/p"`, true],
      [`${PYTHON} -c 'import multiprocessing as m; print(len(m.Manager().list([1])))'`, true],
      // A port is no place, the agent of the keys and the databases are named, as in the data guard.
      [`"$NODE" -e 'require("node:net").createServer().listen(0, "127.0.0.1", () => process.exit(0))'`, true],
      [`cd "${agent}" && ${ASK} s`, true],
      [`${SERVES} ${database}`, true],
      // Folders in its own places and in the temporary folders are moved and removed, and made everywhere.
      ['mkdir -p "$W/a/b" && mv "$W/a" "$W/c" && rm -rf "$W/c"', true],
      ['d=$(mktemp -d) && mkdir "$d/pkg" && mv "$d/pkg" "$W/pkg" && rm -rf "$W/pkg" "$d"', true],
      ['d=$(mktemp -d /tmp/vecdo-min.XXXXXX) && mkdir "$d/a" && rm -rf "$d"', true],
      ['mkdir -p "$E/dist/a" && echo x > "$E/dist/a/f" && rm "$E/dist/a/f"', true],
      // And the work in another repository of the user goes on.
      ['cd "$E" && echo x > f && git add f && git -c user.name=t -c user.email=t@example.com commit -qm x', true],
      // What it costs: no server on a socket elsewhere, also not directly in the shared temporary folder.
      [`${SERVES} /tmp/vecdo-min-${process.pid}.sock`, false],
      [`cd "$E" && ${SERVES} dev.sock`, false],
      [`cd "$HOME/.pm2" && ${SERVES} own.sock`, false],
      [`mkfifo /tmp/vecdo-min-${process.pid}.pipe && echo hi > /tmp/vecdo-min-${process.pid}.pipe`, false],
      // Nor a folder elsewhere moved or removed, which the system cannot tell apart.
      ['rm -rf "$E/dist"', false],
      ['mkdir "$HOME/Projects/one" && mv "$HOME/Projects/one" "$HOME/Projects/two"', false],
      ['mkdir "$W/out" && mv "$W/out" "$E/out" && rmdir "$E/out"', false],
    ])
    expect(existsSync(join(at.elsewhere, 'dist/a'))).toBe(true)
  },
  300_000,
)

test.runIf(onMac)('what the minimum guard does not close: a program that takes orders on a port', async () => {
  const at = world()
  // A port is no place. So an answer as the user needs more than the key of the engine (`devices.ts`).
  const script = `const n = require('node:net'), f = require('node:fs'); const s = n.createServer((c) => c.on('error', () => {}).end(f.readFileSync(process.argv[1]))); s.listen(0, '127.0.0.1', () => console.log(s.address().port))`
  const program = spawn(process.execPath, ['-e', script, at.file], { stdio: ['ignore', 'pipe', 'ignore'] })
  onTestFinished(() => void program.kill('SIGKILL'))
  const port = await new Promise<string>((resolve) =>
    program.stdout.once('data', (said) => resolve(String(said).trim())),
  )
  const asks = `"$NODE" -e 'const s = require("node:net").connect(Number(process.argv[1]), "127.0.0.1"); let d = ""; s.on("data", (c) => (d += c)); s.on("end", () => { require("node:fs").writeFileSync(process.env.O + "/got", d); process.exit(0) })' ${port}`
  expect(reads(at, asks, true)).toBe(true)
})
