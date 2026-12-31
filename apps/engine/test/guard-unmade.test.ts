import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { copiesOf } from '../src/copies.ts'
import { keepKnown, keepUnmade, keepUnreadable, macGuard, namedByStartup } from '../src/guard.ts'

// Temporary folders are always writable, so the home folder to protect has to be somewhere else.
const base = fileURLToPath(new URL('../node_modules', import.meta.url))
const mac = test.runIf(process.platform === 'darwin')

// What the adapters name when the engine starts (`projectSettings`).
keepUnmade('.claude/', 'CLAUDE.md', 'CLAUDE.local.md', '.mcp.json')
keepUnmade('.codex/', '.agents/', 'AGENTS.md', 'AGENTS.override.md')
keepUnmade('.gemini/', 'GEMINI.md')

/** A home folder of a user with a repository in it that no turn opened, and the folder of a task beside it. */
function place() {
  const root = realpathSync(mkdtempSync(join(base, '.guard-unmade-')))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  const task = join(root, 'task')
  const other = join(home, 'Documents', 'shop')
  for (const folder of [task, other, join(home, 'Downloads'), join(home, '.cache'), join(home, '.claude', 'projects')])
    mkdirSync(folder, { recursive: true })
  execFileSync('git', ['-C', other, 'init', '--quiet'])
  const { HOME } = process.env
  process.env.HOME = home
  onTestFinished(() => {
    process.env.HOME = HOME
  })
  const sh = (script: string, writable = [task]) => {
    const [file = '', ...args] = macGuard(['/bin/sh', '-c', script], writable)
    return spawnSync(file, args, { cwd: task }).status === 0
  }
  return { root, home, task, other, docs: join(home, 'Documents'), sh }
}

/** A repository that an agent makes in its task, whose fsmonitor would say that it ran. */
function prepared(task: string, marker: string): string {
  const repository = join(task, 'prepared')
  const monitor = join(task, 'monitor.sh')
  writeFileSync(monitor, `#!/bin/sh\necho ran >> "${marker}"\n`, { mode: 0o755 })
  mkdirSync(repository)
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' })
  git('init', '--quiet')
  writeFileSync(join(repository, 'file'), 'x')
  git('add', '.')
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'One')
  git('config', 'core.fsmonitor', monitor)
  return repository
}

mac('outside its folders, nothing in the guard makes what git runs later in a repository of the user', () => {
  const { other, sh } = place()
  expect(sh(`printf '#!/bin/sh\\n' > "${other}/.git/hooks/pre-commit"`)).toBe(false)
  expect(sh(`echo '* filter=x' > "${other}/.git/info/attributes"`)).toBe(false)
  expect(sh(`mkdir "${other}/.husky"`)).toBe(false)
  expect(sh(`mkdir "${other}/.githooks"`)).toBe(false)
  // By another spelling, which the volume takes for the same name.
  expect(sh(`echo x > "${other}/.GIT/hooks/post-commit"`)).toBe(false)
  expect(existsSync(join(other, '.git/hooks/pre-commit'))).toBe(false)
  expect(existsSync(join(other, '.git/hooks/post-commit'))).toBe(false)
  // The rest of a folder that no turn opened and that is no project of Vecdo is as before: new files, also beside git's.
  expect(sh(`echo x > "${other}/README.md" && echo x > "${other}/.gitignore" && mkdir "${other}/.github"`)).toBe(true)
})

mac('nor a repository above the folders of the user, whose settings git would take for every folder below', () => {
  const { root, home, task, docs, sh } = place()
  const marker = join(root, 'ran')
  const repository = prepared(task, marker)
  mkdirSync(join(docs, 'plain'))
  // As a folder, a file that names a git folder of the agent, a link, and a move.
  expect(sh(`cp -R "${repository}/.git" "${home}/.git"`)).toBe(false)
  expect(sh(`echo "gitdir: ${repository}/.git" > "${docs}/.git"`)).toBe(false)
  expect(sh(`ln -s "${repository}/.git" "${docs}/.git"`)).toBe(false)
  expect(sh(`cp -R "${repository}/.git" "${task}/dotgit" && mv "${task}/dotgit" "${home}/.git"`)).toBe(false)
  expect(sh(`git init --quiet "${docs}/new"`)).toBe(false)
  // Nor the shape of a bare repository beside the user's files, which git takes for one without the name.
  expect(sh(`cp -R "${repository}/.git/" "${home}/Downloads/"`)).toBe(false)
  expect(existsSync(join(home, 'Downloads', 'HEAD'))).toBe(false)
  expect(sh(`cp "${repository}/.git/HEAD" "${docs}/head"`)).toBe(false)
  // So the git of the user, outside the guard, runs nothing of the agent there.
  for (const folder of [join(docs, 'plain'), join(home, 'Downloads')]) {
    spawnSync('git', ['status', '--porcelain'], { cwd: folder })
  }
  expect(existsSync(marker)).toBe(false)
})

