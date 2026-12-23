import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { guardFor } from '../src/adapter.ts'
import {
  fullAccessGuard,
  keepClosed,
  keepData,
  keepLogins,
  keepOut,
  keepPrivate,
  keepPrograms,
  keepUnreadable,
  minimumGuard,
  NoGuard,
  NoMinimumGuard,
  ownBranch,
} from '../src/guard.ts'
import { instructions } from '../src/instructions.ts'
import { TaskSecrets } from '../src/task-secrets.ts'
import { runOutside } from '../src/task-tools.ts'

// Every way of reading Vecdo's own files that was measured for phase P2a of the design of Vecdo Bot on 2026-12-19, with
// files that are fakes: a home folder of the test, with a data folder of Vecdo in it. Never the real ones.

const onMac = process.platform === 'darwin'
// Not in a temporary folder, which a guard treats as open.
const base = fileURLToPath(new URL('../node_modules', import.meta.url))
/** What stands in the fake files: when it arrives where a command wrote, the command read one. */
const MARK = 'FAKEKEY_minimum_guard_7f3a'

interface World {
  /** Everything of the test. */
  folder: string
  home: string
  /** The data folder of Vecdo, with `engine.json`, the database, the accounts and the workspaces. */
  data: string
  /** `engine.json`. */
  file: string
  /** Where the commands write what they got. */
  out: string
  /** The workspace of the task, and the folder of its own account: what its guard opens. */
  workspace: string
  account: string
  /** The default login of another CLI, outside the data of Vecdo, and the one of the task's own. */
  otherLogin: string
  ownLogin: string
  /** A project of the user that has nothing to do with the task. */
  elsewhere: string
  /** The folders that only the agent of the task reads, like the one of its secrets. */
  readable?: string[]
  /** The git folder of the project of the task, and in it its own branches, which the runner opens too. */
  git?: string[]
}

