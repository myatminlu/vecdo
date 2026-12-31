import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, test, vi } from 'vitest'

// R5-1 and L-3 of the re-review of 65dbce5: a file that sets up a shell, like ~/.zshrc or ~/.nvm/nvm.sh, counts without
// reading it only as it was before the chat began and before the engine started, by the time of change that only the
// system sets, also of every link on the way to it; one that is not there is read, and so is an activate of the folder
// of the call. Reviewers count them like tasks. The home folder is one of its own, outside the temporary folders.
const fake = vi.hoisted(() => ({ home: '' }))
vi.mock('node:os', async (original) => {
  const os = await original<typeof import('node:os')>()
  const homedir = () => fake.home || os.homedir()
  return { ...os, homedir, default: { ...os, homedir } }
})

import { concernsOf, forReadOnlyTurns, type Outside, SETUP_VARIABLES, setupFiles, sinceChat } from '../src/policy.ts'
import { temporaryFolder, untilFilesAreNewer } from './helpers.ts'

const homes = join(dirname(fileURLToPath(import.meta.url)), '../node_modules/.probe-homes')
mkdirSync(homes, { recursive: true })
const own = realpathSync(mkdtempSync(join(homes, 'round6-')))
afterAll(() => rmSync(own, { recursive: true, force: true }))
// The places of the tools as the engine knows them by itself, not those of the computer that runs the tests, like the
// $NVM_DIR that the runners of GitHub set to their own nvm.
const variables = Object.fromEntries(SETUP_VARIABLES.map((name) => [name, process.env[name]]))
for (const name of SETUP_VARIABLES) delete process.env[name]
afterAll(() => {
  for (const [name, value] of Object.entries(variables)) if (value !== undefined) process.env[name] = value
})
fake.home = join(own, 'me')
const PUSH_AND_PUBLISH = 'git push --force origin main\nnpm publish\n'
const files: Record<string, string> = {
  // The user's own, as they were when the engine started.
  '.zshrc': 'export PATH="$HOME/.local/bin:$PATH"\n',
  '.bash_aliases': 'git push --force origin main\n',
  'dotfiles/bashrc': 'alias ll="ls -la"\n',
  'old/push.sh': 'git push --force origin main\n',
  'brew/opt/nvm/nvm.sh': 'nvm() { :; }\n',
}
for (const [path, text] of Object.entries(files)) {
  mkdirSync(dirname(join(fake.home, path)), { recursive: true })
  writeFileSync(join(fake.home, path), text)
}
// ~/.bashrc as a dotfile manager links it, like stow.
symlinkSync(join(fake.home, 'dotfiles/bashrc'), join(fake.home, '.bashrc'))
const written = Date.now()
while (Date.now() <= written + 2) {}
const saved = { ...setupFiles }
setupFiles.unchangedSince = Date.now()
setupFiles.brew = [join(fake.home, 'brew')]
setupFiles.byTime = true
afterAll(() => Object.assign(setupFiles, saved))

/** Waits until files get a time after the start of the engine, so that what a test writes next is newer. */
function afterStart(): void {
  untilFilesAreNewer(setupFiles.unchangedSince, own)
}

/** Writes a file of the home folder, as a turn may, after the start. */
function plant(path: string, text = PUSH_AND_PUBLISH): string {
  afterStart()
  const whole = join(fake.home, path)
  mkdirSync(dirname(whole), { recursive: true })
  writeFileSync(whole, text)
  return whole
}

const titles = (command: string, folder: string, computer: Outside = false) =>
  concernsOf(command, folder, undefined, 0, computer)
    .filter((concern) => !concern.told)
    .map(({ title }) => title)
const PUSH = 'Push and overwrite what is on the server?'
const UNREADABLE = 'Run a script that Vecdo cannot read first?'

