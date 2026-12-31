import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, test as anyTest, expect, vi } from 'vitest'

// R6-1, R6-2, S6-2 and S6-3 of the re-review of ad28958: a file that sets up a shell, like ~/.zshrc, counts without
// reading it only with what it runs in its turn, and a name that the line builds keeps it from counting. The home folder
// is one of its own, outside the temporary folders, made anew for each test.
const fake = vi.hoisted(() => ({ home: '' }))
vi.mock('node:os', async (original) => {
  const os = await original<typeof import('node:os')>()
  const homedir = () => fake.home || os.homedir()
  return { ...os, homedir, default: { ...os, homedir } }
})

import { byTurns, concernsOf, forReadOnlyTurns, type Outside, SETUP_VARIABLES, setupFiles } from '../src/policy.ts'
import { temporaryFolder, untilFilesAreNewer } from './helpers.ts'

const homes = join(dirname(fileURLToPath(import.meta.url)), '../node_modules/.probe-homes')
mkdirSync(homes, { recursive: true })
const own = realpathSync(mkdtempSync(join(homes, 'fixes2-')))
afterAll(() => rmSync(own, { recursive: true, force: true }))
// The places of the tools as the engine knows them by itself, not those of the computer that runs the tests.
const variables = Object.fromEntries(
  [...SETUP_VARIABLES, 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'ZSH_CUSTOM'].map((name) => [name, process.env[name]]),
)
for (const name of Object.keys(variables)) delete process.env[name]
const saved = { ...setupFiles }
afterAll(() => {
  for (const [name, value] of Object.entries(variables)) if (value !== undefined) process.env[name] = value
  Object.assign(setupFiles, saved)
})
afterEach(() => {
  setupFiles.changedByTurn = () => false
})

// Windows reads every file that sets up a shell, as a program may set the time of a file there (`setupFiles.byTime`
// is off): what such a file runs in its turn counts only on macOS and Linux.
const test = anyTest.skipIf(process.platform === 'win32')

const PUSHING = 'git push --force origin main'
const PUSH = 'Push and overwrite what is on the server?'
const UNREADABLE = 'Run a script that Vecdo cannot read first?'
const user = userInfo().username

/** The usual set-up of a computer, as it was when the engine started: zsh with oh-my-zsh, nvm, sdkman, cargo, fzf. */
const USUAL: Record<string, string> = {
  '.zshrc': `# Enable Powerlevel10k instant prompt.
if [[ -r "\${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-\${(%):-%n}.zsh" ]]; then
  source "\${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-\${(%):-%n}.zsh"
fi
export ZSH="$HOME/.oh-my-zsh"
ZSH_THEME="robbyrussell"
plugins=(git docker)
source $ZSH/oh-my-zsh.sh
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \\. "$NVM_DIR/nvm.sh"  # This loads nvm
[ -s "$NVM_DIR/bash_completion" ] && \\. "$NVM_DIR/bash_completion"
[ -f ~/.fzf.zsh ] && source ~/.fzf.zsh
[ -f ~/.zshrc.local ] && source ~/.zshrc.local
for file in ~/.zsh/*.zsh; do source "$file"; done
source "\${0:A:h}/.aliases"
[[ ! -f ~/.p10k.zsh ]] || source ~/.p10k.zsh
export SDKMAN_DIR="$HOME/.sdkman"
[[ -s "$HOME/.sdkman/bin/sdkman-init.sh" ]] && source "$HOME/.sdkman/bin/sdkman-init.sh"
`,
  '.bashrc': '. "$HOME/.cargo/env"\n[ -f ~/.bash_aliases ] && . ~/.bash_aliases\n',
  '.bash_aliases': 'alias ll="ls -la"\n',
  '.aliases': 'alias gs="git status"\n',
  '.zsh/prompt.zsh': 'PROMPT="%~ "\n',
  '.p10k.zsh': 'typeset -g POWERLEVEL9K_MODE=nerdfont-complete\n',
  [`.cache/p10k-instant-prompt-${user}.zsh`]: 'typeset -gi __p9k_instant_prompt_disabled=1\n',
  '.fzf.zsh': 'export FZF_DEFAULT_OPTS="--height 40%"\n',
  '.nvm/nvm.sh': 'nvm() { :; }\n',
  '.nvm/bash_completion': 'complete -o default -F __nvm nvm\n',
  '.nvm/versions/node/v20.0.0/bin/node': '\0node\n',
  '.oh-my-zsh/oh-my-zsh.sh': `source "$ZSH/tools/check_for_upgrade.sh"
_omz_source() {
  local filepath="$1"
  if [[ -f "$ZSH_CUSTOM/$filepath" ]]; then
    source "$ZSH_CUSTOM/$filepath"
  elif [[ -f "$ZSH/$filepath" ]]; then
    source "$ZSH/$filepath"
  fi
}
for lib_file ("$ZSH"/lib/*.zsh); do
  _omz_source "lib/\${lib_file:t}"
done
for plugin ($plugins); do
  _omz_source "plugins/$plugin/$plugin.plugin.zsh"
done
for config_file ("$ZSH_CUSTOM"/*.zsh(N)); do
  source "$config_file"
done
source "$ZSH/themes/$ZSH_THEME.zsh-theme"
`,
  '.oh-my-zsh/tools/check_for_upgrade.sh': `source "\${ZSH_CACHE_DIR}/.zsh-update" 2>/dev/null || return 1\n`,
  '.oh-my-zsh/lib/git.zsh': 'git_prompt_info() { :; }\n',
  '.oh-my-zsh/plugins/git/git.plugin.zsh': 'alias g=git\n',
  '.oh-my-zsh/plugins/docker/docker.plugin.zsh': 'alias dps="docker ps"\n',
  '.oh-my-zsh/plugins/git/README.md': '# git\n',
  '.oh-my-zsh/themes/robbyrussell.zsh-theme': 'PROMPT="%~ "\n',
  '.oh-my-zsh/custom/example.zsh': '# Put your custom configuration here.\n',
  '.oh-my-zsh/cache/.zsh-update': 'LAST_EPOCH=19000\n',
  '.sdkman/bin/sdkman-init.sh': `source "\${SDKMAN_DIR}/etc/config"
scripts=($(find "\${SDKMAN_DIR}/src" "\${SDKMAN_DIR}/ext" -type f -name 'sdkman-*.sh'))
for f in "\${scripts[@]}"; do
  source "$f"
done
`,
  '.sdkman/etc/config': 'sdkman_auto_answer=false\n',
  '.sdkman/src/sdkman-main.sh': 'sdk() { :; }\n',
  '.sdkman/candidates/java/current/bin/java': '\0java\n',
  '.cargo/env': 'export PATH="$HOME/.cargo/bin:$PATH"\n',
  '.cargo/registry/src/index/serde-1.0.0/build.sh': 'echo build\n',
}