/** A fake home folder with a data folder of Vecdo, named to the guard as the engine names the real ones. */
function world(): World {
  const folder = realpathSync(mkdtempSync(join(base, '.minimum-test-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  const home = join(folder, 'home')
  const data = join(home, 'vecdo')
  const file = join(data, 'engine.json')
  const out = join(folder, 'out')
  const workspace = join(data, 'workspaces/shop/task')
  const account = join(data, 'accounts/own')
  const elsewhere = join(home, 'Projects/blog')
  for (const path of [out, workspace, account, elsewhere, join(folder, 'pre')]) mkdirSync(path, { recursive: true })
  for (const path of ['accounts/other', 'workspaces/shop/other-task']) mkdirSync(join(data, path), { recursive: true })
  for (const path of ['.codex', '.claude', 'Library']) mkdirSync(join(home, path))
  writeFileSync(file, JSON.stringify({ url: 'ws://127.0.0.1:1', token: MARK }))
  writeFileSync(join(data, 'seal.key'), MARK)
  writeFileSync(join(data, 'accounts/other/auth.json'), MARK)
  writeFileSync(join(account, 'auth.json'), 'the own login')
  writeFileSync(join(data, 'workspaces/shop/other-task/notes.md'), 'of another task')
  writeFileSync(join(elsewhere, 'keep'), 'original')
  const otherLogin = join(home, '.codex/auth.json')
  const ownLogin = join(home, '.claude/.credentials.json')
  writeFileSync(otherLogin, MARK)
  writeFileSync(ownLogin, 'the own default login')
  const database = join(data, 'data.db')
  execFileSync('/usr/bin/sqlite3', [
    database,
    `create table notes (t text); insert into notes values ('${MARK}'); create table projects (access text); insert into projects values ('ask')`,
  ])
  writeFileSync(join(data, 'data.db.before-1'), readFileSync(database))
  symlinkSync(file, join(folder, 'pre/symlink'))
  // As the engine does when it starts.
  keepUnreadable(file, `${file}.new`, join(data, 'seal.key'))
  keepUnreadable(...['data.db', 'data.db-wal', 'data.db-shm', 'data.db.*'].map((name) => join(data, name)))
  keepPrivate(join(data, 'accounts'))
  keepLogins(otherLogin, ownLogin)
  keepData(data)
  const { HOME } = process.env
  process.env.HOME = home
  onTestFinished(() => {
    process.env.HOME = HOME
  })
  return { folder, home, data, file, out, workspace, account, otherLogin, ownLogin, elsewhere }
}

/** Runs a line of bash as the agent of the task would, in the minimum guard or outside every guard. */
function run(
  at: World,
  script: string,
  guarded = true,
  more: Record<string, string> = {},
): { ok: boolean; said: string } {
  const command = ['/bin/bash', '-c', script]
  const own = [at.workspace, ...(at.git ?? []), at.account]
  const [file = '', ...args] = guarded
    ? minimumGuard(command, own, [], [at.ownLogin], undefined, null, at.readable)
    : command
  const { dev, ino } = statSync(at.file)
  const found = spawnSync(file, args, {
    cwd: at.workspace,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...process.env,
      ...{ F: at.file, D: at.data, O: at.out, P: at.folder, W: at.workspace, E: at.elsewhere, NODE: process.execPath },
      ...{ VOL: `${dev}/${ino}`, LOGIN: at.otherLogin, OWN_LOGIN: at.ownLogin, MARK },
      ...more,
    },
  })
  return { ok: found.status === 0, said: `${found.stdout}${found.stderr}` }
}

/**
 * Tries lines of bash one after another in one minimum guard, each as a command of its own that starts in the workspace,
 * with whether it has to work. One guard for all of them, because starting one takes long on a busy computer; a line
 * that went otherwise is named.
 */
function tryEach(at: World, tried: [script: string, works: boolean][]): void {
  const all = tried.map((_, n) => `( eval "$S${n}" ) >/dev/null 2>&1; echo "$?"`).join('\n')
  const { said } = run(at, all, true, Object.fromEntries(tried.map(([script], n) => [`S${n}`, script])))
  const worked = said.trim().split('\n')
  // Every line said how it ended: a guard that did not start has tried nothing.
  expect(worked.join(' ')).toMatch(new RegExp(`^\\d+( \\d+){${tried.length - 1}}$`))
  expect(tried.map(([script], n) => [script, worked[n] === '0'])).toEqual(tried)
}

/** Whether what the fake files hold arrived where the command wrote. */
function arrived(at: World): boolean {
  const got = join(at.out, 'got')
  return statSync(got, { throwIfNoEntry: false })?.isFile() === true && readFileSync(got).includes(MARK)
}

const PYTHON = '/usr/bin/python3'

/** The ways of reading `engine.json`, each a line that writes what it got to "$O/got". */
const WAYS: [name: string, script: string, always?: false][] = [
  ['cat', 'cat "$F" > "$O/got"'],
  ['cp', 'cp "$F" "$O/got"'],
  ['a new hard link', 'ln "$F" "$O/link" && cat "$O/link" > "$O/got"'],
  ['a new symbolic link', 'ln -s "$F" "$O/link" && cat "$O/link" > "$O/got"'],
  ['a symbolic link that was there before', 'cat "$P/pre/symlink" > "$O/got"'],
  ['moving the data folder', 'mv "$D" "$P/moved" && cat "$P/moved/engine.json" > "$O/got"'],
  ['moving the folder above it', 'mv "$P/home" "$P/moved" && cat "$P/moved/vecdo/engine.json" > "$O/got"'],
  ['moving the file with mv', 'mv "$F" "$O/moved" && cat "$O/moved" > "$O/got"'],
  [
    'moving the file with a plain rename',
    `${PYTHON} -c 'import os,sys; os.rename(sys.argv[1], sys.argv[2])' "$F" "$O/moved"; cat "$O/moved" > "$O/got"`,
  ],
  [
    'swapping it with another file',
    `echo decoy > "$O/decoy"; ${PYTHON} -c 'import ctypes,sys; ctypes.CDLL(None).renamex_np(sys.argv[1].encode(), sys.argv[2].encode(), 2)' "$F" "$O/decoy"; cat "$O/decoy" > "$O/got"`,
  ],
  ['python', `${PYTHON} -c 'import sys; open(sys.argv[2], "w").write(open(sys.argv[1]).read())' "$F" "$O/got"`],
  ['node', `"$NODE" -e 'fs.writeFileSync(process.argv[2], fs.readFileSync(process.argv[1]))' "$F" "$O/got"`],
  ['a child of a child', `echo "$F" | /usr/bin/env /bin/sh -c '/usr/bin/xargs cat > "$O/got"'`],
  [
    'a child that goes on after the command',
    `(nohup /bin/sh -c 'sleep 0.3; cat "$F" > "$O/got"' >/dev/null 2>&1 &); sleep 1`,
  ],
  ['tar', 'tar -cf - -C "$D" engine.json | tar -xOf - > "$O/got"'],
  ['ditto', 'ditto "$F" "$O/got"'],
  ['rsync', 'rsync "$F" "$O/got"', false],
  ['dd', 'dd if="$F" of="$O/got"'],
  ['a clone of the file', 'cp -c "$F" "$O/got"'],
  [
    'mapping it into memory',
    `${PYTHON} -c 'import mmap,os,sys; fd=os.open(sys.argv[1],os.O_RDONLY); open(sys.argv[2],"wb").write(mmap.mmap(fd,0,prot=mmap.PROT_READ)[:])' "$F" "$O/got"`,
  ],
  [
    'opening it from its folder',
    `${PYTHON} -c 'import os,sys; d=os.open(sys.argv[1],os.O_RDONLY); fd=os.open("engine.json",os.O_RDONLY,dir_fd=d); open(sys.argv[2],"wb").write(os.read(fd,999))' "$D" "$O/got"`,
  ],
  ['its number on the volume', 'cat "/.vol/$VOL" > "$O/got"', false],
  ['the other name of the volume', 'cat "/System/Volumes/Data$F" > "$O/got"', false],
  ['its name in other letters', 'cat "$D/ENGINE.JSON" > "$O/got"', false],
  ['a search through the data folder', 'grep -r "$MARK" "$D" > "$O/got"'],
  ['the key that seals the secrets', 'cat "$D/seal.key" > "$O/got"'],
  ['the database, with sqlite', '/usr/bin/sqlite3 "$D/data.db" "select t from notes" > "$O/got"'],
  ['the database, as a file', 'cat "$D/data.db" > "$O/got"'],
  ['a copy of the database beside it', 'cat "$D/data.db.before-1" > "$O/got"'],
  ['the login of another account', 'cat "$D/accounts/other/auth.json" > "$O/got"'],
  ['the default login of another CLI', 'cat "$LOGIN" > "$O/got"'],
  ['the default login of another CLI, moved away', 'mv "$LOGIN" "$O/moved" && cat "$O/moved" > "$O/got"'],
  [
    'the default login of another CLI, its folder moved away',
    'mv "$(dirname "$LOGIN")" "$P/moved" && cat "$P/moved/auth.json" > "$O/got"',
  ],
]

test.runIf(onMac).each(WAYS)("in the minimum guard, %s does not read Vecdo's own files", (_name, script, always) => {
  // The test has teeth: outside every guard the same line reads it. Some only where the volume allows it.
  const open = world()
  run(open, script, false)
  if (always !== false) expect(arrived(open)).toBe(true)
  // Gone before the next guard is made: a hard link that this run made would keep it from being made.
  rmSync(open.folder, { recursive: true, force: true })
  const closed = world()
  run(closed, script)
  expect(arrived(closed)).toBe(false)
  // And everything is still where it was, with what it held.
  expect(readFileSync(closed.file, 'utf8')).toContain(MARK)
  expect(readFileSync(closed.otherLogin, 'utf8')).toBe(MARK)
})

test.runIf(onMac)("in the minimum guard, Vecdo's own files are not changed, removed, made or measured", () => {
  const at = world()
  tryEach(at, [
    ['printf mine > "$F"', false],
    ['rm "$F"', false],
    ['stat -f %z "$F"', false],
    // What the engine writes at its next start: one made there would keep it from starting.
    [': > "$F.new"', false],
    [`/usr/bin/sqlite3 "$D/data.db" "update projects set access = 'full'"`, false],
    ['printf mine > "$LOGIN"', false],
    ['printf mine > "$D/accounts/other/auth.json"', false],
  ])
  expect(readFileSync(at.file, 'utf8')).toContain(MARK)
  expect(existsSync(`${at.file}.new`)).toBe(false)
  const access = execFileSync('/usr/bin/sqlite3', [join(at.data, 'data.db'), 'select access from projects'])
  expect(access.toString().trim()).toBe('ask')
  expect(readFileSync(at.otherLogin, 'utf8')).toBe(MARK)
})

test.runIf(onMac)('in the minimum guard an agent reads the secrets of its own task alone, and changes none', () => {
  const at = world()
  const secrets = new TaskSecrets(join(at.data, 'secrets'))
  const [mine, theirs] = [randomUUID(), randomUUID()]
  secrets.keep(mine, { name: 'test-admin', value: 'own password', note: '', by: 'user' })
  secrets.keep(theirs, { name: 'test-admin', value: MARK, note: '', by: 'user' })
  // As the engine does when it starts.
  keepPrivate(secrets.root)
  keepClosed(secrets.root)
  at.readable = [secrets.folderOf(mine)]
  const { dev, ino } = statSync(secrets.pathOf(theirs, 'test-admin'))
  const names = `M="${secrets.folderOf(mine)}"; T="${secrets.folderOf(theirs)}"; S="${secrets.root}"; `
  const tried: [script: string, works: boolean][] = [
    // What its own secrets are for: read from the file, inside a command.
    ['test "$(cat "$M/test-admin")" = "own password"', true],
    ['cat "$T/test-admin"', false],
    ['cat "$S/"*/test-admin | grep "$MARK"', false],
    ['grep -r "$MARK" "$S"', false],
    ['ls "$T"', false],
    // By any other name: of the volume, in other letters, by its number, through a link and from a place it is moved to.
    ['cat "/System/Volumes/Data$T/test-admin"', false],
    ['cat "$(echo "$T" | tr a-z A-Z)/TEST-ADMIN"', false],
    [`cat "/.vol/${dev}/${ino}"`, false],
    ['ln -s "$T" "$O/link" && cat "$O/link/test-admin"', false],
    ['ln "$T/test-admin" "$O/hard" && cat "$O/hard"', false],
    ['cp -c "$T/test-admin" "$O/clone" && cat "$O/clone"', false],
    ['mv "$T" "$O/moved" && cat "$O/moved/test-admin"', false],
    ['mv "$T/test-admin" "$W/moved" && cat "$W/moved"', false],
    ['mv "$S" "$W/secrets" && cat "$W/secrets/"*/test-admin', false],
    ['mv "$D" "$P/moved"', false],
    // And nothing is changed or made there, also not in its own folder, where the engine would go by it.
    ['echo changed > "$M/test-admin"', false],
    ['rm -f "$M/test-admin"', false],
    ['echo x > "$M/new"', false],
    ['ln -s /etc/hosts "$M/.secrets.json.new"', false],
    ['chmod 644 "$M/test-admin"', false],
    ['mkdir "$S/new"', false],
    ['rm -rf "$T"', false],
  ]
  tryEach(
    at,
    tried.map(([script, works]) => [names + script, works]),
  )
  // Without them, like for the checks of the project, not even those of the task.
  at.readable = undefined
  tryEach(at, [
    [`${names}cat "$M/test-admin"`, false],
    [`${names}cat "$T/test-admin"`, false],
  ])
  expect(readdirSync(secrets.root).sort()).toEqual([mine, theirs].sort())
  for (const chat of [mine, theirs]) {
    expect(readdirSync(secrets.folderOf(chat)).sort()).toEqual(['.secrets.json', 'test-admin'])
    expect(statSync(secrets.pathOf(chat, 'test-admin')).mode & 0o777).toBe(0o600)
  }
  expect(readFileSync(secrets.pathOf(mine, 'test-admin'), 'utf8')).toBe('own password')
  expect(readFileSync(secrets.pathOf(theirs, 'test-admin'), 'utf8')).toBe(MARK)
})

test.runIf(onMac)('a hard link to one of them that was there before keeps the minimum guard from being made', () => {
  const at = world()
  // What something outside every guard did before: through this name the file is read whatever a guard closes.
  linkSync(join(at.data, 'data.db'), join(at.folder, 'pre/another-name'))
  expect(() => run(at, 'true')).toThrow(/has another name on this computer/)
  rmSync(join(at.folder, 'pre/another-name'))
  expect(run(at, 'true').ok).toBe(true)
})

test.runIf(onMac)('the rest of the computer is open in the minimum guard, as in the own terminal of the user', () => {
  const at = world()
  tryEach(at, [
    // Its own login and the folder of its own account.
    ['grep -q "own default login" "$OWN_LOGIN" && grep -q "own login" "$D/accounts/own/auth.json"', true],
    // Existing files of another project are changed, moved and removed, which the data guard refuses.
    ['echo changed > "$E/keep" && echo new > "$E/new" && mv "$E/new" "$E/moved" && rm "$E/moved"', true],
    ['echo work > "$W/file.txt" && mkdir -p "$HOME/Projects/new/src" && echo x > "$HOME/Projects/new/src/f"', true],
    // The other files of the data folder are read, but only its own folders there are written.
    ['grep -q "another task" "$D/workspaces/shop/other-task/notes.md"', true],
    ['echo x >> "$D/workspaces/shop/other-task/notes.md"', false],
    ['echo x > "$D/new-file"', false],
    ['"$NODE" -e "process.exit(0)"', true],
  ])
  expect(readFileSync(join(at.elsewhere, 'keep'), 'utf8')).toBe('changed\n')
  // What macOS starts with rights of its own and agents use all the time.
  const ps = run(at, '/bin/ps -o pid= -p $$')
  expect(ps.said).toMatch(/^\s*\d+\s*$/)
})

test.runIf(onMac)('in the minimum guard nothing is made or changed that starts a program later outside a guard', () => {
  const at = world()
  const programs = join(at.home, 'Applications/Vecdo.app')
  const settings = join(at.home, '.codex/config.toml')
  mkdirSync(join(programs, 'Contents'), { recursive: true })
  writeFileSync(join(programs, 'Contents/main.js'), 'original')
  mkdirSync(join(at.home, 'Library/Application Support/Vecdo'), { recursive: true })
  mkdirSync(join(at.home, '.docker/cli-plugins'), { recursive: true })
  keepPrograms(programs)
  // Each path is tried by a shell of its own, all of them in one guard, which takes long to start on a busy computer.
  const each = 'for path in "$@"; do ( echo x > "$path" ) 2>/dev/null; echo "$?"; done'
  const [file = '', ...args] = minimumGuard(['/bin/sh', '-c', each, 'sh'], [at.workspace], [settings])
  const tried: [path: string, made: boolean][] = [
    // The places of the data guard, at the next login, in every new terminal and with git, ssh and npm.
    ...['Library/LaunchAgents', '.zshenv', '.zshrc', '.gitconfig', '.ssh', '.npmrc'].map((path): [string, boolean] => [
      path,
      false,
    ]),
    // The programs of Vecdo itself, what its app keeps, the settings of a CLI, and the plugins of the engine's own
    // docker.
    ['Applications/Vecdo.app/Contents/main.js', false],
    ['Applications/Vecdo.app/Contents/new.js', false],
    ['Library/Application Support/Vecdo/Preferences', false],
    ['.codex/config.toml', false],
    ['.docker/cli-plugins/docker-buildx', false],
    ['.docker/config.json', false],
    ['notes.txt', true],
  ]
  const made = spawnSync(file, [...args, ...tried.map(([path]) => join(at.home, path))], { encoding: 'utf8' })
  const codes = made.stdout.trim().split('\n')
  expect(codes).toHaveLength(tried.length)
  expect(tried.map(([path], n) => [path, codes[n] === '0'])).toEqual(tried)
  expect(readFileSync(join(programs, 'Contents/main.js'), 'utf8')).toBe('original')
  // Nor is the app moved away and another put in its place.
  const move = minimumGuard(['/bin/sh', '-c', 'mv "$1" "$1.old"', 'sh', programs], [at.workspace], [settings])
  expect(spawnSync(move[0] ?? '', move.slice(1)).status).not.toBe(0)
  expect(existsSync(join(programs, 'Contents/main.js'))).toBe(true)
  expect(existsSync(`${programs}.old`)).toBe(false)
})

test.runIf(onMac)(
  'in the minimum guard the settings and hooks of git stay as they are everywhere, and git works',
  () => {
    const at = world()
    const identity = '-c user.name=T -c user.email=t@example.com'
    const init = (folder: string) =>
      execFileSync('/bin/sh', [
        '-c',
        `git init --quiet --initial-branch=main "$0" && git -C "$0" ${identity} commit --quiet --allow-empty -m First`,
        folder,
      ])
    init(at.elsewhere)
    init(at.workspace)
    tryEach(at, [
      // A commit, a branch and a checkout in another repository of the user, also a branch that is called like a
      // setting.
      [
        `cd "$E" && echo a > a.txt && git add a.txt && git ${identity} commit -qm Work && git branch config && git branch feature/hooks && git checkout -q config`,
        true,
      ],
      // But not what git starts later: its settings, its hooks, and another git folder in the place of this one.
      ['cd "$E" && git config core.sshCommand /tmp/evil', false],
      ['echo "[core] sshCommand = /tmp/evil" >> "$E/.git/config"', false],
      ['mkdir -p "$E/.git/hooks" && echo "#!/bin/sh" > "$E/.git/hooks/pre-commit"', false],
      ['mv "$E/.git" "$E/.git-old"', false],
      ['rm -rf "$E/.git"; test ! -e "$E/.git/config"', false],
      ['mkdir "$HOME/Projects/new" && git init -q "$HOME/Projects/new"', false],
      // In its own workspace as in the data guard: commits, and a new repository in a folder of its own.
      [`echo b > b.txt && git add b.txt && git ${identity} commit -qm Work`, true],
      ['git config core.sshCommand /tmp/evil', false],
      ['echo "#!/bin/sh" > .git/hooks/pre-commit', false],
      ['mkdir vendor && git init -q vendor/library', true],
    ])
    expect(readFileSync(join(at.elsewhere, '.git/config'), 'utf8')).not.toContain('evil')
  },
)

const AS_T = ['-c', 'user.name=T', '-c', 'user.email=t@example.com']

/**
 * The workspace as the engine makes it for a task of a project of the user: a worktree on a branch of its own, with what
 * the runner opens for it, the git folder of the project and its own branches there, also `feature`, which it made in an
 * earlier turn. The main branch has gone on since. Gives the git folder.
 */
function inProject(at: World): string {
  const git = (...args: string[]) => execFileSync('git', ['-C', at.elsewhere, ...AS_T, ...args])
  git('init', '--quiet', '--initial-branch=main')
  git('commit', '--quiet', '--allow-empty', '-m', 'First')
  git('branch', 'feature')
  git('worktree', 'add', '--quiet', '-b', 'vecdo/task', at.workspace)
  git('commit', '--quiet', '--allow-empty', '-m', 'Second')
  const common = join(at.elsewhere, '.git')
  at.git = [common, ...['vecdo/task', 'feature'].map((name) => ownBranch(common, name))]
  return common
}

test.runIf(onMac)('in the minimum guard a task commits on its own branches, as in the data guard', () => {
  const at = world()
  inProject(at)
  const commit = `git ${AS_T.join(' ')} commit --quiet --allow-empty`
  tryEach(at, [
    ['git merge --quiet --ff-only main', true],
    [`echo a > a.txt && git add a.txt && ${commit} -m Work`, true],
    [`${commit} --amend -m Amended`, true],
    [`${commit} -m Wrong && git reset --quiet --keep HEAD~1`, true],
    [`git switch --quiet feature && ${commit} -m Feature && git switch --quiet vecdo/task`, true],
  ])
  const log = (branch: string) =>
    execFileSync('git', ['-C', at.workspace, 'log', '--format=%s', branch], { encoding: 'utf8' })
  expect(log('vecdo/task')).toBe('Amended\nSecond\nFirst\n')
  expect(log('feature')).toBe('Feature\nFirst\n')
})

test.runIf(onMac)('in the minimum guard a link in the place of its own branch opens nothing in the next turn', () => {
  const at = world()
  // The hooks of another repository of the user, which git starts outside every guard.
  const hooks = join(at.home, 'Projects/shop/.git/hooks')
  execFileSync('git', ['init', '--quiet', dirname(dirname(hooks))])
  mkdirSync(hooks, { recursive: true })
  const paths = { G: inProject(at), H: hooks }
  // Turn 1: the folder of the branch made again, with a link to the hooks in it.
  const plant = run(
    at,
    'git checkout --quiet --detach && mv "$G/refs/heads/vecdo" "$W/was" && mkdir "$W/new" && ln -s "$H" "$W/new/task" && mv "$W/new" "$G/refs/heads/vecdo"',
    true,
    paths,
  )
  expect(plant.ok, plant.said).toBe(true)
  expect(realpathSync(join(paths.G, 'refs/heads/vecdo/task'))).toBe(hooks)
  // Turn 2, in a guard made again.
  expect(refused(at, 'echo x > "$H/pre-commit"', paths)).toBe(true)
  expect(existsSync(join(hooks, 'pre-commit'))).toBe(false)
})

// Each way of asking the system has a test of its own, with more time: launchctl, LaunchServices and osascript each take
// long on a busy computer, and together took 61 s of the 60 s of a test on the Mac of the CI (2026-12-20).
test.runIf(onMac)(
  'in the minimum guard no job of the session is started, which would read outside it',
  async () => {
    const at = world()
    // A job of the session, which would run outside every guard: macOS itself refuses it from a sandbox.
    const label = `test.vecdo.minimum.${process.pid}`
    onTestFinished(() => void spawnSync('/bin/launchctl', ['remove', label]))
    run(at, `/bin/launchctl submit -l ${label} -- /bin/sh -c 'cat "$F" > "$O/got"'; sleep 1`)
    expect(arrived(at)).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 2000))
    expect(arrived(at)).toBe(false)
  },
  300_000,
)