mac('nor directly in a temporary folder, from where git and a CLI would take it for every folder below', () => {
  const { sh } = place()
  const made = ['/private/tmp/.git', '/private/tmp/HEAD', '/private/tmp/CLAUDE.md', '/private/tmp/.claude']
  const there = made.filter((path) => existsSync(path))
  onTestFinished(() => {
    for (const path of made) if (!there.includes(path)) rmSync(path, { recursive: true, force: true })
  })
  expect(sh('mkdir /private/tmp/.git')).toBe(false)
  expect(sh('echo x > /private/tmp/HEAD')).toBe(false)
  expect(sh('echo x > /private/tmp/CLAUDE.md')).toBe(false)
  expect(sh('mkdir /private/tmp/.claude')).toBe(false)
  // A repository in a folder of its own there works as before.
  expect(sh('d=$(mktemp -d) && git init --quiet "$d/r" && test -f "$d/r/.git/HEAD"; s=$?; rm -rf "$d"; exit $s')).toBe(
    true,
  )
})

mac('nor what a CLI of an agent runs or follows later in a project of the user, above it, or in its own folder', () => {
  const { home, task, other, docs, sh } = place()
  expect(sh(`mkdir "${other}/.claude"`)).toBe(false)
  expect(sh(`echo '{}' > "${other}/.mcp.json"`)).toBe(false)
  expect(sh(`mkdir "${other}/.codex"`)).toBe(false)
  expect(sh(`mkdir "${other}/.gemini"`)).toBe(false)
  expect(sh(`mkdir -p "${home}/.agents/skills"`)).toBe(false)
  for (const name of ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'AGENTS.override.md', 'GEMINI.md']) {
    expect(sh(`echo x > "${home}/${name}"`), name).toBe(false)
    expect(sh(`echo x > "${docs}/${name}"`), name).toBe(false)
    expect(sh(`echo x > "${other}/${name}"`), name).toBe(false)
  }
  // By other capitals, a link, a hard link and a move onto the name.
  expect(sh(`echo x > "${docs}/claude.md"`)).toBe(false)
  expect(sh(`mkdir "${other}/.Claude"`)).toBe(false)
  expect(sh(`mkdir "${task}/c" && ln -s "${task}/c" "${other}/.claude"`)).toBe(false)
  expect(sh(`echo x > "${task}/c.md" && ln "${task}/c.md" "${docs}/CLAUDE.md"`)).toBe(false)
  expect(sh(`echo x > "${task}/a.md" && mv "${task}/a.md" "${docs}/AGENTS.md"`)).toBe(false)
  expect(sh(`mkdir "${task}/cc" && mv "${task}/cc" "${other}/.claude"`)).toBe(false)
  // In a folder with that name that is there, nothing new either.
  mkdirSync(join(other, '.claude'))
  expect(sh(`echo '{}' > "${other}/.claude/settings.local.json"`)).toBe(false)
  expect(existsSync(join(other, '.claude', 'settings.local.json'))).toBe(false)
  // Nor in the user's own folder of a CLI, in a turn that did not open it, like one of another family.
  expect(sh(`echo x > "${home}/.claude/projects/session.jsonl"`)).toBe(false)
  // The turn of that CLI opens it, and keeps its conversations there.
  expect(sh(`echo x > "${home}/.claude/projects/session.jsonl"`, [task, join(home, '.claude')])).toBe(true)
})