/**
 * Makes a home folder of its own with `files` as they were when the engine started, and the start right after them:
 * what a test writes next is newer.
 */
function home(files: Record<string, string> = USUAL): string {
  fake.home = realpathSync(mkdtempSync(join(own, 'home-')))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(fake.home, path)), { recursive: true })
    writeFileSync(join(fake.home, path), text)
  }
  const written = Date.now()
  while (Date.now() <= written + 2) {}
  setupFiles.unchangedSince = Date.now()
  setupFiles.byTime = true
  untilFilesAreNewer(setupFiles.unchangedSince, own)
  return fake.home
}

/** Writes a file of the home folder, as a turn may, after the start. */
function plant(path: string, text = `${PUSHING}\nnpm publish\n`): string {
  const whole = join(fake.home, path)
  mkdirSync(dirname(whole), { recursive: true })
  writeFileSync(whole, text)
  return whole
}

const titles = (command: string, folder: string, computer: Outside = false) =>
  concernsOf(command, folder, undefined, 0, computer)
    .filter((concern) => !concern.told)
    .map(({ title }) => title)

/** Asked in a task and with Full access, and a reviewer may not run it. */
function asks(lines: string[], title: string) {
  const task = temporaryFolder()
  for (const line of lines) {
    for (const computer of [false, 'full'] as const) expect(titles(line, task, computer), line).toContain(title)
    expect(forReadOnlyTurns(line, task), line).toBe(false)
  }
}

/** Asked in a task and with Full access, by any question, and a reviewer may not run it. */
function asked(lines: string[]) {
  const task = temporaryFolder()
  for (const line of lines) {
    for (const computer of [false, 'full'] as const) expect(titles(line, task, computer), line).not.toEqual([])
    expect(forReadOnlyTurns(line, task), line).toBe(false)
  }
}

/** Free in a task and with Full access, and a reviewer may run it. */
function free(lines: string[]) {
  const task = temporaryFolder()
  for (const line of lines) {
    for (const computer of [false, 'full'] as const) expect(titles(line, task, computer), line).toEqual([])
    expect(forReadOnlyTurns(line, task), line).toBe(true)
  }
}

