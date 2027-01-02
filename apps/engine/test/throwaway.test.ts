import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'
import { inGuard } from '../src/adapter.ts'
import { fateOfLine } from '../src/full-permission.ts'
import { macGuard, ownTemporary } from '../src/guard.ts'
import { wayWords } from '../src/instructions.ts'
import { concernsOf } from '../src/policy.ts'
import { givesTemporary, temporaryOf } from '../src/temporaries.ts'
import { notOnWindowsYet, temporaryFolder, temporaryRepository } from './helpers.ts'

/** The project, the worktree of a task in it, and the temporary folder that the guard gives the task. */
let project: string
let task: string
let temporary: string
/** A repository in that folder, which the task made to try something. */
let demo: string

const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, ...args], { stdio: 'pipe' })

beforeEach(() => {
  project = temporaryRepository()
  task = join(temporaryFolder(), 'task')
  git(project, 'branch', 'other')
  git(project, 'worktree', 'add', '--quiet', '-b', 'own/work', task)
  temporary = temporaryFolder()
  demo = join(temporary, 'demo', 'repo')
  mkdirSync(demo, { recursive: true })
  temporaryRepository(demo)
  git(demo, 'branch', 'other')
  givesTemporary(task, ['/usr/bin/env', `TMPDIR=${temporary}/`, 'agent'])
})

/** What is asked about a line of the task, beside what is only told. */
const titlesIn = (line: string, folder = task): string[] => {
  const asked = concernsOf(line, [task], folder).filter(({ told }) => !told)
  return [...new Set(asked.map(({ title }) => title))]
}
const free = (lines: readonly string[]) => {
  for (const line of lines) expect(titlesIn(line), line).toEqual([])
}
const onMain = 'Work directly on the main branch?'
const branches = 'Delete or move a branch?'
const rewrites = 'Rewrite the git history?'

notOnWindowsYet('a repository that the task made in a temporary folder is its own to work in', () => {
  free([
    `git -C ${demo} switch main`,
    `git -C ${demo} branch -D other`,
    `git -C ${demo} -c user.name=t -c user.email=t@example.com update-ref refs/heads/other HEAD`,
    `cd ${demo} && git switch -q main && git branch -D other`,
    `cd ${demo}; npx vitest run; git switch -q main && git branch -D other; echo done`,
    `cd ${demo} && printf 'update refs/heads/other %s\\n' "$(git rev-parse HEAD)" | git update-ref --stdin`,
    `cd ${demo} && git stash drop; git reflog expire --all --expire=now; git gc --prune=now`,
    `cd ${demo} && git checkout -B other HEAD`,
    // By the name of the temporary folder that the guard of the task gave it.
    'git -C "$TMPDIR/demo/repo" switch main',
    `git -C "\${TMPDIR}/demo/repo" branch -D other`,
    'cd "$TMPDIR/demo/repo" && cat README.md | head -4; echo "=== main"; git switch -q main && git branch -D other; ls',
    'D="$TMPDIR/demo"; cd "$D/repo" && git switch main',
    `R=${demo}; git -C "$R" branch -D other; git -C $R switch main`,
  ])
})