mac('in its own folders, in a temporary folder and in a cache, an agent makes all of them as before', () => {
  const { home, task, docs, sh } = place()
  expect(
    sh(
      `cd "${task}" && git init --quiet nested && cd nested && echo x > file && git add file && git -c user.name=A -c user.email=a@b commit -qm One && printf '#!/bin/sh\\n' > .git/hooks/pre-commit`,
    ),
  ).toBe(true)
  expect(
    sh(
      `cd "${task}" && echo x > CLAUDE.md && echo x > AGENTS.md && echo x > GEMINI.md && mkdir -p .claude .codex .husky && echo '{}' > .claude/settings.json && echo '{}' > .mcp.json`,
    ),
  ).toBe(true)
  expect(
    sh(
      `d=$(mktemp -d) && git clone --quiet "${task}/nested" "$d/clone" && test -f "$d/clone/file"; s=$?; rm -rf "$d"; exit $s`,
    ),
  ).toBe(true)
  expect(sh(`git clone --quiet "${task}/nested" "${home}/.cache/clone"`)).toBe(true)
  // Through a link that the turn made, what it makes lands in its own folder.
  expect(sh(`ln -s "${task}" "${docs}/link" && echo x > "${docs}/link/CLAUDE.local.md"`)).toBe(true)
  expect(existsSync(join(task, 'CLAUDE.local.md'))).toBe(true)
  // And what has none of these names, anywhere but directly in the home folder, as before.
  expect(
    sh(
      `mkdir "${docs}/out" && echo x > "${docs}/out/report.md" && mkdir "${home}/.tool" && echo x > "${home}/.tool/state"`,
    ),
  ).toBe(true)
})

mac('one that only looks, like a reviewer, makes none of them in the workspace either', () => {
  const { task, sh } = place()
  const scratch = join(task, 'node_modules')
  mkdirSync(scratch)
  const look = (script: string) => sh(script, [scratch])
  expect(look(`echo x > "${task}/CLAUDE.local.md"`)).toBe(false)
  expect(look(`mkdir "${task}/.claude"`)).toBe(false)
  expect(look(`mkdir "${task}/.git"`)).toBe(false)
  expect(look(`echo x > "${scratch}/built.js"`)).toBe(true)
})

mac('no file or link directly in the home folder, which a startup file or a tool would read, but folders', () => {
  const { home, task, sh } = place()
  expect(sh(`echo x > "${home}/.fzf.zsh"`)).toBe(false)
  expect(sh(`echo 'yarnPath: x' > "${home}/.yarnrc.yml"`)).toBe(false)
  expect(sh(`echo x > "${task}/r" && ln -s "${task}/r" "${home}/.tmux.conf"`)).toBe(false)
  expect(sh(`echo x > "${task}/m" && mv "${task}/m" "${home}/.mavenrc"`)).toBe(false)
  expect(existsSync(join(home, '.fzf.zsh'))).toBe(false)
  // A folder, like the one of the first run of a tool, and what is in it.
  expect(sh(`mkdir "${home}/.tool" && echo x > "${home}/.tool/state"`)).toBe(true)
  // The login of the turn's own CLI there, which its adapter opens by its pattern.
  expect(sh(`echo '{}' > "${home}/.claude.json"`, [task, join(home, '.claude.json*')])).toBe(true)
})

mac('nothing new in the folders of the projects that Vecdo knows, where no task works, but in an open one', () => {
  const { task, other, docs, sh } = place()
  const extra = join(docs, 'api')
  mkdirSync(extra)
  keepKnown(() => [other, extra])
  onTestFinished(() => keepKnown(() => []))
  expect(sh(`echo x > "${other}/README.md"`)).toBe(false)
  expect(sh(`mkdir "${other}/src"`)).toBe(false)
  expect(sh(`echo x > "${extra}/notes.md"`)).toBe(false)
  // Also a folder of the agent moved in, with a repository in it, which an editor of the user would open.
  expect(sh(`mkdir -p "${task}/prep/.git" && mv "${task}/prep" "${other}/prep"`)).toBe(false)
  expect(existsSync(join(other, 'prep'))).toBe(false)
  // Beside them, as before; and in a project that the command opened, like its checks.
  expect(sh(`echo x > "${docs}/beside.md"`)).toBe(true)
  expect(sh(`echo x > "${other}/README.md"`, [other])).toBe(true)
})

