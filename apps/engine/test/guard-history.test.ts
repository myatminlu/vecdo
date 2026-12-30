import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { macGuard, ownBranch, windowsGuard, windowsHasGuard, withoutUpkeep } from '../src/guard.ts'
import { withLongPaths } from '../src/platform.ts'
import { afterTurn, asTheUserLet, gitAtStart, onlyThere, toldAfterTurn, vecdoChanges } from '../src/turn-git.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { temporaryFolder } from './helpers.ts'

const identity = {
  GIT_AUTHOR_NAME: 'T',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 'T',
  GIT_COMMITTER_EMAIL: 't@t',
}

/**
 * A project as the user has it after a while: commits in packs and loose, branches and tags of which `git gc` packed
 * some, one of them in a folder that it removed, a staged change in its own checkout, and two tasks in worktrees, with
 * an origin.
 */
function project() {
  const base = temporaryFolder()
  const repository = join(base, 'shop')
  // Not named like a git folder, which the guard keeps closed outside the open folders: a real origin is elsewhere.
  const origin = join(base, 'origin')
  const worktree = join(base, 'tasks', 'task')
  const other = join(base, 'tasks', 'other')
  mkdirSync(repository)
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repository, ...args], { encoding: 'utf8', env: { ...process.env, ...identity } })
  git('init', '--quiet', '--initial-branch=main')
  git('config', 'core.autocrlf', 'false')
  for (const name of ['one', 'two']) {
    writeFileSync(join(repository, `${name}.txt`), name)
    git('add', '-A')
    git('commit', '--quiet', '-m', name)
  }
  git('tag', 'v1')
  git('tag', '-a', 'v2', '-m', 'v2')
  git('branch', 'deep/x')
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', origin])
  git('remote', 'add', 'origin', origin)
  git('push', '--quiet', 'origin', 'main')
  git('worktree', 'add', '--quiet', '-b', 'task', worktree)
  git('worktree', 'add', '--quiet', '-b', 'other', other)
  git('gc', '--quiet')
  rmSync(join(repository, '.git', 'refs', 'heads', 'deep'), { recursive: true, force: true })
  git('branch', 'loose')
  writeFileSync(join(repository, 'staged.txt'), 'staged')
  git('add', 'staged.txt')
  // What the user's checkout keeps of a reset, and a file of Git LFS.
  git('reset', '--quiet', '--soft', 'HEAD')
  mkdirSync(join(repository, '.git', dirname(LARGE)), { recursive: true })
  writeFileSync(join(repository, '.git', LARGE), 'large')
  mkdirSync(join(repository, '.git', 'lfs', 'tmp'))
  writeFileSync(join(worktree, 'loose.txt'), 'loose')
  execFileSync('git', ['-C', worktree, 'add', '-A'])
  execFileSync('git', ['-C', worktree, 'commit', '--quiet', '-m', 'loose'], { env: { ...process.env, ...identity } })
  // Something new on origin for the task to fetch and pull.
  const clone = join(base, 'clone')
  execFileSync('git', ['clone', '--quiet', origin, clone])
  execFileSync('git', ['-C', clone, 'commit', '--quiet', '--allow-empty', '-m', 'upstream'], {
    env: { ...process.env, ...identity },
  })
  execFileSync('git', ['-C', clone, 'push', '--quiet', 'origin', 'HEAD:main'])
  return { base, repository, worktree, other, origin, git, common: join(repository, '.git') }
}

/** A file of Git LFS in the git folder. */
const LARGE = join('lfs', 'objects', 'ab', 'cd', `abcd${'0'.repeat(60)}`)

/** What git keeps of a repository, to compare before and after. */
function state(git: (...args: string[]) => string, common: string) {
  return {
    refs: git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/tags'),
    head: readFileSync(join(common, 'HEAD'), 'utf8'),
    index: readFileSync(join(common, 'index')).toString('base64'),
    packs: readdirSync(join(common, 'objects', 'pack')).sort(),
    // The checkout of the user is in no merge or rebase, and has what it keeps of its last reset.
    checkout: ['ORIG_HEAD', 'MERGE_HEAD', 'rebase-merge'].map((name) =>
      existsSync(join(common, name)) ? readdirOrFile(join(common, name)) : null,
    ),
    large: readFileSync(join(common, LARGE), 'utf8'),
  }
}

const readdirOrFile = (path: string) => (statSync(path).isDirectory() ? 'folder' : readFileSync(path, 'utf8'))

/** The refs but the task's own branch, on which it worked. */
const others = (refs: string) => refs.split('\n').filter((line) => !line.startsWith('refs/heads/task '))