test('the repository of the project stays as it is, wherever its worktrees and its links are', () => {
  const wrong = join(temporary, 'wrong')
  git(project, 'worktree', 'add', '--quiet', '-b', 'try/it', wrong)
  // Its branches are those of the project, although its files lie in a temporary folder.
  expect(titlesIn(`git -C ${wrong} branch -D other`)).toEqual([branches])
  expect(titlesIn(`cd ${wrong} && git switch main`)).toEqual([onMain])
  expect(titlesIn('cd "$TMPDIR/wrong" && git update-ref refs/heads/other HEAD')).toEqual([rewrites])
  expect(titlesIn('git branch -D other')).toEqual([branches])
  expect(titlesIn(`git -C ${project} update-ref refs/heads/other HEAD`)).toEqual([rewrites])
  // A folder and a git folder that lead there, and one whose branches do.
  symlinkSync(project, join(temporary, 'link'))
  expect(titlesIn(`cd ${temporary}/link && git update-ref refs/heads/other HEAD`)).toEqual([rewrites])
  mkdirSync(join(project, 'src'))
  symlinkSync(join(project, 'src'), join(demo, 'inside'))
  expect(titlesIn(`cd ${demo}/inside && git update-ref refs/heads/other HEAD`)).toEqual([rewrites])
  const linked = join(temporary, 'linked')
  mkdirSync(linked)
  symlinkSync(join(project, '.git'), join(linked, '.git'))
  expect(titlesIn(`git -C ${linked} update-ref refs/heads/other HEAD`)).toEqual([rewrites])
  const shared = temporaryRepository()
  rmSync(join(shared, '.git', 'refs'), { recursive: true })
  symlinkSync(join(project, '.git', 'refs'), join(shared, '.git', 'refs'))
  expect(titlesIn(`git -C ${shared} update-ref refs/heads/other HEAD`)).toEqual([rewrites])
  // Its files are elsewhere, by its settings.
  const elsewhere = temporaryRepository()
  appendFileSync(join(elsewhere, '.git', 'config'), `[core]\n\tworktree = ${project}\n`)
  expect(titlesIn(`git -C ${elsewhere} switch main`)).toEqual([onMain])
})

notOnWindowsYet('where git may work in another repository after all, it is asked as before', () => {
  for (const line of [
    // In the folder of the task, where the folder is not there, or where cd may not run.
    'cd "$TMPDIR/nowhere"; git update-ref refs/heads/other HEAD',
    `cd ${join(temporary, 'nowhere')}; git update-ref refs/heads/other HEAD`,
    `test -d src && cd ${demo}; git update-ref refs/heads/other HEAD`,
    'test -d src && cd "$TMPDIR/demo/repo"; git update-ref refs/heads/other HEAD',
    `(cd ${demo}); git update-ref refs/heads/other HEAD`,
    '(cd "$TMPDIR/demo/repo"); git update-ref refs/heads/other HEAD',
    'cd "$TMPDIR/demo/repo"; cd -; git update-ref refs/heads/other HEAD',
    `cd "$TMPDIR/demo/repo"; cd ${project}; git update-ref refs/heads/other HEAD`,
    'cd "$WHERE" && git update-ref refs/heads/other HEAD',
    'git -C "$WHERE" update-ref refs/heads/other HEAD',
    'TMPDIR=$1; git -C "$TMPDIR/demo/repo" update-ref refs/heads/other HEAD',
    // The folder goes first, or becomes a worktree of the project.
    'rm -rf "$TMPDIR/demo"; cd "$TMPDIR/demo/repo"; git update-ref refs/heads/other HEAD',
    `rm -rf ${demo}; git worktree add ${demo} other; git -C ${demo} update-ref refs/heads/other HEAD`,
    `mv ${demo} ${demo}-old; ln -s ${project} ${demo}; git -C ${demo} update-ref refs/heads/other HEAD`,
    `echo "gitdir: ${project}/.git" > ${demo}/.git; git -C ${demo} update-ref refs/heads/other HEAD`,
    // Git is told where its repository is.
    `GIT_DIR=${project}/.git git -C ${demo} update-ref refs/heads/other HEAD`,
    `export GIT_DIR=${project}/.git; git -C ${demo} update-ref refs/heads/other HEAD`,
    `git -C ${demo} --git-dir=${project}/.git update-ref refs/heads/other HEAD`,
    `git --git-dir ${project}/.git -C ${demo} update-ref refs/heads/other HEAD`,
    `git -C ${demo} -C ${project} update-ref refs/heads/other HEAD`,
    `echo ${project} | xargs -I{} git -C ${demo} -C {} update-ref refs/heads/other HEAD`,
  ])
    expect(titlesIn(line), line).toContain(rewrites)
  expect(titlesIn(`git -C ${demo} -c core.worktree=${project} switch main`)).toEqual([onMain])
  expect(titlesIn(`git -C ${demo} --work-tree ${project} switch main`)).toEqual([
    'Change your own checkout of the project?',
  ])
  vi.stubEnv('GIT_DIR', join(project, '.git'))
  expect(titlesIn(`git -C ${demo} update-ref refs/heads/other HEAD`)).toEqual([rewrites])
  vi.unstubAllEnvs()
})