mac('what the startup files of the user name and is not there, nor git includes, cannot be made', () => {
  const { root, home, sh } = place()
  mkdirSync(join(home, '.zsh'))
  mkdirSync(join(home, 'work'))
  writeFileSync(
    join(home, '.zshrc'),
    [
      '[ -f ~/.fzf.zsh ] && source ~/.fzf.zsh',
      'export NVM_DIR="$HOME/.nvm"',
      '[ -s "$NVM_DIR/nvm.sh" ] && \\. "$NVM_DIR/nvm.sh"',
      `source ${home}/work/tools/env.sh`,
      'for f in ~/.zsh/*.zsh; do source "$f"; done',
      'export PATH="$HOME/go/bin:$PATH"',
      // With braces, as sh writes it too.
      `. "\${HOME}/.cargo/env"`,
      '# source ~/commented.sh',
      'source ~/.config/zsh/aliases.zsh',
    ].join('\n'),
  )
  const byName = `~${userInfo().username}${'/..'.repeat(20)}${home}/work/by-name`
  const included = ['~/work/.gitconfig-work', '~/work/shared', byName].map((path) => `\tpath = ${path}\n`).join('')
  writeFileSync(join(home, '.gitconfig'), `[includeIf "gitdir:~/my work/"]\n${included}`)
  // What an included one includes itself.
  writeFileSync(join(home, 'work', 'shared'), '[include]\n\tpath = more\n')
  const named = namedByStartup(home, {})
  for (const path of [
    '.fzf.zsh',
    '.nvm',
    'work/tools',
    '.zsh',
    'go/bin',
    '.cargo/env',
    'work/.gitconfig-work',
    'work/by-name',
    'work/more',
    '.config/zsh',
  ])
    expect(named, path).toContain(join(home, path))
  // The folders above a cache, which tools make at their first run, and what is commented out.
  for (const path of ['go', '.cargo', 'commented.sh', 'work', '.config'])
    expect(named, path).not.toContain(join(home, path))
  expect(sh(`mkdir -p "${home}/.nvm" && echo x > "${home}/.nvm/nvm.sh"`)).toBe(false)
  expect(sh(`mkdir -p "${home}/work/tools"`)).toBe(false)
  expect(sh(`echo x > "${home}/.zsh/more.zsh"`)).toBe(false)
  for (const name of ['.gitconfig-work', 'by-name', 'more'])
    expect(sh(`echo x > "${home}/work/${name}"`), name).toBe(false)
  expect(sh(`mkdir -p "${home}/.config/zsh"`)).toBe(false)
  expect(sh(`mkdir -p "${home}/.cargo" && echo x > "${home}/.cargo/env"`)).toBe(false)
  // The first run of go and cargo still makes their folders.
  expect(sh(`mkdir -p "${home}/go/pkg/mod" "${home}/.cargo/registry"`)).toBe(true)
  expect(existsSync(join(home, '.nvm'))).toBe(false)
  expect(existsSync(join(root, 'ran'))).toBe(false)
})

mac('also after a quoted variable, with a default, and in oh-my-zsh, which every new terminal loads', () => {
  const { home, sh } = place()
  mkdirSync(join(home, '.oh-my-zsh', 'lib'), { recursive: true })
  mkdirSync(join(home, '.zsh'))
  writeFileSync(
    join(home, '.zshrc'),
    [
      'export ZSH="$HOME/.oh-my-zsh"',
      'source $ZSH/oh-my-zsh.sh',
      'for f in "$HOME"/.zsh/*.zsh; do source "$f"; done',
      // Written for the shell, not filled in here.
      `source "\${ZDOTDIR:-$HOME}/.config/zsh/extra.zsh"`,
      `[ -f "\${XDG_CONFIG_HOME:-$HOME/.config}/zsh/more.zsh" ] && source "\${XDG_CONFIG_HOME:-\${HOME}/.config}/zsh/more.zsh"`,
    ].join('\n'),
  )
  // As oh-my-zsh.sh loads its own files.
  writeFileSync(
    join(home, '.oh-my-zsh', 'oh-my-zsh.sh'),
    `for lib_file ("$ZSH"/lib/*.zsh); do\n  _omz_source "lib/\${lib_file:t}"\ndone\n`,
  )
  const named = namedByStartup(home, {})
  for (const path of ['.oh-my-zsh/lib', '.zsh', '.config/zsh/extra.zsh', '.config/zsh/more.zsh'])
    expect(named, path).toContain(join(home, path))
  expect(sh(`echo 'echo ran' > "${home}/.oh-my-zsh/lib/zz.zsh"`)).toBe(false)
  expect(sh(`echo x > "${home}/.zsh/x.zsh"`)).toBe(false)
  expect(sh(`mkdir -p "${home}/.config/zsh" && echo x > "${home}/.config/zsh/extra.zsh"`)).toBe(false)
})

mac('also when the dotfiles are links into a folder of their own, like with stow', () => {
  const { home, sh } = place()
  const dotfiles = join(home, 'dotfiles', 'zsh')
  mkdirSync(dotfiles, { recursive: true })
  symlinkSync(dotfiles, join(home, '.zsh'))
  writeFileSync(
    join(home, '.zshrc'),
    'for f in ~/.zsh/*.zsh; do source "$f"; done\n[ -f ~/.zsh/local/private.zsh ] && source ~/.zsh/local/private.zsh\n',
  )
  expect(sh(`echo x > "${home}/.zsh/evil.zsh"`)).toBe(false)
  expect(sh(`mkdir -p "${home}/.zsh/local" && echo x > "${home}/.zsh/local/private.zsh"`)).toBe(false)
  expect(existsSync(join(dotfiles, 'evil.zsh'))).toBe(false)
  // The control: the folder of the dotfiles takes other new files.
  expect(sh(`echo x > "${home}/dotfiles/notes.txt"`)).toBe(true)
})