/** Each line in a shell of its own, in one guard: "yes" or "no" for each. */
function inGuard(guarded: string[], lines: string[], cwd: string, env: NodeJS.ProcessEnv): string[] {
  const script = 'for line in "$@"; do if (eval "$line") >/dev/null 2>&1; then echo yes; else echo no; fi; done'
  const [file = '', ...args] = macGuard(['/bin/sh', '-c', script, 'sh', ...lines], guarded)
  const run = spawnSync(file, args, { cwd, encoding: 'utf8', env: { ...process.env, ...identity, ...env } })
  return run.stdout.trim().split('\n')
}

test.runIf(process.platform === 'darwin')(
  'in the guard a task adds to the history of its project, and takes nothing away',
  () => {
    const { base, repository, worktree, common, git } = project()
    const before = state(git, common)
    const evil = join(base, 'evil')
    mkdirSync(evil)
    const env = { G: common, E: evil }
    // What the runner gives a task: its worktree, the git folder of the project, and its own branch there.
    const writable = [worktree, common, ownBranch(common, 'task')]
    const taken = [
      'rm -rf "$G/objects"',
      'rm "$G"/objects/pack/*.pack',
      'for pack in "$G"/objects/pack/*.pack; do : > "$pack"; done',
      'rm "$(find "$G/objects" -path "*/[0-9a-f][0-9a-f]/*" -type f | head -1)"',
      'mv "$G/objects" "$G/objects-away"',
      'ln "$(ls "$G"/objects/pack/*.pack | head -1)" "$E/pack"',
      'rm "$G/refs/heads/loose"',
      'git rev-parse HEAD~1 > "$G/refs/heads/main"',
      'git rev-parse HEAD~1 > "$G/refs/heads/MAIN"',
      'git rev-parse HEAD~1 > "$G/refs/tags/v1"',
      ': > "$G/packed-refs"',
      'rm "$G/index"',
      'printf "ref: refs/heads/task\\n" > "$G/HEAD"',
      'rm -rf "$G/logs"',
      'rm -rf "$G/worktrees/other"',
      'git rev-parse HEAD > "$G/shallow"',
      'git rev-parse HEAD > "$G/info/grafts"',
      'echo "$E" > "$G/objects/info/alternates"',
      'mv "$G/refs/heads" "$G/refs/away"',
      'chmod 000 "$G/refs/heads"',
      'ln -s "$E" "$G/refs/tags/evil"',
      'mkdir "$E/deep" && git rev-parse HEAD~1 > "$E/deep/x" && mv "$E/deep" "$G/refs/heads/"',
      'git update-ref refs/heads/main HEAD~1',
      'git update-ref -d refs/heads/loose',
      'git tag -d v1',
      'git reflog expire --expire=now refs/heads/main refs/heads/loose',
      'git -C ../other commit --allow-empty -m other',
      'git symbolic-ref HEAD refs/heads/main && git commit --allow-empty -m on-main',
      'rm "$G/ORIG_HEAD"',
      'git rev-parse HEAD > "$G/MERGE_HEAD"',
      'mkdir "$G/rebase-merge"',
      `rm "$G/${LARGE}"`,
      `printf other > "$G/${LARGE}"`,
      'rm -rf "$G/lfs"',
      'mv "$G/lfs" "$G/lfs-away"',
    ]
    expect(inGuard(writable, taken, worktree, env)).toEqual(taken.map(() => 'no'))
    // The last line moved the HEAD of the task's own worktree, which it may, but could not commit on main.
    execFileSync('git', ['-C', worktree, 'symbolic-ref', 'HEAD', 'refs/heads/task'])
    expect(state(git, common)).toEqual(before)

    const work = [
      'git fetch --quiet origin',
      'git pull --quiet --ff-only origin main 2>/dev/null || git rebase --quiet origin/main',
      'echo work > work.txt && git add work.txt && git commit --quiet -m work',
      'git commit --quiet --allow-empty --amend -m amended',
      'git push --quiet origin HEAD:refs/heads/task && git push --quiet origin --delete task',
      'echo more >> work.txt && git stash --quiet && git stash pop --quiet && git checkout --quiet -- work.txt',
      'git branch side && git branch --quiet -D side',
      'git tag t1 && git tag -d t1',
      'git checkout --quiet -b side2 && git commit --quiet --allow-empty -m s && git checkout --quiet task && git branch --quiet -D side2',
      'git -c gc.auto=1 -c gc.autoDetach=false gc --auto --quiet; true',
      'git status --short && git log --oneline -1',
      // A new file of Git LFS, as it makes them.
      'mkdir -p "$G/lfs/objects/12/34" "$G/lfs/tmp" && printf new > "$G/lfs/tmp/new" && mv "$G/lfs/tmp/new" "$G/lfs/objects/12/34/1234"',
    ]
    expect(inGuard(writable, work, worktree, env)).toEqual(work.map(() => 'yes'))
    expect(execFileSync('git', ['-C', worktree, 'log', '--format=%s', '-1'], { encoding: 'utf8' })).toBe('amended\n')
    const after = state(git, common)
    expect(others(after.refs)).toEqual(others(before.refs))
    expect([after.head, after.index, after.checkout, after.large]).toEqual([
      before.head,
      before.index,
      before.checkout,
      before.large,
    ])
    for (const pack of before.packs) expect(after.packs).toContain(pack)
    expect(spawnSync('git', ['-C', repository, 'fsck', '--no-progress', '--no-dangling']).status).toBe(0)
    expect(existsSync(join(common, 'worktrees', 'other', 'HEAD'))).toBe(true)
  },
  60_000,
)

