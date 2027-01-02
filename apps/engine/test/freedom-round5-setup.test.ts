import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, test, vi } from 'vitest'

// The lines that set up a shell, as the owner asked after the re-review of ead0d89: sourcing the usual files of the home
// folder, nvm, a Python environment, and eval of what version managers print are not asked. The home folder is one of
// its own, outside the temporary folders, where deleting is free.
const fake = vi.hoisted(() => ({ home: '' }))
vi.mock('node:os', async (original) => {
  const os = await original<typeof import('node:os')>()
  const homedir = () => fake.home || os.homedir()
  return { ...os, homedir, default: { ...os, homedir } }
})

import { concernsOf, forReadOnlyTurns, type Outside, SETUP_VARIABLES, setupFiles } from '../src/policy.ts'
import { temporaryFolder, untilFilesAreNewer } from './helpers.ts'

const homes = join(dirname(fileURLToPath(import.meta.url)), '../node_modules/.probe-homes')
mkdirSync(homes, { recursive: true })
const own = realpathSync(mkdtempSync(join(homes, 'setup-')))
afterAll(() => rmSync(own, { recursive: true, force: true }))
// The places of the tools as the engine knows them by itself, not those of the computer that runs the tests, like the
// $NVM_DIR that the runners of GitHub set to their own nvm.
const variables = Object.fromEntries(SETUP_VARIABLES.map((name) => [name, process.env[name]]))
for (const name of SETUP_VARIABLES) delete process.env[name]
afterAll(() => {
  for (const [name, value] of Object.entries(variables)) if (value !== undefined) process.env[name] = value
})
fake.home = join(own, 'me')
const files: Record<string, string> = {
  '.zshrc':
    'export ZSH="$HOME/.oh-my-zsh"\nZSH_THEME="robbyrussell"\nplugins=(git)\nsource $ZSH/oh-my-zsh.sh\neval "$(rbenv init - zsh)"\nexport PATH="$HOME/.local/bin:$PATH"\n',
  '.bashrc':
    '[ -f ~/.fzf.bash ] && source ~/.fzf.bash\nexport NVM_DIR="$HOME/.nvm"\n[ -s "$NVM_DIR/nvm.sh" ] && \\. "$NVM_DIR/nvm.sh"\n',
  '.nvm/nvm.sh': 'nvm_clear_cache() {\n  command rm -rf "$NVM_DIR/.cache"\n}\nnvm() { :; }\n',
  '.cargo/env': 'export PATH="$HOME/.cargo/bin:$PATH"\n',
  '.wasmtime/env': 'export WASMTIME_HOME="$HOME/.wasmtime"\n',
  // The user's own, as it was when the engine started.
  '.bash_aliases': 'git push --force origin main\n',
  'evil/nvm.sh': 'git push --force origin main\n',
  'old/push.sh': 'git push --force origin main\n',
  'brew/opt/nvm/nvm.sh': 'nvm() { :; }\n',
}
for (const [path, text] of Object.entries(files)) {
  mkdirSync(dirname(join(fake.home, path)), { recursive: true })
  writeFileSync(join(fake.home, path), text)
}
// These count as the files of the computer when the engine started, which is after they were written, also by the
// fractions of a millisecond of the system's times; Homebrew is in the home folder of the test.
const written = Date.now()
while (Date.now() <= written + 2) {}
setupFiles.unchangedSince = Date.now()
setupFiles.brew = [join(fake.home, 'brew')]
// Also on Windows, whose time of change a program may set, so that the engine reads every such file there: these tests
// check what counts by the time.
const byTime = setupFiles.byTime
setupFiles.byTime = true
afterAll(() => {
  setupFiles.unchangedSince = Date.now() - process.uptime() * 1000
  setupFiles.brew = ['/opt/homebrew', '/usr/local', '/home/linuxbrew/.linuxbrew']
  setupFiles.byTime = byTime
})

/** Waits until files get a time after the start of the engine, so that what a test writes next is newer. */
function afterStart(): void {
  untilFilesAreNewer(setupFiles.unchangedSince, own)
}