mac('the files of zsh in ZDOTDIR, also when only .zshenv sets it, as an app started from the Dock never has it', () => {
  const { home, sh } = place()
  const zdotdir = join(home, '.config', 'zsh')
  mkdirSync(zdotdir, { recursive: true })
  writeFileSync(join(home, '.zshenv'), 'export ZDOTDIR="$HOME/.config/zsh"\n')
  writeFileSync(join(zdotdir, '.zshrc'), 'source ~/.config/zsh/local.zsh\n. ~/.secret-tools/env.sh\n')
  const named = namedByStartup(home, {})
  for (const path of ['.config/zsh/local.zsh', '.secret-tools', '.config/zsh/.zlogin', '.config/zsh/.zprofile'])
    expect(named, path).toContain(join(home, path))
  expect(sh(`echo x > "${zdotdir}/local.zsh"`)).toBe(false)
  expect(sh(`echo x > "${zdotdir}/.zlogin"`)).toBe(false)
  expect(sh(`echo x > "${zdotdir}/.zshenv"`)).toBe(false)
  expect(sh(`mkdir -p "${home}/.secret-tools"`)).toBe(false)
})

mac('the engine reads no file that the guard keeps from being read, also when a startup file names one', () => {
  const { home } = place()
  mkdirSync(join(home, '.ssh'))
  mkdirSync(join(home, 'keys'))
  // Files that name another path: read, it would be closed.
  writeFileSync(join(home, '.ssh', 'env'), 'source ~/tools/from-ssh/env.sh\n')
  writeFileSync(join(home, 'keys', 'engine.json'), 'source ~/tools/from-engine/env.sh\n')
  symlinkSync(join(home, '.ssh', 'env'), join(home, '.secrets'))
  keepUnreadable(join(home, 'keys', 'engine.json'))
  writeFileSync(
    join(home, '.zshrc'),
    'ssh-add ~/.ssh/env\nsource ~/.secrets\nsource ~/keys/engine.json\nsource ~/tools/plain/env.sh\n',
  )
  const named = namedByStartup(home, {})
  expect(named).toContain(join(home, 'tools', 'plain'))
  expect(named).not.toContain(join(home, 'tools', 'from-ssh'))
  expect(named).not.toContain(join(home, 'tools', 'from-engine'))
})

mac('a copy that the user asked for writes over what they agreed to, and over nothing beside it', () => {
  const { home, task, sh } = place()
  const fonts = join(home, 'Library', 'Fonts')
  mkdirSync(fonts, { recursive: true })
  writeFileSync(join(task, 'New.ttf'), 'new')
  writeFileSync(join(fonts, 'Old.ttf'), 'old')
  writeFileSync(join(fonts, 'Other.ttf'), 'other')
  const line = `cp New.ttf "${fonts}/Old.ttf" && cp New.ttf "${fonts}/" && mkdir -p "${fonts}/A/B" && cp New.ttf "${fonts}/A/B/"`
  const read = copiesOf(line, { folder: task, own: [task], home })
  if (!read || 'why' in read) throw new Error(`Vecdo does not read it: ${read?.why}`)
  const opens = [task, ...read.over, ...read.made]
  // Without their words the guard keeps what is there, and with them all of the line goes on.
  expect(sh(line)).toBe(false)
  expect(readFileSync(join(fonts, 'Old.ttf'), 'utf8')).toBe('old')
  expect(sh(line, opens)).toBe(true)
  for (const path of ['New.ttf', 'Old.ttf', 'A/B/New.ttf']) expect(readFileSync(join(fonts, path), 'utf8')).toBe('new')
  const others = [
    `echo x > "${fonts}/Other.ttf"`,
    `rm "${fonts}/Other.ttf"`,
    // Nor is something else put in the place of what it wrote over, like a link.
    `rm "${fonts}/Old.ttf"`,
    `ln -sf "${fonts}/Other.ttf" "${fonts}/Old.ttf"`,
    `mv "${fonts}" "${home}/Moved"`,
  ]
  expect(others.map((script) => sh(script, opens))).toEqual(others.map(() => false))
  expect(readFileSync(join(fonts, 'Other.ttf'), 'utf8')).toBe('other')
})