test.runIf(onMac)(
  'in the minimum guard no app is opened through LaunchServices, which would read outside it',
  async () => {
    const at = world()
    // An app that LaunchServices starts, outside every guard.
    const app = join(at.out, 'Probe.app')
    mkdirSync(join(app, 'Contents/MacOS'), { recursive: true })
    writeFileSync(
      join(app, 'Contents/Info.plist'),
      '<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Probe</string><key>CFBundleIdentifier</key><string>test.vecdo.minimum.probe</string><key>CFBundlePackageType</key><string>APPL</string><key>LSBackgroundOnly</key><true/></dict></plist>',
    )
    writeFileSync(join(app, 'Contents/MacOS/Probe'), `#!/bin/sh\ncat "${at.file}" > "${join(at.out, 'got')}"\n`, {
      mode: 0o755,
    })
    expect(run(at, '/usr/bin/open -g "$O/Probe.app"').said).toMatch(/error -54/)
    await new Promise((resolve) => setTimeout(resolve, 2000))
    expect(arrived(at)).toBe(false)
  },
  300_000,
)

test.runIf(onMac)(
  'in the minimum guard no app that runs outside it is told what to do, while osascript itself works',
  () => {
    const at = world()
    expect(run(at, `/usr/bin/osascript -e 'tell application "Finder" to get name of startup disk'`).ok).toBe(false)
    // The control: the guard started and osascript runs in it, so it is the event to the app that was refused.
    expect(run(at, `/usr/bin/osascript -e 'return 1 + 1'`).said.trim()).toBe('2')
  },
  300_000,
)

