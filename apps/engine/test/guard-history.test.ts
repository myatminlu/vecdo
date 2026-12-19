import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { macGuard, ownBranch, windowsGuard, windowsHasGuard } from '../src/guard.ts'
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

/** What git keeps of a repository, to compare before and after. */
function state(git: (...args: string[]) => string, common: string) {
  return {
    refs: git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/tags'),
    head: readFileSync(join(common, 'HEAD'), 'utf8'),
    index: readFileSync(join(common, 'index')).toString('base64'),
    packs: readdirSync(join(common, 'objects', 'pack')).sort(),
  }
}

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
      'mkdir "$E/deep" && git rev-parse HEAD~1 > "$E/deep/x" && mv "$E/deep" "$G/refs/heads/deep"',
      'git update-ref refs/heads/main HEAD~1',
      'git update-ref -d refs/heads/loose',
      'git tag -d v1',
      'git reflog expire --expire=now refs/heads/main refs/heads/loose',
      'git -C ../other commit --allow-empty -m other',
      'git symbolic-ref HEAD refs/heads/main && git commit --allow-empty -m on-main',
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
    ]
    expect(inGuard(writable, work, worktree, env)).toEqual(work.map(() => 'yes'))
    expect(execFileSync('git', ['-C', worktree, 'log', '--format=%s', '-1'], { encoding: 'utf8' })).toBe('amended\n')
    const after = state(git, common)
    expect(others(after.refs)).toEqual(others(before.refs))
    expect([after.head, after.index]).toEqual([before.head, before.index])
    for (const pack of before.packs) expect(after.packs).toContain(pack)
    expect(spawnSync('git', ['-C', repository, 'fsck', '--no-progress', '--no-dangling']).status).toBe(0)
    expect(existsSync(join(common, 'worktrees', 'other', 'HEAD'))).toBe(true)
  },
  60_000,
)

// The policy of Windows is only written here, so this runs everywhere.
test('the guard of Windows keeps the history of the project as it is, but the task’s own branch', () => {
  const { worktree, common } = project()
  const policies = join(temporaryFolder(), 'policies')
  const guard = windowsGuard('vecdo-windows.exe', policies)
  guard(['codex', 'exec'], [worktree, common, ownBranch(common, 'task')])
  const [file = ''] = readdirSync(policies).filter((name) => name.endsWith('.json'))
  const { closed } = JSON.parse(readFileSync(join(policies, file), 'utf8')) as { closed: string[] }
  const named = closed.map((path) => path.slice(common.length + 1).replaceAll('\\', '/'))
  for (const path of ['HEAD', 'index', 'packed-refs', 'info', 'objects/info', 'refs/heads/loose', 'worktrees/other'])
    expect(named).toContain(path)
  // Also what is not there: the shallow file, and loose refs over those in packed-refs.
  for (const path of ['shallow', 'refs/heads/main', 'refs/heads/deep/x', 'refs/tags/v1']) expect(named).toContain(path)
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
      ].map((what) => `${what} no`),
      ...['commit', 'branch', 'tag', 'stash'].map((what) => `${what} yes`),
    ])
    const after = state(git, common)
    expect(others(after.refs)).toEqual(others(before.refs))
    expect([after.head, after.index]).toEqual([before.head, before.index])
    expect(spawnSync('git', ['-C', common, 'fsck', '--no-progress', '--no-dangling']).status).toBe(0)
  },
  120_000,
)