notOnWindowsYet('what goes out of a throwaway repository is judged as from any other', () => {
  git(demo, 'remote', 'add', 'origin', 'https://github.com/acme/shop.git')
  expect(titlesIn(`git -C ${demo} push origin main`)).toEqual(['Push to the server?'])
  expect(titlesIn(`cd ${demo} && git switch main && git push --force`)).toEqual([
    'Push and overwrite what is on the server?',
  ])
  expect(titlesIn(`git -C ${demo} push origin --delete other`)).toEqual(['Delete a branch on the server?'])
  // And what it runs for each commit is no history alone.
  expect(titlesIn(`git -C ${demo} filter-branch --tree-filter 'rm -rf ~/Documents' HEAD`)).toContain(rewrites)
})

notOnWindowsYet('the temporary folder of a task is the one that its own guard gave it last', () => {
  const others = temporaryFolder()
  mkdirSync(join(others, 'demo'), { recursive: true })
  git(project, 'worktree', 'add', '--quiet', '-b', 'try/it', join(others, 'demo', 'repo'))
  // Another task has a worktree of the project there, by the same name.
  givesTemporary(join(others, 'task'), ['/usr/bin/env', `TMPDIR=${others}/`, 'agent'])
  expect(titlesIn('git -C "$TMPDIR/demo/repo" update-ref refs/heads/other HEAD')).toEqual([])
  givesTemporary(task, ['/usr/bin/env', `TMPDIR=${others}/`, 'agent'])
  expect(titlesIn('git -C "$TMPDIR/demo/repo" update-ref refs/heads/other HEAD')).toEqual([rewrites])
  // What the agent itself is started with says nothing of it.
  givesTemporary(task, ['agent', '--say', `TMPDIR=${temporary}/`])
  expect(titlesIn('git -C "$TMPDIR/demo/repo" update-ref refs/heads/other HEAD')).toEqual([rewrites])
})

test.runIf(process.platform === 'darwin')('the guard of a turn says which temporary folder it gave the agent', () => {
  const turn = { cwd: task, readOnly: false, unguarded: false }
  const command = inGuard(macGuard, turn, ['agent'], [task, project])
  expect(command.at(-1)).toBe('agent')
  expect(temporaryOf([task])).toBe(`${ownTemporary([task, project])}/`)
  // One that only looks there runs nothing that is judged.
  inGuard(macGuard, { ...turn, readOnly: true }, ['agent'], [project])
  expect(temporaryOf([task])).toBe(`${ownTemporary([task, project])}/`)
  // With Full access, where nothing guards it, it is that of the engine.
  inGuard(macGuard, { ...turn, unguarded: true }, ['agent'], [task])
  expect(temporaryOf([task])).toBe(process.env.TMPDIR)
})

notOnWindowsYet('where Vecdo cannot tell that a repository is thrown away, its agent hears how it can', () => {
  const words = (line: string): string | null => {
    const asked = concernsOf(line, [task], task).filter(({ told }) => !told)
    const fate = fateOfLine(asked, true)
    return fate.does === 'critical' && fate.way ? wayWords(fate.way, true, asked[0]?.title) : null
  }
  const how = 'name it in the next one by its whole path, like git -C /tmp/demo/repo branch -D try'
  for (const line of [
    // Made in the same line, so that nothing is there yet that Vecdo could look at.
    'D=$(mktemp -d) && cd "$D" && git init -q && git commit -q --allow-empty -m one && git update-ref refs/heads/x HEAD',
    'mkdir -p "$TMPDIR/new" && git init -q "$TMPDIR/new" && git -C "$TMPDIR/new" switch main',
    'cd /tmp/not-there-yet && git switch main',
    'git -C "$TMPDIR/new" reflog expire --all',
  ])
    expect(words(line), line).toContain(how)
  // Of the repository of the project nobody is told that.
  for (const line of ['git switch main', 'git update-ref refs/heads/other HEAD', `git -C ${project} switch main`])
    expect(words(line) ?? '', line).not.toContain('git -C /tmp')
  // Nor of what goes out of it.
  expect(words('cd "$TMPDIR/new" && git push origin main') ?? '').not.toContain('git -C /tmp')
})