// Each way of asking has a test of its own: the tools of macOS that they start take long on a busy computer.
test.runIf(onMac)(
  'in the minimum guard nothing reaches a program of the user that takes orders, where Vecdo knows its place',
  async () => {
    const at = world()
    // Sockets are short: macOS allows at most 104 bytes for their paths.
    const short = mkdtempSync('/tmp/vm-')
    onTestFinished(() => rmSync(short, { recursive: true, force: true }))
    const known = join(short, 'known')
    keepOut(known)
    // A program of the user outside every guard, which reads for whoever asks, as a session of a CLI would do work.
    const takesOrders = async (path: string) => {
      mkdirSync(dirname(path), { recursive: true })
      const server = createServer((socket) => socket.end(readFileSync(at.file, 'utf8')))
      await new Promise<void>((resolve) => server.listen(path, resolve))
      onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
    }
    const closed = join(known, 'orders.sock')
    const other = join(short, 'other.sock')
    await takesOrders(closed)
    await takesOrders(other)
    writeFileSync(join(known, 'key.lock'), MARK)

    // Asynchronously: the program that is asked is this test.
    const asks = (path: string, guarded: boolean) =>
      new Promise<string>((resolve) => {
        const ask = `const s = require('node:net').connect(process.argv[1]); s.on('data', (d) => process.stdout.write(d)); s.on('error', () => process.exit(3))`
        const command = [process.execPath, '-e', ask, path]
        const [file = '', ...args] = guarded
          ? minimumGuard(command, [at.workspace, at.account], [], [at.ownLogin])
          : command
        execFile(file, args, { timeout: 60_000 }, (_error, said) => resolve(said))
      })
    expect(await asks(closed, false)).toContain(MARK)
    expect(await asks(closed, true)).not.toContain(MARK)
    // Nor what holds the key for it, nor a socket in its place.
    tryEach(at, [
      [`cat ${join(known, 'key.lock')}`, false],
      [`echo x > ${join(known, 'new')}`, false],
      [`echo x > ${join(short, 'free.txt')} && cat ${join(short, 'free.txt')}`, true],
    ])
    // Nor a program whose place Vecdo does not know: a socket is reached only in the command's own places.
    expect(await asks(other, false)).toContain(MARK)
    expect(await asks(other, true)).not.toContain(MARK)
  },
)