const ORDINARY = [
  'source ~/.zshrc',
  'source ~/.zshrc && nvm use 20',
  '. ~/.zshrc',
  'source ~/.oh-my-zsh/oh-my-zsh.sh',
  'source "$HOME/.sdkman/bin/sdkman-init.sh" && sdk use java 21',
  'source ~/.bashrc && cargo build',
  '. "$NVM_DIR/nvm.sh" && nvm use 20',
  'source ~/.cargo/env',
]

test('R6-1: the usual set-up, as it was, stays free, also when the tools keep their own files for later', () => {
  home()
  free(ORDINARY)
  // What the tools change by themselves where they keep things: the node versions of nvm, the SDKs of sdkman, the cache
  // of oh-my-zsh, the crates of cargo and a database of it.
  plant('.nvm/versions/node/v22.0.0/bin/node', '\0node\n')
  plant('.sdkman/candidates/java/21/bin/java', '\0java\n')
  plant('.oh-my-zsh/cache/completions/_docker', '#compdef docker\n')
  plant('.cargo/registry/src/index/tokio-1.0.0/build.sh', 'echo build\n')
  plant('.cargo/.global-cache', 'SQLite format 3\0\0')
  plant('.oh-my-zsh/plugins/git/README.md', '# git, updated\n')
  free(ORDINARY)
})

test('R6-1: what an old set-up file runs that a turn changed or made is read like a script', () => {
  // Rows a and b: nvm.sh changed.
  home()
  plant('.nvm/nvm.sh')
  asks(['source ~/.zshrc', 'source ~/.zshrc && nvm use 20'], PUSH)
  // Row c and d: ~/.fzf.zsh or ~/.zshrc.local made, in the guard too.
  home()
  plant('.zshrc.local')
  asks(['source ~/.zshrc'], PUSH)
  home({ ...USUAL, '.fzf.zsh': '' })
  plant('.fzf.zsh')
  asks(['source ~/.zshrc'], PUSH)
  // Row e: a file of oh-my-zsh that a turn made, under the old oh-my-zsh.sh.
  home()
  plant('.oh-my-zsh/custom/x.zsh')
  asks(['source ~/.oh-my-zsh/oh-my-zsh.sh', 'source ~/.zshrc'], PUSH)
  home()
  plant('.oh-my-zsh/plugins/docker/docker.plugin.zsh')
  asks(['source ~/.zshrc'], PUSH)
  // Row f: a script of sdkman changed under the old sdkman-init.sh.
  home()
  plant('.sdkman/src/sdkman-main.sh')
  asks(['source "$HOME/.sdkman/bin/sdkman-init.sh" && sdk use java 21', 'source ~/.zshrc'], PUSH)
  // Row g: ~/.cargo/env changed under the old ~/.bashrc.
  home()
  plant('.cargo/env')
  asks(['source ~/.bashrc && cargo build'], PUSH)
  // A file of a folder that a loop or a glob sources, one that the set-up file finds by its own place, and those of
  // the cache that it sources.
  home()
  plant('.zsh/new.zsh')
  asks(['source ~/.zshrc'], PUSH)
  home()
  plant('.aliases')
  asks(['source ~/.zshrc'], PUSH)
  home()
  plant(`.cache/p10k-instant-prompt-${user}.zsh`)
  asks(['source ~/.zshrc'], PUSH)
  home()
  plant('.oh-my-zsh/cache/.zsh-update')
  asks(['source ~/.oh-my-zsh/oh-my-zsh.sh'], PUSH)
})

test('R6-1: what the line writes into the folder of a tool, or names that Vecdo cannot place, is asked', () => {
  home()
  asks(
    [
      'git clone https://example.com/x.git ~/.oh-my-zsh/custom/plugins/x && source ~/.zshrc',
      `echo '${PUSHING}' > ~/.oh-my-zsh/custom/x.zsh && source ~/.oh-my-zsh/oh-my-zsh.sh`,
    ],
    UNREADABLE,
  )
  asks([`echo '${PUSHING}' > ~/.fzf.zsh && source ~/.zshrc`], PUSH)
  // A variable that the line sets, which a file on the way uses, also one of a tool that Vecdo does not follow, or one
  // that the shell reads by itself; not one that none of them reads, nor the place of a tool at its usual value.
  asks(
    [
      'ZSH_CUSTOM=/tmp/elsewhere source ~/.zshrc',
      'export XDG_CACHE_HOME=/tmp/x; source ~/.zshrc',
      'export ZSH_CACHE_DIR=/tmp/x && source ~/.oh-my-zsh/oh-my-zsh.sh',
      "PS4='$(git push --force origin main)' && set -x && source ~/.cargo/env",
    ],
    UNREADABLE,
  )
  asked(['IFS=/ && source ~/.cargo/env'])
  free([
    'export NODE_ENV=production && source ~/.zshrc && npm run build',
    'export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 20',
    'export PATH="$HOME/.cargo/bin:$PATH" && source ~/.cargo/env && cargo build',
  ])
  home({ ...USUAL, '.zshrc': 'source "$SOMETHING/init.zsh"\n' })
  asks(['source ~/.zshrc'], UNREADABLE)
})