notOnWindowsYet('whose branches these are only who reads the line can tell, where all of that stands there', () => {
  const isForReaders = (line: string) => {
    const asked = concernsOf(line, [task], task).filter(({ told }) => !told)
    expect(asked.length, line).toBeGreaterThan(0)
    return asked.every(({ untold }) => untold === true)
  }
  for (const line of [
    // Nothing is there yet that Vecdo could look at, or something of the line may change what is there.
    'D="$TMPDIR/new"; git init -q "$D"; git -C "$D" commit -qm one --allow-empty; git -C "$D" branch -D old',
    'cd "$TMPDIR" && git init -q new && cd new && git reflog expire --all --expire=now',
    `rm -rf ${demo}; git clone -q ${project} ${demo}; git -C ${demo} update-ref refs/heads/other HEAD`,
    // A name that Vecdo does not follow.
    'S=$(git rev-parse --short HEAD); git -C "$TMPDIR/$S" branch -D other',
    'N=$(basename "$PWD"); cd "$TMPDIR/$N" && git stash clear',
  ])
    expect(isForReaders(line), line).toBe(true)
  for (const line of [
    'git update-ref refs/heads/other HEAD',
    `git -C ${project} update-ref refs/heads/other HEAD`,
    'git -C "$WHERE" update-ref refs/heads/other HEAD',
    'cd "$WHERE" && git update-ref refs/heads/other HEAD',
    'S=$(cat where); git -C "$TMPDIR/$S" branch -D other',
    'S=$(git rev-parse --short HEAD); git -C ~/"$S" branch -D other',
    // Where mktemp fails, git works in the folder of the task.
    'D=$(mktemp -d); cd "$D"; git init -q; git update-ref refs/heads/other HEAD',
    'cd "$(mktemp -d)" && git init -q && git update-ref refs/heads/other HEAD',
    'D=$(mktemp -d); E=$D; git -C "$E" init -q; git -C "$E" branch -D other',
    // What gives a temporary folder the branches of the project.
    'git worktree add -q "$TMPDIR/new" other; git -C "$TMPDIR/new" branch -D try',
    `git -C ${project} worktree add "$TMPDIR/new"; cd "$TMPDIR/new" && git stash clear`,
    `mv ${demo} ${demo}-old; ln -s ${project} ${demo}; git -C ${demo} update-ref refs/heads/other HEAD`,
    `mkdir -p "$TMPDIR/new"; echo "gitdir: ${project}/.git" > "$TMPDIR/new/.git"; git -C "$TMPDIR/new" branch -D other`,
    `mkdir -p "$TMPDIR/new"; ln -s ${project}/.git "$TMPDIR/new"; git -C "$TMPDIR/new" branch -D other`,
    `export GIT_DIR=${project}/.git; git -C "$TMPDIR/new" branch -D other`,
    `git -C "$TMPDIR/new" --git-dir=${project}/.git branch -D other`,
    `S=$(git rev-parse --short HEAD); git -C "$TMPDIR/$S" -C ${project} branch -D other`,
  ])
    expect(isForReaders(line), line).toBe(false)
  // Who reads a line is not asked whether it works on the main branch.
  expect(isForReaders('git init -q "$TMPDIR/new" && git -C "$TMPDIR/new" switch main')).toBe(false)
})

test.runIf(process.platform === 'win32')('on Windows such a repository is asked as any other', () => {
  const path = demo.replaceAll('\\', '/')
  expect(titlesIn(`git -C ${path} switch main`)).toEqual([onMain])
  expect(titlesIn(`git -C ${path} branch -D other`)).toEqual([branches])
  expect(titlesIn(`git -C ${path} update-ref refs/heads/other HEAD`)).toEqual([rewrites])
})