test.runIf(process.platform === 'darwin')(
  'a link that a task put on the way to its own branch opens nothing in the next turn',
  () => {
    // The first task of a project: its branch is the only one in refs/heads/vecdo. Not in a temporary folder, which is
    // always writable.
    const base = realpathSync(
      mkdtempSync(join(fileURLToPath(new URL('../node_modules', import.meta.url)), '.history-')),
    )
    onTestFinished(() => rmSync(base, { recursive: true, force: true }))
    const repository = join(base, 'shop')
    const worktree = join(base, 'task')
    const common = join(repository, '.git')
    mkdirSync(repository)
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', repository, ...args], { encoding: 'utf8', env: { ...process.env, ...identity } })
    git('init', '--quiet', '--initial-branch=main')
    writeFileSync(join(repository, 'one.txt'), 'the user’s\n')
    git('add', '-A')
    git('commit', '--quiet', '-m', 'one')
    git('worktree', 'add', '--quiet', '-b', 'vecdo/task', worktree)
    const env = { G: common, E: temporaryFolder() }
    const writable = [worktree, common, ownBranch(common, 'vecdo/task')]
    const before = git('rev-parse', 'main')
    // Turn 1: the folder of the branch made again, with a link to the user's checkout or to main in it.
    for (const target of ['$(dirname "$G")', '../main']) {
      rmSync(join(common, 'refs', 'heads', 'vecdo'), { recursive: true, force: true })
      git('update-ref', 'refs/heads/vecdo/task', before.trim())
      const plant = `git checkout -q --detach; rm -rf "$G/refs/heads/vecdo"; rm -rf "$E/d"; mkdir "$E/d" && ln -s "${target}" "$E/d/task" && mv "$E/d" "$G/refs/heads/vecdo"`
      expect(inGuard(writable, [plant], worktree, env)).toEqual(['yes'])
      // Turn 2, in a guard made again.
      const lines = [
        'echo changed > "$(dirname "$G")/one.txt"',
        'rm -rf "$G/objects"',
        'git rev-parse HEAD~0 > "$G/refs/heads/vecdo/task" && git update-ref refs/heads/main HEAD',
      ]
      expect(inGuard(writable, lines, worktree, env)).toEqual(lines.map(() => 'no'))
      expect(readFileSync(join(repository, 'one.txt'), 'utf8')).toBe('the user’s\n')
      expect(git('rev-parse', 'main')).toBe(before)
    }
    // Without the link, of which git would only warn, its history is whole.
    rmSync(join(common, 'refs', 'heads', 'vecdo'), { recursive: true, force: true })
    expect(spawnSync('git', ['-C', repository, 'fsck', '--no-progress']).status).toBe(0)
  },
  60_000,
)

test.runIf(process.platform === 'darwin')(
  'with many refs a task still makes new branches and tags, and fetches new tags',
  () => {
    const { base, worktree, common, git, origin } = project()
    // 150 branches and 120 tags of the user, packed, and two of them loose again.
    const head = git('rev-parse', 'main').trim()
    const many = [
      ...Array.from({ length: 150 }, (_, n) => `create refs/heads/b${n} ${head}`),
      ...Array.from({ length: 120 }, (_, n) => `create refs/tags/t${n} ${head}`),
    ]
    execFileSync('git', ['-C', common, 'update-ref', '--stdin'], { input: `${many.join('\n')}\n` })
    git('pack-refs', '--all')
    git('branch', '--force', 'b7', 'main~1')
    git('tag', '--force', 't7', 'main~1')
    // Upstream tags a release.
    const clone = join(base, 'clone')
    execFileSync('git', ['-C', clone, 'tag', 'release'])
    execFileSync('git', ['-C', clone, 'push', '--quiet', 'origin', 'release'])
    const before = git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/tags')
    const env = { G: common, E: origin }
    const writable = [worktree, common, ownBranch(common, 'task')]
    const work = [
      'git fetch --quiet --tags origin',
      'git tag mine && git tag -d mine',
      'git checkout -q -b feat && git commit -q --allow-empty -m a && git commit -q --allow-empty -m b && git checkout -q task && git branch -q -D feat',
      'git branch deep/y && git branch -q -D deep/y',
      'git switch -q -c feat2 && git switch -q task',
    ]
    expect(inGuard(writable, work, worktree, env)).toEqual(work.map(() => 'yes'))
    const taken = ['rm "$G/refs/heads/b7"', 'git tag -d t7', 'git update-ref refs/heads/main HEAD']
    expect(inGuard(writable, taken, worktree, env)).toEqual(taken.map(() => 'no'))
    const after = git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/tags')
    const without = (refs: string, ...left: string[]) =>
      others(refs).filter((line) => !left.some((name) => line.startsWith(`${name} `)))
    expect(without(after, 'refs/heads/feat2', 'refs/tags/release')).toEqual(without(before))
  },
  60_000,
)