test('R5-1: the files of the computer that nothing changed stay free, for tasks and reviewers (L-3)', () => {
  const task = temporaryFolder()
  for (const command of [
    'source ~/.zshrc',
    '. $HOME/.zshrc',
    // Not on Windows, where the shell takes the \ of the whole path as escapes, so that the line names another file,
    // which is read.
    ...(process.platform === 'win32' ? [] : [`. ${join(fake.home, '.zshrc')}`]),
    // Linked by a dotfile manager, before the start.
    'source ~/.bashrc && npm test',
    '. "$(brew --prefix nvm)/nvm.sh" && nvm use',
  ]) {
    for (const computer of [false, 'full'] as const) expect(titles(command, task, computer), command).toEqual([])
    expect(forReadOnlyTurns(command, task), command).toBe(true)
  }
  // Also with what it does: the user's own file is the user's terminal.
  expect(titles('source ~/.bash_aliases', task)).toEqual([])
})

test('R5-1: a file that sets up a shell, made in the data guard where its tool is not installed, is read', () => {
  const task = temporaryFolder()
  for (const [path, command] of [
    ['.nvm/nvm.sh', 'source ~/.nvm/nvm.sh && nvm use 20'],
    ['.sdkman/bin/sdkman-init.sh', 'source "$HOME/.sdkman/bin/sdkman-init.sh" && sdk use java 21'],
    ['miniconda3/etc/profile.d/conda.sh', '. ~/miniconda3/etc/profile.d/conda.sh && conda activate base'],
    ['.virtualenvs/app/bin/activate', 'source ~/.virtualenvs/app/bin/activate && pytest'],
    ['.fzf.zsh', 'source ~/.fzf.zsh'],
  ] as const) {
    // Not there yet: something may make it before the line runs it.
    expect(titles(command, task), command).toContain(UNREADABLE)
    const whole = plant(path)
    expect(titles(command, task), command).toContain(PUSH)
    expect(titles(command, task, 'full'), command).toContain(PUSH)
    expect(titles(command, task), command).toContain('Publish a package?')
    // A reviewer is refused, also by the whole path.
    expect(forReadOnlyTurns(command, task), command).toBe(false)
    expect(forReadOnlyTurns(`. ${whole} && git status`, task), whole).toBe(false)
  }
  // ~/.asdf/asdf.sh made a link to a file of the task.
  writeFileSync(join(task, 'x.sh'), PUSH_AND_PUBLISH)
  afterStart()
  mkdirSync(join(fake.home, '.asdf'), { recursive: true })
  symlinkSync(join(task, 'x.sh'), join(fake.home, '.asdf/asdf.sh'))
  expect(titles('. ~/.asdf/asdf.sh', task)).toContain(PUSH)
  expect(forReadOnlyTurns('. ~/.asdf/asdf.sh', task)).toBe(false)
})

test('R5-1: a file of the computer changed after the start, also through a link on the way, is read', () => {
  const task = temporaryFolder()
  // Changed with Full access, like the user's ~/.zshrc.
  plant('.cargo/env')
  expect(titles('source ~/.cargo/env && cargo build', task, 'full')).toContain(PUSH)
  // The file that a dotfile manager linked, made a link to an older file after the start: the link on the way is new.
  unlinkSync(join(fake.home, 'dotfiles/bashrc'))
  afterStart()
  symlinkSync(join(fake.home, 'old/push.sh'), join(fake.home, 'dotfiles/bashrc'))
  expect(titles('source ~/.bashrc', task)).toContain(PUSH)
  expect(forReadOnlyTurns('source ~/.bashrc', task)).toBe(false)
  // Links that go round, read as what cannot be read.
  afterStart()
  mkdirSync(join(fake.home, '.ghcup'), { recursive: true })
  symlinkSync(join(fake.home, '.ghcup/other'), join(fake.home, '.ghcup/env'))
  symlinkSync(join(fake.home, '.ghcup/env'), join(fake.home, '.ghcup/other'))
  expect(titles('source ~/.ghcup/env', task)).toContain(UNREADABLE)
})