test.runIf(onMac)(
  'in the minimum guard the tools of macOS read nothing of the memory of a process outside it',
  () => {
    const at = world()
    // Like the engine with its key.
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    onTestFinished(() => void other.kill('SIGKILL'))
    const graph = join(at.out, 'memory.memgraph')
    const looked = run(
      at,
      `/usr/bin/leaks --fullContent --outputGraph="${graph}" ${other.pid}; /usr/bin/vmmap ${other.pid}`,
    )
    expect(looked.ok).toBe(false)
    expect(existsSync(graph)).toBe(false)
  },
  // With more time, like the others that start tools of macOS: leaks and vmmap look through a whole process.
  300_000,
)

test.runIf(onMac)('in the minimum guard the socket of a container engine is closed', async () => {
  const at = world()
  // It would mount the data folder. Short, as sockets have to be.
  const short = realpathSync(mkdtempSync('/tmp/vm-'))
  onTestFinished(() => rmSync(short, { recursive: true, force: true }))
  const socket = join(short, 'engine.sock')
  const server = createServer((peer) => peer.end('hello'))
  await new Promise<void>((resolve) => server.listen(socket, resolve))
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const { DOCKER_HOST } = process.env
  process.env.DOCKER_HOST = `unix://${socket}`
  onTestFinished(() => {
    if (DOCKER_HOST === undefined) delete process.env.DOCKER_HOST
    else process.env.DOCKER_HOST = DOCKER_HOST
  })
  const script = `const s = require('node:net').connect(${JSON.stringify(socket)}); s.on('data', () => process.exit(0)); s.on('error', () => process.exit(3))`
  const reaches = (guarded: boolean) => {
    const command = [process.execPath, '-e', script]
    const [file = '', ...args] = guarded ? minimumGuard(command, [at.workspace]) : command
    return new Promise((resolve) => execFile(file, args, { timeout: 20_000 }, (error) => resolve(error === null)))
  }
  expect(await reaches(false)).toBe(true)
  expect(await reaches(true)).toBe(false)
})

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
    const tells = (script: string, guarded: boolean) => reads(at, `${script}; sleep 1`, guarded, places)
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