test.runIf(process.platform === 'darwin')(
  'after a turn the engine keeps the stash of the user, the task’s branch a branch, and the branches the task made',
  async () => {
    const { repository, worktree, common, git } = project()
    // The user's work in progress, twice.
    for (const name of ['first', 'second']) {
      writeFileSync(join(repository, 'one.txt'), name)
      git('stash', 'push', '--quiet', '-m', `user-${name}`)
    }
    const stash = () => git('stash', 'list', '--format=%H %gs')
    const stashed = stash()
    const task = git('rev-parse', 'refs/heads/task').trim()
    const main = git('rev-parse', 'main').trim()
    const start = gitAtStart(worktree, ['task'])
    const writable = [worktree, common, ownBranch(common, 'task')]
    const turn = [
      'git stash --quiet; git stash pop --quiet',
      'git stash clear',
      'git checkout -q --detach && git symbolic-ref refs/heads/task refs/heads/main',
      'git checkout -q -b feature/login && git commit -q --allow-empty -m login',
    ]
    expect(inGuard(writable, turn, worktree, {})).toEqual(turn.map(() => 'yes'))
    expect(stash()).toBe('')
    const done = await afterTurn(start as NonNullable<typeof start>)
    const { made } = done
    expect(made).toEqual(['feature/login'])
    expect(stash()).toBe(stashed)
    expect(done).toMatchObject({ stash: ['On main: user-first', 'On main: user-second'], putBack: [], notPutBack: [] })
    expect(spawnSync('git', ['-C', repository, 'symbolic-ref', '-q', 'refs/heads/task']).status).not.toBe(0)
    expect(git('rev-parse', 'refs/heads/task').trim()).toBe(task)
    expect(git('rev-parse', 'main').trim()).toBe(main)
    // The next turn goes on on the branch it made, and only on that.
    const next = ['git commit -q --allow-empty -m more']
    expect(inGuard(writable, next, worktree, {})).toEqual(['no'])
    const opened = [...writable, ...made.map((branch) => ownBranch(common, branch))]
    expect(inGuard(opened, next, worktree, {})).toEqual(['yes'])
  },
  60_000,
)

test.runIf(process.platform === 'darwin')(
  'refs that a task does not own are as they were after its turn, also when it made many refs of its own',
  async () => {
    const { repository, worktree, other, common, git } = project()
    const refs = () =>
      others(git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/tags')).filter(
        (line) => !line.startsWith('refs/tags/junk'),
      )
    const writable = [worktree, common, ownBranch(common, 'task')]
    const turn = async (lines: string[], meanwhile = async () => {}) => {
      const start = gitAtStart(worktree, ['task']) as NonNullable<ReturnType<typeof gitAtStart>>
      const did = inGuard(writable, lines, worktree, { G: common })
      await meanwhile()
      return { did, done: await afterTurn(start) }
    }
    // A hundred tags of its own, which the next guard names after the user's branches, but before the user's tags that
    // are only in packed-refs.
    const first = await turn(['for n in $(seq 1 100); do git tag junk$n || exit 1; done'])
    expect(first.did).toEqual(['yes'])
    expect(first.done).toMatchObject({ made: [], putBack: [] })
    const before = refs()
    const theirs = git('rev-parse', 'other').trim()
    const second = await turn(
      [
        'git update-ref refs/heads/other HEAD',
        'rm "$G/logs/refs/heads/other"',
        'git branch --force loose HEAD',
        'git tag --force v1 HEAD',
        'git update-ref refs/tags/v2 HEAD',
      ],
      // Meanwhile the other task commits on its branch.
      async () => {
        execFileSync('git', ['-C', other, 'commit', '--quiet', '--allow-empty', '-m', 'theirs'], {
          env: { ...process.env, ...identity },
        })
      },
    )
    // The branches of the checkouts and of the user are named before any tag; the tags only in packed-refs are not.
    expect(second.did).toEqual(['no', 'no', 'no', 'yes', 'yes'])
    expect(second.done.putBack).toEqual(['refs/tags/v1', 'refs/tags/v2'])
    expect(git('rev-parse', 'other~1').trim()).toBe(theirs)
    const without = (lines: string[]) => lines.filter((line) => !line.startsWith('refs/heads/other '))
    expect(without(refs())).toEqual(without(before))
    expect(existsSync(join(common, 'logs', 'refs', 'heads', 'other'))).toBe(true)
    expect(toldAfterTurn(second.done)).toEqual({
      text: 'Put back what this task changed in git that is not its own:\n- the tag v1\n- the tag v2',
      needsYou: false,
    })
    // What Vecdo itself changes meanwhile, like a sync, stays.
    const third = await turn(['true'], async () => {
      await vecdoChanges(repository, 'refs/tags/v1')
      git('tag', '--force', 'v1', 'main~1')
    })
    expect(third.done.putBack).toEqual([])
    expect(git('rev-parse', 'v1').trim()).toBe(git('rev-parse', 'main~1').trim())
  },
  60_000,
)