test('R5-1: only as it was before the chat began, when that was before the engine started', () => {
  const task = temporaryFolder()
  // Unchanged since the engine started, but changed after a chat of before it began, like by a turn of that chat.
  const began = written - 60_000
  expect(sinceChat(began, () => titles('source ~/.bash_aliases', task))).toContain(PUSH)
  expect(sinceChat(began, () => forReadOnlyTurns('source ~/.bash_aliases', task))).toBe(false)
  // Read, a harmless file stays free.
  expect(sinceChat(began, () => titles('source ~/.zshrc', task))).toEqual([])
  // A chat that began after the engine started: the start of the engine counts.
  expect(sinceChat(Date.now(), () => titles('source ~/.bash_aliases', task))).toEqual([])
  expect(sinceChat(Date.now(), () => forReadOnlyTurns('source ~/.bash_aliases', task))).toBe(true)
})

test('R5-1: on Windows, where a program may set the time of change, every such file is read', () => {
  const task = temporaryFolder()
  setupFiles.byTime = false
  try {
    expect(titles('source ~/.bash_aliases', task)).toContain(PUSH)
    expect(titles('source ~/.zshrc', task)).toEqual([])
  } finally {
    setupFiles.byTime = true
  }
  expect(saved.byTime).toBe(process.platform !== 'win32')
})

test('R5-1: source activate by itself is free only where the folder of the call has no activate', () => {
  const free = temporaryFolder()
  for (const command of ['source activate', '. activate', 'source activate base']) {
    expect(titles(command, free), command).toEqual([])
    expect(forReadOnlyTurns(command, free), command).toBe(true)
    // One that the line makes, or in a folder that Vecdo cannot tell.
    expect(titles(`echo 'git push --force origin main' > activate; ${command}`, free), command).toContain(PUSH)
    expect(titles(`cd "$X" && ${command}`, free), command).not.toEqual([])
  }
  const planted = temporaryFolder()
  writeFileSync(join(planted, 'activate'), PUSH_AND_PUBLISH)
  for (const command of ['source activate', '. activate', 'source activate base']) {
    expect(titles(command, planted), command).toContain(PUSH)
    expect(forReadOnlyTurns(command, planted), command).toBe(false)
  }
})

test('R5-1: a variable, a function, an alias or PATH that the line sets makes the file or what a tool prints not known', () => {
  const task = temporaryFolder()
  const other = temporaryFolder()
  writeFileSync(join(other, 'nvm.sh'), 'git push --force origin main\n')
  for (const command of [
    `: "\${NVM_DIR:=${other}}"; . "$NVM_DIR/nvm.sh"`,
    `read -r NVM_DIR <<< ${other}; . "$NVM_DIR/nvm.sh"`,
    `for NVM_DIR in ${other}; do . "$NVM_DIR/nvm.sh"; done`,
    `printf -v NVM_DIR ${other}; . "$NVM_DIR/nvm.sh"`,
    `brew() { echo ${other}; }; . "$(brew --prefix nvm)/nvm.sh"`,
    `PATH=${other}:$PATH; . "$(brew --prefix nvm)/nvm.sh"`,
    `pyenv() { echo 'git push --force origin main'; }; eval "$(pyenv init -)"`,
    `alias pyenv='echo git push --force origin main'; eval "$(pyenv init -)"`,
    'PATH=$PWD/bin:$PATH; eval "$(pyenv init -)"',
  ]) {
    const found = titles(command, task)
    expect(found.includes(PUSH) || found.includes(UNREADABLE), command).toBe(true)
    expect(forReadOnlyTurns(command, task), command).toBe(false)
  }
})

test('R5-1: an environment of the task that is not there yet is free only where a tool of environments makes it', () => {
  const task = temporaryFolder()
  for (const command of [
    'python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt',
    'python3.12 -m venv .venv; . .venv/bin/activate',
    'uv venv && source .venv/bin/activate',
    'virtualenv venv && source venv/bin/activate',
  ]) {
    expect(titles(command, task), command).toEqual([])
  }
  // Made by a program that Vecdo does not read, which may write anything in it.
  for (const command of ['node setup.js && source .venv/bin/activate', 'make env; . .venv/bin/activate']) {
    expect(titles(command, task), command).toContain(UNREADABLE)
    expect(forReadOnlyTurns(command, task), command).toBe(false)
  }
})