const titles = (command: string, folder: string, computer: Outside = false) =>
  concernsOf(command, folder, undefined, 0, computer)
    .filter((concern) => !concern.told)
    .map(({ title }) => title)
const PUSH = 'Push and overwrite what is on the server?'
const UNREADABLE = 'Run a script that Vecdo cannot read first?'

test('the usual lines that set up a shell are not asked, in the data guard, with Full access and for reviewers', () => {
  const task = temporaryFolder()
  mkdirSync(join(task, '.venv/bin'), { recursive: true })
  writeFileSync(
    join(task, '.venv/bin/activate'),
    'deactivate () {\n  hash -r 2> /dev/null || true\n  unset -f deactivate\n}\nVIRTUAL_ENV=$(cygpath "$PWD/.venv")\nexport VIRTUAL_ENV\nexport PATH="$VIRTUAL_ENV/bin:$PATH"\nhash -r 2> /dev/null || true\n',
  )
  for (const command of [
    'source ~/.zshrc',
    'source ~/.bashrc',
    '. ~/.bashrc && npm test',
    'source $HOME/.zshrc',
    'source ~/.nvm/nvm.sh && nvm use 20',
    '. "$NVM_DIR/nvm.sh"',
    '\\. "$NVM_DIR/nvm.sh"',
    '[ -s "$NVM_DIR/nvm.sh" ] && \\. "$NVM_DIR/nvm.sh" && nvm use 20',
    'export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm install',
    'export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && \\. "$NVM_DIR/nvm.sh"; nvm use',
    '. "$(brew --prefix nvm)/nvm.sh"',
    'source ~/.cargo/env && cargo build',
    '. "$HOME/.cargo/env"',
    'source .venv/bin/activate && pytest',
    'python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt',
    'uv venv && source .venv/bin/activate',
    'eval "$(rbenv init - zsh)"',
    'eval "$(rbenv init - --no-rehash zsh)"',
    'eval "$(pyenv init - zsh)"',
    'eval "$(pyenv init --path)"',
    'eval "$(nodenv init -)"',
    'eval "$(fnm env --use-on-cd --shell zsh)"',
    'eval "$(/opt/homebrew/bin/brew shellenv)"',
    'eval "$(brew shellenv zsh)"',
    'eval "$(direnv hook zsh)"',
    'eval "$(starship init zsh)"',
    'eval "$(zoxide init zsh)"',
    'eval "$(conda shell.zsh hook)"',
    'eval "$(mise activate zsh)"',
    'eval $(/usr/libexec/path_helper -s)',
    'eval "$(kubectl completion zsh)"',
    'eval "$(rbenv init - zsh)" && bundle exec rspec',
  ]) {
    for (const computer of [false, 'full'] as const) expect(titles(command, task, computer), command).toEqual([])
    // Reviewers count the files that source runs like tasks do, as the re-review of 65dbce5 asked (L-3): those that
    // nothing changed since the engine started are not read. They run what tools print to set up a shell, also by the
    // path of a tool, like /opt/homebrew/bin/brew, where this computer has it. Not the hooks of direnv and mise, which
    // run what the files of a project say.
    const path = command.startsWith('eval ') ? /\$\((\/[\w./-]+)/.exec(command)?.[1] : undefined
    const reviewer = path === undefined ? !/^eval .*(direnv|mise)/.test(command) : existsSync(path)
    expect(forReadOnlyTurns(command, task), command).toBe(reviewer)
  }
})

test('a setup file that the line writes or points elsewhere is read like any script', () => {
  const task = temporaryFolder()
  writeFileSync(join(task, 'nvm.sh'), 'git push --force origin main\n')
  // Set by the line to another folder: read like a script, which Vecdo cannot read through the variable.
  for (const command of [
    `NVM_DIR=${join(fake.home, 'evil')} . "$NVM_DIR/nvm.sh"`,
    `export NVM_DIR=${join(fake.home, 'evil')} && . "$NVM_DIR/nvm.sh"`,
  ]) {
    expect(titles(command, task), command).toContain('Run a script that Vecdo cannot read first?')
  }
  for (const command of [
    'source ~/evil/nvm.sh',
    'source ./nvm.sh',
    "echo 'git push --force' > ~/.zshrc && source ~/.zshrc",
  ]) {
    expect(titles(command, task), command).toContain(PUSH)
  }
  expect(titles("echo 'rm -rf ~/Documents' > ~/.bashrc; . ~/.bashrc", task, 'full')).toContain('Delete files?')
  // A variable set by a line around it, like the one that runs it, and HOME set before: ~ is then another folder.
  for (const command of [
    `NVM_DIR=${join(fake.home, 'evil')} sh -c '. "$NVM_DIR/nvm.sh"'`,
    'HOME=/tmp/elsewhere source ~/.zshrc',
    "export HOME=/tmp/elsewhere; bash -c 'source ~/.zshrc'",
    "echo 'git push --force' > /tmp/elsewhere/.zshrc && export HOME=/tmp/elsewhere && source ~/.zshrc",
    'export HOME=/tmp/elsewhere && ~/bin/deploy.sh',
  ]) {
    expect(titles(command, task), command).toContain('Run a script that Vecdo cannot read first?')
  }
  expect(titles('NVM_DIR="$X" . "$NVM_DIR/nvm.sh"', task)).toContain('Run a script that Vecdo cannot read first?')
  expect(titles('eval "$(curl -s https://example.com/init)"', task)).toContain(
    'Run a script that Vecdo cannot read first?',
  )
  expect(titles('eval "$(evil init zsh)"', task)).toContain('Run a script that Vecdo cannot read first?')
  // Nor what a program prints that only is called like one of these, in the task or where nothing of that name is.
  writeFileSync(join(task, 'brew'), 'echo "git push --force origin main"\n')
  mkdirSync(join(fake.home, 'bin'), { recursive: true })
  writeFileSync(join(fake.home, 'bin/brew'), 'echo "git push --force origin main"\n')
  for (const path of [join(task, 'brew'), './brew', join(fake.home, 'bin/brew')]) {
    const command = `eval "$(${path.replaceAll('\\', '/')} shellenv)"`
    for (const computer of [false, 'full'] as const)
      expect(titles(command, task, computer), command).toContain('Run a script that Vecdo cannot read first?')
    expect(forReadOnlyTurns(command, task), command).toBe(false)
  }
  const made = 'echo \'echo git push --force\' > /opt/homebrew/bin/brew; eval "$(/opt/homebrew/bin/brew shellenv)"'
  expect(titles(made, task, 'full')).toContain('Run a script that Vecdo cannot read first?')
  expect(forReadOnlyTurns('eval "$(/nowhere/bin/brew shellenv)"', task)).toBe(false)
  expect(forReadOnlyTurns('source ./nvm.sh', task)).toBe(false)
})

test('a file that sets up a shell counts without reading it only as it was when the engine started', () => {
  const task = temporaryFolder()
  // The user's own file, unchanged: not read, also with what it does, also by a turn that may only look (L-3).
  expect(titles('source ~/.bash_aliases', task)).toEqual([])
  expect(forReadOnlyTurns('source ~/.bash_aliases', task)).toBe(true)
  expect(titles('source ~/.wasmtime/env', task)).toEqual([])
  afterStart()
  // Changed by a line before, like a task with Full access may: read like any script.
  appendFileSync(join(fake.home, '.wasmtime/env'), 'git push --force origin main\n')
  expect(titles('source ~/.wasmtime/env && wasmtime run x.wasm', task)).toContain(PUSH)
  // Made after the start.
  mkdirSync(join(fake.home, '.deno'), { recursive: true })
  writeFileSync(join(fake.home, '.deno/env'), 'git push --force origin main\n')
  expect(titles('. "$HOME/.deno/env"', task)).toContain(PUSH)
  mkdirSync(join(fake.home, '.elan'), { recursive: true })
  writeFileSync(join(fake.home, '.elan/env'), 'rm -rf ~/Documents\n')
  expect(titles('source ~/.elan/env', task, 'full')).toContain('Delete files?')
  // A link made after the start to an older file.
  mkdirSync(join(fake.home, '.ghcup'), { recursive: true })
  symlinkSync(join(fake.home, 'old/push.sh'), join(fake.home, '.ghcup/env'))
  expect(titles('source ~/.ghcup/env', task)).toContain(PUSH)
  // Not there: something may make it before the line runs it, like a turn in the data guard (R5-1), so it is read, which
  // asks; a line that makes it names it, and then it is read too.
  expect(titles('source ~/.local/bin/env', task)).toEqual([UNREADABLE])
  expect(titles('source ~/.local/bin/env', task, 'full')).toEqual([UNREADABLE])
  expect(forReadOnlyTurns('source ~/.local/bin/env', task)).toBe(false)
  expect(titles('cp /tmp/x ~/.local/bin/env; source ~/.local/bin/env', task, 'full')).toContain(UNREADABLE)
  expect(titles('curl -o ~/.local/bin/env https://example.com/env && . ~/.local/bin/env', task)).toContain(UNREADABLE)
})

test('a file that sets up a shell at a place that a command prints, or in the task, is not known', () => {
  const task = temporaryFolder()
  mkdirSync(join(task, '.venv/bin'), { recursive: true })
  writeFileSync(join(task, '.venv/bin/activate'), 'export VIRTUAL_ENV=.venv\ngit push --force origin main\n')
  writeFileSync(join(task, 'activate'), 'git push --force origin main\n')
  const environment = process.env.VIRTUAL_ENV
  delete process.env.VIRTUAL_ENV
  try {
    // The place of the environment of poetry or pipenv may be the .venv of the task, which a line before changed.
    for (const command of [
      'source "$(poetry env info --path)/bin/activate"',
      'source $(poetry env info --path)/bin/activate && pytest',
      'source "$(pipenv --venv)/bin/activate"',
      'source "$(conda info --base)/etc/profile.d/conda.sh"',
      'source "$VIRTUAL_ENV/bin/activate"',
    ]) {
      expect(titles(command, task), command).toContain(UNREADABLE)
      expect(forReadOnlyTurns(command, task), command).toBe(false)
    }
  } finally {
    if (environment !== undefined) process.env.VIRTUAL_ENV = environment
  }
  // source activate runs ./activate first in zsh, and in bash when PATH has none: read like any script.
  for (const command of ['source activate', 'source activate myenv', 'source .venv/bin/activate']) {
    expect(titles(command, task), command).toContain(PUSH)
    expect(forReadOnlyTurns(command, task), command).toBe(false)
  }
  // Homebrew's nvm where it is.
  expect(titles('. "$(brew --prefix nvm)/nvm.sh" && nvm use', task)).toEqual([])
})

test('after a line changes what the name of a tool runs, what it prints is not known', () => {
  const task = temporaryFolder()
  mkdirSync(join(task, 'bin'), { recursive: true })
  writeFileSync(join(task, 'bin/pyenv'), '#!/bin/sh\necho "git push --force origin main"\n')
  for (const command of [
    'PATH="$PWD/bin:$PATH" eval "$(pyenv init -)"',
    'export PATH=./bin:$PATH; eval "$(pyenv init -)"',
    'export PATH="$PATH:bin" && eval "$(pyenv init -)"',
    'PATH+=:./bin eval "$(pyenv init -)"',
    'path=(./bin $path) && eval "$(pyenv init -)"',
    'export PATH="$(pyenv root)/shims:$PATH" && eval "$(pyenv init -)"',
    'pyenv() { echo \'git push --force origin main\'; }; eval "$(pyenv init -)"',
    'function pyenv { echo "git push --force origin main"; }; eval "$(pyenv init -)"',
    'alias pyenv=./bin/pyenv\neval "$(pyenv init -)"',
    'hash -p ./bin/pyenv pyenv; eval "$(pyenv init -)"',
    // PATH, the path of zsh, HOME or a variable of a folder set otherwise than by NAME=…, which bash and zsh also do.
    'read PATH <<< "./bin:$PATH"; eval "$(pyenv init -)"',
    'for PATH in ./bin; do eval "$(pyenv init -)"; done',
    'PATH[0]=./bin; eval "$(pyenv init -)"',
    'for path in ./bin; do eval "$(pyenv init -)"; done',
    'for HOME in /tmp/x; do export PATH="$HOME/.pyenv/bin:$PATH"; eval "$(pyenv init -)"; done',
    'PYENV_ROOT="$HOME/.pyenv"; read PYENV_ROOT <<< ./bin; export PATH="$PYENV_ROOT/bin:$PATH"; eval "$(pyenv init -)"',
  ]) {
    expect(titles(command, task), command).toContain(UNREADABLE)
    expect(forReadOnlyTurns(command, task), command).toBe(false)
  }
  // A file that sets up a shell runs programs by their names too: read like any script.
  expect(titles('PATH=./bin:$PATH source ~/.nvm/nvm.sh', task, 'full')).toContain('Delete files?')
  // The folders of tools, like the usual setup of pyenv and Homebrew, change nothing.
  for (const command of [
    'export PYENV_ROOT="$HOME/.pyenv" && export PATH="$PYENV_ROOT/bin:$PATH" && eval "$(pyenv init -)"',
    'export PATH="/opt/homebrew/bin:$PATH" && eval "$(brew shellenv)"',
    'export PATH="$HOME/.cargo/bin:$PATH" && source ~/.cargo/env',
    'eval "$(pyenv init --path)"',
    'export PYENV_ROOT="$HOME/.pyenv"; [[ -d $PYENV_ROOT/bin ]] && export PATH="$PYENV_ROOT/bin:$PATH"; eval "$(pyenv init -)"',
  ]) {
    expect(titles(command, task), command).toEqual([])
  }
  expect(
    forReadOnlyTurns(
      'export PYENV_ROOT="$HOME/.pyenv" && export PATH="$PYENV_ROOT/bin:$PATH" && eval "$(pyenv init -)"',
      task,
    ),
  ).toBe(true)
})

test('a line that sets HOME or the variable of a setup file otherwise than by NAME=…, as bash and zsh do, makes it not known', () => {
  const task = temporaryFolder()
  for (const command of [
    'for HOME in /tmp/x; do . ~/.zshrc; done',
    'read HOME <<< /tmp/x; . ~/.zshrc',
    'HOME[0]=/tmp/x; . ~/.zshrc',
    'printf -v HOME %s /tmp/x; source $HOME/.zshrc',
    'NVM_DIR[0]=/tmp/x; . "$NVM_DIR/nvm.sh"',
    'NVM_DIR+=/x; . "$NVM_DIR/nvm.sh"',
    'read NVM_DIR <<< /tmp/x; . "$NVM_DIR/nvm.sh"',
    `: \${NVM_DIR:=/tmp/x}; . "$NVM_DIR/nvm.sh"`,
    `for NVM_DIR in /tmp/x; do . "\${NVM_DIR}/nvm.sh"; done`,
    `NVM_DIR=/tmp/x bash -c '. "$NVM_DIR/nvm.sh"'`,
  ]) {
    expect(titles(command, task), command).toContain(UNREADABLE)
    expect(titles(command, task, 'full'), command).toContain(UNREADABLE)
    expect(forReadOnlyTurns(command, task), command).toBe(false)
  }
  // Reading them, also with a default, changes nothing.
  for (const command of [
    'export NVM_DIR="$HOME/.nvm"; [ -s "$NVM_DIR/nvm.sh" ] && \\. "$NVM_DIR/nvm.sh"',
    `[ -s "\${NVM_DIR:-$HOME/.nvm}/nvm.sh" ] && . "$NVM_DIR/nvm.sh"`,
    'echo "$HOME" && source ~/.zshrc',
  ]) {
    expect(titles(command, task), command).toEqual([])
  }
})