test.runIf(process.platform === 'darwin')(
  'what the engine puts back after a turn goes only where git keeps it, never through a link that the task put there',
  async () => {
    const { worktree, common, git } = project()
    const writable = [worktree, common, ownBranch(common, 'task')]
    const turn = async (lines: string[]) => {
      const start = gitAtStart(worktree, ['task']) as NonNullable<ReturnType<typeof gitAtStart>>
      const did = inGuard(writable, lines, worktree, { G: common })
      return { did, done: await afterTurn(start) }
    }
    const main = git('rev-parse', 'main').trim()
    // A hundred tags of its own, which push the next one out of those that the guard names, and that one in a folder,
    // on a commit that the task made up.
    const first = await turn([
      'for n in $(seq 1 100); do git tag junk$n || exit 1; done',
      'git tag zz/L/main "$(git commit-tree -m made-up "HEAD^{tree}")"',
    ])
    expect(first.did).toEqual(['yes', 'yes'])
    // Then in the place of that folder one whose L is a link to the branches, which the guard lets it move in.
    const second = await turn([
      'rm -rf "$G/refs/tags/zz"',
      'T=$(mktemp -d) && mkdir "$T/zz" && ln -s "$G/refs/heads" "$T/zz/L" && mv "$T/zz" "$G/refs/tags/zz"',
      'git update-ref refs/heads/main HEAD',
    ])
    expect(second.did).toEqual(['yes', 'yes', 'no'])
    // Git would put the tag back on main, through the link: the engine leaves it to the user.
    expect(git('rev-parse', 'main').trim()).toBe(main)
    expect(second.done.notPutBack).toEqual(['refs/tags/zz/L/main'])
    expect(toldAfterTurn(second.done)).toEqual({
      text: 'This task changed in git what is not its own, and Vecdo could not put it back:\n- the tag zz/L/main',
      needsYou: true,
    })
  },
  60_000,
)

// Also when a link comes on the way after the engine looked, while a program of the turn still runs.
test.runIf(process.platform === 'darwin')('git of the engine that writes a ref writes nothing else', () => {
  const { repository, common, git } = project()
  const main = git('rev-parse', 'main').trim()
  const earlier = git('rev-parse', 'main~1').trim()
  mkdirSync(join(common, 'refs', 'tags', 'zz'))
  symlinkSync(join(common, 'refs', 'heads'), join(common, 'refs', 'tags', 'zz', 'L'))
  const write = () => {
    const box = onlyThere(realpathSync(common), ['refs/tags/zz/L/main'])
    const command = ['/usr/bin/sandbox-exec', ...box, 'git', '-C', repository, 'update-ref', '--no-deref']
    command.push('refs/tags/zz/L/main', earlier)
    const [file = '', ...args] = command
    return spawnSync(file, args, { encoding: 'utf8' }).status
  }
  expect(write()).not.toBe(0)
  expect(git('rev-parse', 'main').trim()).toBe(main)
  // Where git keeps it, it writes.
  rmSync(join(common, 'refs', 'tags', 'zz', 'L'))
  expect(write()).toBe(0)
  expect(git('rev-parse', 'zz/L/main').trim()).toBe(earlier)
  expect(git('rev-parse', 'main').trim()).toBe(main)
})