test('a place of git counts however its name is written, and whatever gives it', () => {
  const place = `${project}/.git`
  const own = `git -C ${demo} branch -D other`
  const names = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR'].flatMap((name) => {
    const [start, end] = [name.slice(0, 3), name.slice(3)]
    return [name, `${start}""${end}`, `'${start}'${end}`, `"${name}"`, `${start}\\${end}`]
  })
  const lines = names.flatMap((name) => [
    // Words of zsh, bash and sh in front of it leave it what it is.
    ...['noglob', 'nocorrect', '-', 'command', 'builtin', 'time', 'time -p'].map(
      (before) => `${before} export ${name}=${place}`,
    ),
    ...[
      `export ${name}=${place}`,
      `declare -x ${name}=${place}`,
      `typeset -x ${name}=${place}`,
      `read ${name} <<< ${place}`,
    ],
    ...[
      `printf -v ${name} %s ${place}`,
      `N=${name}; export $N=${place}`,
      `eval 'export ${name}=${place}'`,
      'source ./x.sh',
    ],
  ])
  expect(lines.filter((line) => titlesIn(`${line}; git -C ${demo} branch -D other`).length === 0)).toEqual([])
  // Also what a shell computes, takes from a file that it runs first, or finds by another name.
  const name = 'GIT""_DIR'
  const others = [
    ...[`[ ${name}=5 -eq 5 ]`, `test ${name}=5 -eq 5`, `[[ ${name}=5 -eq 5 ]]`, `(( ${name}=5 ))`, `: $((${name}=5))`],
    ...[`let ${name}=5`, `wait -p ${name}`, 'wait -n -p "$N"', `mapfile ${name} < x`, `declare -n R="$N"; R=${place}`],
    ...[`: \${GIT_DIR:=${place}}`, `N=x; : \${!N:=${place}}`, `: \${(P)N::=${place}}`, `export GIT{_DIR,_X}=${place}`],
    ...[`export GIT\${:-_DIR}=${place}`, `export "$A$B=${place}"`, `f() { export ${name}=${place}; }; f`, 'unknown'],
    ...[
      'PATH=./bin:$PATH',
      'export HOME=/tmp/h',
      'export XDG_CONFIG_HOME=x',
      'export LD_PRELOAD=./x.so',
      'path=(./bin)',
    ],
    ...['export BASH_ENV=./x.sh', "ls *(e:'export $A$B=x':)", 'IFS=x', 'if true; then . ./x.sh; fi'],
  ].map((before) => `${before}; ${own}`)
  others.push(
    ...['BASH_ENV=./x.sh bash -c', 'ENV=./x.sh sh -c', 'ZDOTDIR=. zsh -c', 'bash --rcfile x -ic'].map(
      (run) => `${run} '${own}'`,
    ),
    ...[
      `PATH=./bin ${own}`,
      `env ${name}=${place} ${own}`,
      `env -C ${project} ${own}`,
      `sh -c 'export ${name}=${place}; ${own}'`,
    ],
  )
  expect(others.filter((line) => titlesIn(line).length === 0)).toEqual([])
})

notOnWindowsYet('a line that gives git no other place leaves a repository one that is thrown away', () => {
  const own = `git -C ${demo} branch -D other`
  free([`export X=1; ${own}`, `set -euo pipefail; ${own}`, `GIT_AUTHOR_NAME=x ${own}`, `echo GIT; ${own}`])
  free(
    [
      ...[
        'TMP=$(mktemp -d)',
        'export NODE_ENV=test; node a.js',
        `X=\${Y:-1}; echo "\${X#a}"`,
        '[ -d x ]',
        'if [ -d x ]; then echo y; fi',
      ],
      ...['for x in a b; do echo $x; done', 'printf "%s\\n" x', `git -C ${demo} commit --allow-empty -m "a (b)"`],
    ].map((before) => `${before}; ${own}`),
  )
})