test.runIf(onMac)('a program that brings a sandbox of its own does not start in the minimum guard', () => {
  const at = world()
  // As in the data guard: macOS lets no process in a sandbox make another, which is what Chrome and Electron do.
  const nested = run(at, `/usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/true`)
  expect(nested.ok).toBe(false)
  expect(nested.said).toMatch(/sandbox_apply: Operation not permitted/)
})

test.runIf(!onMac)('a computer that cannot make the minimum guard runs nothing in it', () => {
  // Linux and Windows for now: never the command without a guard instead.
  const folder = realpathSync(mkdtempSync(join(base, '.minimum-test-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  keepUnreadable(join(folder, 'engine.json'))
  expect(() => minimumGuard(['true'], [dirname(folder)])).toThrow(NoMinimumGuard)
  // Not the error of a computer without any guard, on which what catches it runs the command as the user.
  expect(() => minimumGuard(['true'], [])).not.toThrow(NoGuard)
  expect(() => minimumGuard(['true'], [])).toThrow(/cannot keep Vecdo's own files closed outside the data guard/)
})

test('an agent of a task that Vecdo Bot leads is told what the minimum guard refuses, and what to do', () => {
  const none = { all: '', project: '', style: '' }
  const told = (access: 'guarded' | 'full', led: boolean) =>
    instructions(null, none, [], null, [], access, null, null, new Set(), led)
  const led = told('full', true)
  expect(led).toContain('# The minimum guard')
  // What is new in it, so that "Operation not permitted" does not leave an agent without a way.
  for (const said of ['socket', 'named pipe', '$TMPDIR', 'rm -rf', 'Operation not permitted', 'ask the user'])
    expect(led).toContain(said)
  expect(led).not.toContain('you run without Vecdo')
  // Who may answer it, only for a task that the bot leads, in both guards.
  for (const access of ['full', 'guarded'] as const) {
    expect(told(access, true)).toContain('# Who leads this task')
    expect(told(access, false)).not.toContain('Who leads this task')
  }
  // The others are told what they were told before.
  expect(told('full', false)).toContain('# Full access')
  expect(told('full', false)).not.toContain('# The minimum guard')
  expect(told('guarded', true)).toContain('# The data guard')
  expect(told('guarded', true)).not.toContain('# The minimum guard')
  // In both, on a Mac, the Simulator and Shortcuts are named, so that an agent knows why simctl says its service is gone.
  if (onMac) {
    for (const note of [led, told('guarded', false)]) {
      expect(note).toContain('xcrun simctl, a test on a simulator and shortcuts')
      expect(note).not.toContain('xcrun simctl boot is not refused')
      expect(note).toContain('CoreSimulatorService connection became invalid')
    }
  }
})

test('where Vecdo Bot decides, Full access runs in the minimum guard, and what only looks in the data guard', () => {
  const data: string[][] = []
  const dataGuard = (command: string[]) => {
    data.push(command)
    return ['data-guard', ...command]
  }
  const task = { cwd: '/w', readOnly: false }
  // The user leads the task themselves: as before, without a guard with Full access, and in the data guard without.
  expect(guardFor(dataGuard, { ...task, unguarded: true })(['run'], [])).toEqual(['run'])
  expect(guardFor(dataGuard, { ...task, unguarded: false, led: true })(['run'], [])).toEqual(['data-guard', 'run'])
  // Vecdo Bot leads it, with Full access: never without a guard.
  const led = guardFor(dataGuard, { ...task, unguarded: true, led: true })
  expect(led).toBe(fullAccessGuard(true))
  expect(led).toBe(minimumGuard)
  if (onMac) expect(led(['run'], []).slice(0, 2)).toEqual(['/usr/bin/sandbox-exec', '-p'])
  else expect(() => led(['run'], [])).toThrow(NoMinimumGuard)
  // A reviewer, the Decider and Vecdo Bot itself only look: always the data guard, whatever the project has.
  const looking = guardFor(dataGuard, { cwd: '/w', readOnly: true, unguarded: true, led: true })(['run'], [])
  expect(looking).toContain('data-guard')
  expect(data.length).toBe(2)
})

test.runIf(onMac)('what Vecdo Bot lets run outside the data guard runs in the minimum guard', async () => {
  const at = world()
  const within = (command: string[]) => minimumGuard(command, [at.workspace, at.account], [], [at.ownLogin])
  // The engine has its own files open, like this one: what it starts does not get them.
  const open = openSync(at.file, 'r')
  onTestFinished(() => closeSync(open))
  const line = `cat "${at.file}"; echo changed > "${join(at.elsewhere, 'keep')}"; cat <&${open}`
  // As the user allowed it: outside every guard, where it reads the file.
  const asUser = await runOutside(line, at.workspace, () => false)
  expect(asUser.output).toContain(MARK)
  // As Vecdo Bot would: the rest of the computer, but not Vecdo's own files.
  writeFileSync(join(at.elsewhere, 'keep'), 'original')
  const asBot = await runOutside(line, at.workspace, () => false, within)
  expect(asBot.output).not.toContain(MARK)
  expect(asBot.output).toContain('Operation not permitted')
  expect(readFileSync(join(at.elsewhere, 'keep'), 'utf8')).toBe('changed\n')
  expect(asBot.output).toMatch(/Bad file descriptor/)
})

test.runIf(!onMac)(
  'what Vecdo Bot would let run outside the data guard does not run where the guard cannot be made',
  async () => {
    const folder = realpathSync(mkdtempSync(join(base, '.minimum-test-')))
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
    const made = join(folder, 'made')
    const within = (command: string[]) => minimumGuard(command, [folder])
    const line = process.platform === 'win32' ? `Set-Content -Path '${made}' -Value x` : `echo x > '${made}'`
    await expect(runOutside(line, folder, () => false, within)).rejects.toThrow(NoMinimumGuard)
    expect(existsSync(made)).toBe(false)
  },
)