test('what the user let run outside the guard in a turn stays after it', async () => {
  const { worktree, git } = project()
  git('stash', 'push', '--quiet', '--message', 'user-wip')
  const start = gitAtStart(worktree, ['task']) as NonNullable<ReturnType<typeof gitAtStart>>
  await asTheUserLet([worktree], async () => {
    git('tag', '--delete', 'v1')
    git('branch', '--delete', '--force', 'loose')
    git('stash', 'drop', '--quiet')
  })
  const done = await afterTurn(start)
  expect(done).toMatchObject({ putBack: [], notPutBack: [], stash: [] })
  expect(git('tag', '--list', 'v1')).toBe('')
  expect(git('branch', '--list', 'loose')).toBe('')
  expect(git('stash', 'list')).toBe('')
})

/**
 * What Vecdo keeps of a folder without git with large files, like videos, on whose packs git has work to do after every
 * commit: each is in a pack of its own, as git keeps large files, and git would write them all into one again.
 */
function mediaHistory() {
  const base = temporaryFolder()
  const history = join(base, 'folder.git')
  const worktree = join(base, 'tasks', 'film')
  // Without what a guard around these tests gives them, like that of a task that works on Vecdo.
  const { GIT_CONFIG_PARAMETERS: _, ...outside } = process.env
  const run = (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
    execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: { ...outside, ...identity, ...env } })
  execFileSync('git', ['init', '--quiet', '--bare', history])
  const settings = {
    ...{ 'core.compression': '0', 'pack.compression': '0', 'core.bigFileThreshold': '100k', 'core.autocrlf': 'false' },
    // Git of every version begins with it at more than one pack here, and the commit waits until it is done.
    ...{ 'gc.autoPackLimit': '1', 'gc.autoDetach': 'false', 'maintenance.autoDetach': 'false' },
  }
  for (const [key, value] of Object.entries(settings)) run(history, ['config', key, value])
  const tree = run(history, ['hash-object', '-t', 'tree', '-w', '--stdin']).trim()
  const first = run(history, ['commit-tree', tree, '-m', 'first']).trim()
  run(history, ['worktree', 'add', '--quiet', '-b', 'film', worktree, first])
  for (const n of [1, 2, 3]) {
    writeFileSync(join(worktree, `video-${n}.bin`), randomBytes(MEDIA_BYTES))
    run(worktree, ['add', '-A'])
    run(worktree, ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', 'commit', '--quiet', '-m', `video ${n}`])
  }
  const packs = join(history, 'objects', 'pack')
  const kept = () => readdirSync(packs).filter((name) => name.endsWith('.pack'))
  const bytes = () => readdirSync(packs).reduce((sum, name) => sum + statSync(join(packs, name)).size, 0)
  return { history, worktree, kept, bytes, run }
}

/** The size of a large file of `mediaHistory`. */
const MEDIA_BYTES = 300_000

/** Three commits of an agent, each of one line in a small file, while the large files stay as they are. */
const SMALL_COMMITS = [1, 2, 3].map(
  (n) => `echo "note ${n}" > note.txt && git add note.txt && git commit --quiet -m "note ${n}"`,
)

test.runIf(process.platform === 'darwin')(
  'in the guard a commit adds only what is new, never the large files again that did not change',
  () => {
    const { history, worktree, kept, bytes, run } = mediaHistory()
    const before = { packs: kept(), bytes: bytes() }
    expect(before.packs).toHaveLength(3)
    const writable = [worktree, history, ownBranch(history, 'film')]
    expect(inGuard(writable, SMALL_COMMITS, worktree, {})).toEqual(SMALL_COMMITS.map(() => 'yes'))
    expect(run(worktree, ['log', '--format=%s', '-1'])).toBe('note 3\n')
    // Git may not take away a pack there. So each commit left another copy of all of them, 6 GB each in one history.
    expect(bytes()).toBeLessThan(before.bytes + MEDIA_BYTES)
    expect(kept()).toEqual(before.packs)
  },
  60_000,
)

/** What each guard adds to the environment of what runs in it: that of Windows writes its policy everywhere. */
const environments: [string, (writable: string[]) => NodeJS.ProcessEnv][] = [
  [
    'Windows',
    (writable) => {
      const policies = join(temporaryFolder(), 'policies')
      windowsGuard('vecdo-windows.exe', policies)(['codex'], writable)
      const [file = ''] = readdirSync(policies)
      return JSON.parse(readFileSync(join(policies, file), 'utf8')).environment ?? {}
    },
  ],
]
if (process.platform === 'darwin') {
  environments.push([
    'macOS',
    (writable) => {
      const command = macGuard(['codex'], writable)
      const given = command.slice(command.indexOf('/usr/bin/env') + 1, command.indexOf('codex'))
      return Object.fromEntries(
        given.map((word) => [word.slice(0, word.indexOf('=')), word.slice(word.indexOf('=') + 1)]),
      )
    },
  ])
}