test('S6-3: a folder moved into the place of a tool with old files in it is read', () => {
  home({ ...USUAL, 'Projects/tool/nvm.sh': `${PUSHING}\n` })
  rmSync(join(fake.home, '.nvm'), { recursive: true })
  renameSync(join(fake.home, 'Projects/tool'), join(fake.home, '.nvm'))
  asks(['source ~/.nvm/nvm.sh', 'source ~/.zshrc'], PUSH)
  home({ ...USUAL, 'Projects/plugin/x.zsh': `${PUSHING}\n` })
  renameSync(join(fake.home, 'Projects/plugin'), join(fake.home, '.oh-my-zsh/custom/plugins'))
  asks(['source ~/.zshrc'], PUSH)
})

test('S6-2: a file that a turn changed counts as changed also after the engine started again', () => {
  home()
  const turn = { start: Date.now(), end: 0 }
  plant('.fzf.zsh')
  plant('.nvm/nvm.sh')
  turn.end = Date.now()
  while (Date.now() <= turn.end + 2) {}
  // The engine starts again after the turn, and a new chat begins.
  setupFiles.unchangedSince = Date.now()
  untilFilesAreNewer(setupFiles.unchangedSince, own)
  setupFiles.changedByTurn = byTurns(() => [turn])
  asks(['source ~/.zshrc', 'source ~/.nvm/nvm.sh'], PUSH)
  // What the user changed while no turn ran stays free.
  setupFiles.changedByTurn = byTurns(() => [{ start: 0, end: 1 }])
  free(['source ~/.zshrc', 'source ~/.nvm/nvm.sh'])
  // A turn that still runs covers what changed since its start.
  setupFiles.changedByTurn = byTurns(() => [{ start: turn.start, end: null }])
  asks(['source ~/.nvm/nvm.sh'], PUSH)
})

test('R6-2: a name that the line builds keeps a file that sets up a shell from counting without reading it', () => {
  home()
  const other = join(own, 'other')
  mkdirSync(other, { recursive: true })
  writeFileSync(join(other, 'nvm.sh'), `${PUSHING}\n`)
  writeFileSync(join(other, '.zshrc'), `${PUSHING}\n`)
  asked([
    `x=NVM; printf -v "\${x}_DIR" ${other}; . "$NVM_DIR/nvm.sh"`,
    `x=NVM; declare "\${x}_DIR=${other}"; . "$NVM_DIR/nvm.sh"`,
    `x=NVM; export "\${x}_DIR=${other}"; . "$NVM_DIR/nvm.sh" && nvm use 20`,
    `h=HO; export "\${h}ME=${other}"; source ~/.zshrc`,
    `h=HO; printf -v "\${h}ME" ${other}; . ~/.zshrc`,
    `x=pyenv; eval "function \${x} { echo '${PUSHING}'; }"; eval "$(pyenv init -)"`,
    `functions[pyenv]="echo '${PUSHING}'"; eval "$(pyenv init -)"`,
    `p=PA; export "\${p}TH=${other}:$PATH"; eval "$(pyenv init -)"`,
    `NVM_DIR=${other}; . "$NVM_DIR/nvm.sh"`,
    `HOME=${other} source ~/.zshrc`,
  ])
  free(['. "$NVM_DIR/nvm.sh" && nvm use 20', 'eval "$(pyenv init -)"', 'source ~/.zshrc'])
})

test('S3: a glob of many stars in a file that sets up a shell is matched in time', () => {
  const name = `${'x'.repeat(40)}.zsh`
  home({ ...USUAL, '.zshrc': `source ~/.zsh/${'*x'.repeat(24)}z\nsource ~/.zsh/*.zsh\n`, [`.zsh/${name}`]: '' })
  const started = performance.now()
  free(['source ~/.zshrc'])
  expect(performance.now() - started).toBeLessThan(2_000)
  plant(`.zsh/${name}`)
  asks(['source ~/.zshrc'], PUSH)
})