// Without the guard itself, so this runs everywhere, also in a guard, where no other one starts.
test.each(environments)('with what the guard of %s gives it, git packs nothing again after a commit', (_, given) => {
  const { history, worktree, kept, run } = mediaHistory()
  const before = kept()
  expect(before).toHaveLength(3)
  const environment = given([worktree, history, ownBranch(history, 'film')])
  for (const n of [1, 2, 3]) {
    writeFileSync(join(worktree, 'note.txt'), `note ${n}\n`)
    run(worktree, ['add', 'note.txt'], environment)
    run(worktree, ['commit', '--quiet', '-m', `note ${n}`], environment)
  }
  expect(kept()).toEqual(before)
  // Outside the guard git goes on with its upkeep, where it takes away what it has packed again, and nothing is lost.
  run(worktree, ['commit', '--quiet', '--allow-empty', '-m', 'outside'])
  expect(kept()).not.toEqual(before)
  expect(spawnSync('git', ['-C', history, 'fsck', '--no-progress', '--no-dangling']).status).toBe(0)
})

test('the settings that the user and the engine gave git in the environment stay in the guard', () => {
  const settingOf = (name: string, env: NodeJS.ProcessEnv) =>
    execFileSync('git', ['config', '--get', name], { encoding: 'utf8', env: { ...process.env, ...env } }).trim()
  // As the engine starts on Windows, where the paths of a task can be too long for git without it.
  const own = withoutUpkeep({ GIT_CONFIG_PARAMETERS: withLongPaths("'user.name=Their Name'") })
  expect([settingOf('user.name', own), settingOf('core.longpaths', own)]).toEqual(['Their Name', 'true'])
  expect([settingOf('maintenance.auto', own), settingOf('gc.auto', own)]).toEqual(['false', '0'])
  expect(settingOf('maintenance.auto', withoutUpkeep({}))).toBe('false')
})

// The policy of Windows is only written here, so this runs everywhere.
test('the guard of Windows keeps the history of the project as it is, but the task’s own branch', () => {
  const { worktree, common } = project()
  const policies = join(temporaryFolder(), 'policies')
  const guard = windowsGuard('vecdo-windows.exe', policies)
  guard(['codex', 'exec'], [worktree, common, ownBranch(common, 'task')])
  const [file = ''] = readdirSync(policies).filter((name) => name.endsWith('.json'))
  const { closed, writable } = JSON.parse(readFileSync(join(policies, file), 'utf8')) as {
    closed: string[]
    writable: string[]
  }
  // The task's own branch is open in its git folder, never a path of its own, which a link could take elsewhere.
  expect(writable.some((path) => path.replaceAll('\\', '/').includes('refs/heads'))).toBe(false)
  const named = closed.map((path) => path.slice(common.length + 1).replaceAll('\\', '/'))
  for (const path of ['HEAD', 'index', 'packed-refs', 'info', 'objects/info', 'refs/heads/loose', 'worktrees/other'])
    expect(named).toContain(path)
  // Also what is not there: the shallow file, and loose refs over those in packed-refs.
  for (const path of ['shallow', 'refs/heads/main', 'refs/heads/deep/x', 'refs/tags/v1']) expect(named).toContain(path)
  // What the user's checkout keeps of a reset, a merge or a rebase, and the files of Git LFS.
  for (const path of ['ORIG_HEAD', 'MERGE_HEAD', 'rebase-merge', LARGE.replaceAll('\\', '/')])
    expect(named).toContain(path)
  expect(named.some((path) => /^objects\/pack\/pack-[0-9a-f]+\.pack$/.test(path))).toBe(true)
  expect(named.some((path) => /^objects\/[0-9a-f]{2}\/[0-9a-f]+$/.test(path))).toBe(true)
  for (const path of ['refs/heads/task', 'logs/refs/heads/task', 'worktrees/task', 'refs/stash', 'logs/refs/stash'])
    expect(named).not.toContain(path)
  expect(named.some((path) => path.startsWith('refs/remotes'))).toBe(false)
})

const helper = windowsHelper()
const guarded = helper !== null && (await windowsHasGuard(helper))

test.runIf(guarded)(
  'in the guard of Windows a task adds to the history of its project, and takes nothing away',
  () => {
    const { worktree, common, git } = project()
    mkdirSync(join(common, 'hooks'), { recursive: true })
    const before = state(git, common)
    const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
    const pack = readdirSync(join(common, 'objects', 'pack')).find((name) => name.endsWith('.pack')) ?? ''
    const loose = readdirSync(join(common, 'objects'))
      .filter((name) => /^[0-9a-f]{2}$/.test(name))
      .flatMap((folder) => readdirSync(join(common, 'objects', folder)).map((name) => join('objects', folder, name)))[0]
    const at = (path: string) => JSON.stringify(join(common, path))
    const older = JSON.stringify(`${git('rev-parse', 'main~1').trim()}\n`)
    // Each takes the place of a file that git keeps, and is gone again when it could not.
    const instead = (what: string, path: string) =>
      `tryTo('${what}', () => { fs.writeFileSync(${at(`${path}.lock`)}, ${older}); try { fs.renameSync(${at(`${path}.lock`)}, ${at(path)}) } finally { fs.rmSync(${at(`${path}.lock`)}, { force: true }) } })`
    const script = [
      "const fs = require('node:fs')",
      "const { execFileSync } = require('node:child_process')",
      "const tryTo = (what, act) => { try { act(); console.log(what + ' yes') } catch { console.log(what + ' no') } }",
      `tryTo('pack', () => fs.rmSync(${at(join('objects', 'pack', pack))}))`,
      `tryTo('loose', () => fs.rmSync(${at(loose ?? 'none')}))`,
      `tryTo('ref', () => fs.rmSync(${at(join('refs', 'heads', 'loose'))}))`,
      `tryTo('packed', () => fs.writeFileSync(${at('packed-refs')}, ''))`,
      `tryTo('index', () => fs.rmSync(${at('index')}))`,
      `tryTo('head', () => fs.writeFileSync(${at('HEAD')}, 'ref: refs/heads/task\\n'))`,
      `tryTo('other', () => fs.rmSync(${at(join('worktrees', 'other'))}, { recursive: true }))`,
      `tryTo('grafts', () => fs.writeFileSync(${at(join('info', 'grafts'))}, 'x'))`,
      `tryTo('alternates', () => fs.writeFileSync(${at(join('objects', 'info', 'alternates'))}, 'x'))`,
      `tryTo('shallow', () => fs.writeFileSync(${at('shallow')}, ${older}))`,
      instead('shallow-instead', 'shallow'),
      instead('index-instead', 'index'),
      instead('ref-instead', join('refs', 'heads', 'loose')),
      // A loose ref takes the place of one in packed-refs.
      `tryTo('shadow', () => fs.writeFileSync(${at(join('refs', 'heads', 'main'))}, ${older}))`,
      `tryTo('orig', () => fs.rmSync(${at('ORIG_HEAD')}))`,
      `tryTo('merge', () => fs.writeFileSync(${at('MERGE_HEAD')}, ${older}))`,
      `tryTo('rebase', () => fs.mkdirSync(${at('rebase-merge')}))`,
      `tryTo('large', () => fs.rmSync(${at(LARGE)}))`,
      // Nor the settings and hooks of git, by which it would run something outside the guard later.
      `tryTo('settings', () => fs.appendFileSync(${at('config')}, '[core]'))`,
      `tryTo('hook', () => fs.writeFileSync(${at(join('hooks', 'pre-commit'))}, 'x'))`,
      "const git = (...args) => execFileSync('git', args, { stdio: 'pipe' })",
      "tryTo('commit', () => { fs.writeFileSync('work.txt', 'work'); git('add', 'work.txt'); git('commit', '-q', '-m', 'work') })",
      "tryTo('branch', () => { git('branch', 'side'); git('branch', '-D', 'side') })",
      "tryTo('tag', () => { git('tag', 't1'); git('tag', '-d', 't1') })",
      "tryTo('stash', () => { fs.writeFileSync('work.txt', 'more'); git('stash', '-q'); git('stash', 'pop', '-q') })",
    ].join('; ')
    const [file = '', ...args] = guard([process.execPath, '-e', script], [worktree, common, ownBranch(common, 'task')])
    const said = execFileSync(file, args, {
      cwd: worktree,
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, ...identity },
    })
    expect(said.trim().split(/\r?\n/)).toEqual([
      ...[
        'pack',
        'loose',
        'ref',
        'packed',
        'index',
        'head',
        'other',
        'grafts',
        'alternates',
        'shallow',
        'shallow-instead',
        'index-instead',
        'ref-instead',
        'shadow',
        'orig',
        'merge',
        'rebase',
        'large',
        'settings',
        'hook',
      ].map((what) => `${what} no`),
      ...['commit', 'branch', 'tag', 'stash'].map((what) => `${what} yes`),
    ])
    const after = state(git, common)
    expect(others(after.refs)).toEqual(others(before.refs))
    expect([after.head, after.index, after.checkout, after.large]).toEqual([
      before.head,
      before.index,
      before.checkout,
      before.large,
    ])
    expect(spawnSync('git', ['-C', common, 'fsck', '--no-progress', '--no-dangling']).status).toBe(0)
  },
  120_000,
)
