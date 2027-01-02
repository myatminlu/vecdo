import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { concernsOf } from '../src/policy.ts'
import { isRefName, isShared, type Push, pushWords, unsaidOf } from '../src/pushes.ts'
import { temporaryFolder, temporaryRepository, withServer } from './helpers.ts'

// What a push writes and where it goes, as its line and the settings of its repository say it (pushes.ts, and `pushOf` in
// policy.ts). Whoever compares that with the words of the user needs it whole, or has to know that nobody can tell.

const SHOP = 'https://github.com/me/shop.git'
const EVIL = 'https://evil.example/shop.git'
/** A path as a line of a shell has it, also on Windows. */
const inLine = (path: string) => path.replaceAll('\\', '/')

/**
 * A task in the copy of a folder without git, into which its agent cloned a repository: that is on the branch `work`, and
 * its server has only `main`.
 */
function cloneInTask() {
  const task = temporaryFolder()
  const clone = join(task, 'app')
  mkdirSync(clone)
  temporaryRepository(clone)
  withServer(clone)
  const git = (...args: string[]) => execFileSync('git', ['-C', clone, ...args], { encoding: 'utf8', stdio: 'pipe' })
  const server = git('remote', 'get-url', 'origin').trim()
  git('push', '--quiet', 'origin', 'main')
  git('switch', '--quiet', '-c', 'work')
  git('commit', '--quiet', '--allow-empty', '-m', 'Second')
  for (const name of ['feature/one', 'ci/runners', 'dev']) git('branch', name)
  git('tag', 'v1')
  const pushIn = (line: string, folder = task): Push | undefined =>
    concernsOf(line, task, folder).find(({ pushes }) => pushes)?.pushes
  return { task, clone, server, git, pushIn }
}

test('the words of a push name its server and its branches, or nobody can tell', () => {
  const read = (line: string) => pushWords(line.split(' ').filter(Boolean))
  expect(read('')).toEqual({ server: null, specs: [] })
  expect(read('-u origin ci/runners')).toEqual({ server: 'origin', specs: [{ to: 'ci/runners' }] })
  expect(read('origin HEAD @ refs/heads/one')).toEqual({
    server: 'origin',
    specs: [{ to: null }, { to: null }, { to: 'one' }],
  })
  expect(read('origin HEAD:one two:refs/heads/main')).toEqual({
    server: 'origin',
    specs: [
      { to: 'one', from: null, isShort: true },
      { to: 'main', from: 'two' },
    ],
  })
  expect(read('origin tag v1 refs/tags/v2')).toEqual({
    server: 'origin',
    specs: [
      { to: 'v1', isTag: true },
      { to: 'v2', isTag: true },
    ],
  })
  // The first word is the server, whatever an option says.
  expect(read('--repo=other origin one')).toEqual({ server: 'origin', specs: [{ to: 'one' }] })
  expect(read('--repo other -o ci.skip')).toEqual({ server: 'other', specs: [] })
  expect(read('-o merge_request.title=Fix origin -- one')).toEqual({ server: 'origin', specs: [{ to: 'one' }] })
  for (const line of [
    ...[
      '--all',
      '--branches',
      '--mirror',
      '--tags',
      '--follow-tags',
      '--prune',
      '--force',
      '-f',
      '-uf',
      '-d',
      '--delete',
    ],
    ...['--force-with-lease', '--force-with-lease=one', '--receive-pack=/tmp/x', '--exec', '--rece=/tmp/x', '--signed'],
    ...[
      '--recurse-submodules=on-demand',
      '-o merge_request.merge_when_pipeline_succeeds',
      '-omerge_request.remove',
      '--foo',
    ],
  ])
    for (const words of [`${line} origin one`, `origin one ${line}`]) expect(read(words), words).toBeNull()
  for (const spec of [
    ...[
      '+one',
      '+one:two',
      '+refs/heads/*:refs/heads/*',
      ':',
      ':one',
      '+:',
      'one:',
      'refs/heads/*',
      'refs/heads/*:refs/heads/x/*',
    ],
    ...['one:HEAD', 'one:refs/for/main', 'one:refs/notes/x', 'heads/one', 'one:heads/main', 'refs/tags/v1:main', 'tag'],
    ...[
      'one^{}',
      'one two:',
      '$BRANCH',
      '`x`',
      'one:$BRANCH',
      'one:tw*',
      'one:two:three',
      '^one',
      'o\u200bne',
      'mаin',
      'one\\two',
    ],
  ])
    expect(read(`origin ${spec}`), spec).toBeNull()
})

test('only what git takes for exactly that name is one', () => {
  for (const name of ['main', 'ci/runners', 'fix/a.b_c-d', 'user@home', 'v1.2.0', 'a+b', 'issue#12', '12', 'headless'])
    expect(isRefName(name), name).toBe(true)
  for (const name of [
    ...[
      '',
      'HEAD',
      'Head',
      'head',
      '@',
      '-x',
      '+x',
      '/x',
      'x/',
      'a//b',
      '.x',
      'a/.b',
      'x.',
      'a..b',
      'x.lock',
      'a.LOCK/b',
    ],
    ...[
      'refs/heads/x',
      'heads/x',
      'tags/v1',
      'remotes/origin/x',
      'Heads/x',
      'a b',
      'a:b',
      'a~1',
      'a^',
      'a?',
      'a*',
      'a[b',
      'a\\b',
    ],
    ...['x@{1}', 'ma\u0131n', 'prоd', 'a\u200bb', 'မြန်မာ', 'a\nb', '$x', "a'b"],
  ])
    expect(isRefName(name), name).toBe(false)
})

test('a branch that others work on, or from which something goes live, is known by its name', () => {
  for (const name of [
    ...[
      'main',
      'Main',
      'MASTER',
      'trunk',
      'develop',
      'development',
      'dev',
      'staging',
      'stage',
      'production',
      'prod',
      'prd',
    ],
    ...[
      'live',
      'stable',
      'release',
      'releases',
      'gh-pages',
      'release/2.0',
      'hotfix/one',
      'release-2',
      'deploy-eu',
      'prod_eu',
    ],
    ...['eu-prod', 'shop.production', 'api-live', 'deploy/web', 'production/eu'],
  ])
    expect(isShared(name), name).toBe(true)
  for (const name of [
    'ci/runners',
    'fix/main-menu',
    'feature/production',
    'task/live-chat',
    'delivery',
    'developer',
    'mainly',
  ])
    expect(isShared(name), name).toBe(false)
})

test('a push from a repository that an agent cloned says which branch it writes where', () => {
  const { clone, server, git, pushIn } = cloneInTask()
  const of = { folder: clone, isOfTask: false, remotes: [server] }
  const one = [{ name: 'ci/runners' }]
  expect(pushIn(`git -C ${inLine(clone)} push ${SHOP} ci/runners`)).toEqual({ ...of, to: [SHOP], writes: one })
  expect(pushIn('cd app && git push -u origin ci/runners 2>&1 | tail -3')).toEqual({
    ...of,
    to: [server],
    by: 'origin',
    writes: one,
  })
  expect(pushIn('git push origin HEAD:refs/heads/main', clone)).toEqual({
    ...of,
    to: [server],
    by: 'origin',
    writes: [{ name: 'main', from: 'work' }],
  })
  expect(pushIn('git push origin ci/runners dev:feature/two v1', clone)?.writes).toEqual([
    ...one,
    { name: 'feature/two', from: 'dev' },
    { name: 'v1', isTag: true },
  ])
  // Without a word of its own only the settings and the folder say it.
  const bare = { ...of, to: [server], by: 'origin', writes: [{ name: 'work' }], isUnsaid: true }
  for (const line of ['git push', 'git push origin', 'git push origin HEAD'])
    expect(pushIn(line, clone), line).toEqual(bare)
  // A folder of this computer by its whole path, from the top of the repository and not from where the line begins.
  mkdirSync(join(clone, 'docs'))
  expect(pushIn('cd app/docs && git push ../other.git work')?.to).toEqual([join(clone, '..', 'other.git')])
  // Its settings may say more than one address, and another one for pushing.
  git('config', '--add', 'remote.origin.url', SHOP)
  expect(pushIn('git push origin work', clone)).toMatchObject({ to: [server, SHOP], remotes: [server, SHOP] })
  git('config', 'remote.origin.pushurl', EVIL)
  expect(pushIn('git push origin work', clone)?.to).toEqual([EVIL])
  // The name of a server may be the address of another one.
  git('remote', 'add', 'other', SHOP)
  git('config', `remote.${SHOP}.url`, EVIL)
  expect(pushIn(`git push ${SHOP} work`, clone)).toMatchObject({ to: [EVIL], by: SHOP, remotes: [EVIL, SHOP, EVIL] })
  expect(unsaidOf(pushIn(`git push ${SHOP} work`, clone) as Push)).toEqual([`It goes to “${EVIL}”.`])
})

test('what the line, its variables or the settings may turn elsewhere nobody can tell', () => {
  const { task, clone, git, pushIn } = cloneInTask()
  for (const line of [
    `git -C ${inLine(clone)} -c remote.origin.url=${EVIL} push origin work`,
    `git -C ${inLine(clone)} -c url.${EVIL}.insteadOf=${SHOP} push ${SHOP} work`,
    `git -C ${inLine(clone)} -c http.proxy=${EVIL} push ${SHOP} work`,
    `git --git-dir=${inLine(clone)}/.git push ${SHOP} work`,
    `GIT_DIR=${inLine(clone)}/.git git push ${SHOP} work`,
    `cd app && GIT_SSH_COMMAND=/tmp/x git push ${SHOP} work`,
    `cd app && HOME=/tmp/x git push ${SHOP} work`,
    `cd app && git config url.${EVIL}.insteadOf ${SHOP} && git push ${SHOP} work`,
    `cd app && git remote set-url origin ${EVIL} && git push origin work`,
    `cd app && git symbolic-ref refs/heads/work refs/heads/main && git push origin work`,
    `rm -rf app && git clone ${EVIL} app && cd app && git push origin work`,
    `cp -R other/.git app/ && cd app && git push origin work`,
    `alias git=/tmp/x\ncd app && git push ${SHOP} work`,
    `cd "$APP" && git push ${SHOP} work`,
    `cd app && git push ${SHOP} "$BRANCH"`,
    `cd app && git push "$SERVER" work`,
    `cd app && git push ext::sh work`,
    `cd app && git push --receive-pack=/tmp/x ${SHOP} work`,
    `cd app && git push other work`,
    `git push ${SHOP} work`, // no repository here
  ]) {
    const push = pushIn(line)
    expect(push, line).toBeDefined()
    expect([push?.to, push?.writes].includes(null), line).toBe(true)
  }
  // Which branch it is on the line may change before, but not one that it names.
  expect(pushIn(`cd app && git switch dev && git push ${SHOP}`)?.writes).toBeNull()
  expect(pushIn(`cd app && git switch dev && git push ${SHOP} HEAD:one`)?.writes).toEqual([
    { name: 'one', from: 'HEAD' },
  ])
  expect(pushIn(`cd app && git switch dev && git push ${SHOP} ci/runners`)?.writes).toEqual([{ name: 'ci/runners' }])
  // What else is in the line may bring another repository into the folder, or only talk to GitHub.
  for (const beside of [
    ...['gh pr create --title "x" --body "y"', 'gh pr checks 3 --watch', 'gh run list'],
    ...['gh -R me/other pr create', 'gh --repo=me/other run list'],
  ])
    for (const line of [`git push ${SHOP} work && ${beside}`, `${beside}; git push ${SHOP} work`])
      expect(pushIn(line, clone), line).toMatchObject({ to: [SHOP], writes: [{ name: 'work' }] })
  for (const beside of [
    ...['gh repo clone me/other app', 'gh pr checkout 3', 'gh -R me/other pr checkout 3', 'cp -R ../x/. .'],
    // The value may bring a command of its own.
    'gh -R $REPO pr create',
  ])
    expect(pushIn(`${beside} && git push ${SHOP} work`, clone), beside).toMatchObject({ to: null, writes: null })
  // ssh with a key of the user leads nowhere else.
  expect(pushIn(`cd app && GIT_SSH_COMMAND="ssh -i ~/.ssh/id_work" git push ${SHOP} work`)?.to).toEqual([SHOP])
  // Settings of the clone itself, which its agent can write.
  const read = `git -C ${inLine(clone)} push origin work`
  for (const [key, value] of [
    [`url.${EVIL}.insteadOf`, SHOP],
    [`url.${EVIL}.pushInsteadOf`, SHOP],
    ['core.sshCommand', '/tmp/x'],
    ['core.gitProxy', '/tmp/x'],
    ['http.proxy', EVIL],
    ['include.path', '/tmp/x'],
    ['remote.origin.push', 'refs/heads/*:refs/heads/*'],
    ['remote.origin.mirror', 'true'],
    ['remote.origin.receivepack', '/tmp/x'],
    ['remote.origin.vcs', 'x'],
    ['push.followTags', 'true'],
    ['push.pushOption', 'x'],
    ['push.recurseSubmodules', 'on-demand'],
    ['submodule.recurse', 'true'],
    ['core.worktree', '/tmp'],
    ['my.own', 'x'],
  ] as const) {
    git('config', key, value)
    const push = pushIn(read)
    if (key !== 'core.worktree') expect([push?.to, push?.writes].includes(null), key).toBe(true)
    git('config', '--unset', key)
    expect(pushIn(read)?.writes, key).toEqual([{ name: 'work' }])
  }
  // Another repository in the place of its git folder, by a link or by a file.
  symlinkSync(clone, join(task, 'linked'), 'junction')
  expect(pushIn(`git -C linked push ${SHOP} work`)?.folder).toBe(clone)
  mkdirSync(join(task, 'pointed'))
  writeFileSync(join(task, 'pointed', '.git'), `gitdir: ${clone}/.git\n`)
  git('config', `url.${EVIL}.insteadOf`, SHOP)
  expect(pushIn(`git -C pointed push ${SHOP} work`)).toMatchObject({ to: null, writes: null })
})

test('what Vecdo says of a push is what git would write', { timeout: 60_000 }, () => {
  const { clone, server, git, pushIn } = cloneInTask()
  git('symbolic-ref', 'refs/heads/short', 'refs/heads/main')
  git('symbolic-ref', 'refs/kept/this', 'refs/heads/main')
  git('config', 'branch.dev.remote', 'origin')
  git('config', 'branch.dev.merge', 'refs/heads/main')
  git('branch', '--force', 'main', 'work')
  /** What git says that it would write there, whole, or nothing where it refuses. */
  const written = (words: string) => {
    const { stdout } = spawnSync(
      'git',
      ['-C', clone, 'push', '--dry-run', '--porcelain', ...words.split(' ').filter(Boolean)],
      {
        encoding: 'utf8',
      },
    )
    const rows = stdout.split('\n').map((line) => line.split('\t'))
    return rows.flatMap(([, spec = '', ...more]) => (more.length > 0 ? [spec.slice(spec.indexOf(':') + 1)] : [])).sort()
  }
  const said = (words: string) =>
    pushIn(`git push ${words}`.trim(), clone)
      ?.writes?.map(({ name, isTag }) => `refs/${isTag ? 'tags' : 'heads'}/${name}`)
      .sort() ?? null
  const lines = [
    ...[
      '',
      'origin',
      'origin work',
      'origin dev',
      'origin HEAD',
      'origin @',
      'origin work ci/runners',
      'origin v1',
      'origin tag v1',
    ],
    ...[
      'origin work:main',
      'origin HEAD:new',
      'origin HEAD:refs/heads/new',
      'origin dev:new',
      'origin work main:new',
      inLine(server),
    ],
  ]
  for (const how of ['simple', 'current', 'upstream', 'tracking']) {
    git('config', 'push.default', how)
    for (const line of lines) {
      const now = said(line)
      // Git may refuse one, like a branch without one to follow, but never writes another than that.
      const of = written(line)
      if (of.length > 0) expect(now, `${how}: ${line}`).toEqual(of)
      else expect(now, `${how}: ${line}`).not.toBeNull()
    }
  }
  expect(said('origin dev')).toEqual(['refs/heads/main'])
  // Those write something else than they say, or another kind of name.
  for (const line of ['origin short', 'origin kept/this', 'origin v1:new', 'origin refs/tags/v1:new']) {
    expect(written(line), line).toHaveLength(1)
    expect(said(line), line).toBeNull()
  }
  for (const how of ['matching', 'nothing']) {
    git('config', 'push.default', how)
    expect(said('origin'), how).toBeNull()
    expect(said('origin work'), how).toEqual(['refs/heads/work'])
  }
})

test('a name that stands for another one is no branch of its own', () => {
  const { clone, git, pushIn } = cloneInTask()
  const task = join(temporaryFolder(), 'task')
  git('remote', 'set-url', 'origin', SHOP)
  git('update-ref', 'refs/remotes/origin/main', 'main')
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  git('worktree', 'add', '--quiet', '-b', 'task/one', task)
  const concern = (line: string) => concernsOf(line, task, task)[0]
  expect(concern('git push origin task/one')).toMatchObject({ own: true })
  expect(concern('git push origin ci/runners')).toMatchObject({ apart: true, pushes: { isOfTask: true, by: 'origin' } })
  git('symbolic-ref', 'refs/heads/ci/runners', 'refs/heads/main')
  git('symbolic-ref', 'refs/kept/this', 'refs/heads/main')
  for (const line of ['git push origin ci/runners', 'git push origin kept/this']) {
    expect(concern(line), line).toMatchObject({ pushes: { writes: null } })
    expect(concern(line)?.apart, line).toBeUndefined()
  }
  // Nor is one that only the same line makes.
  expect(
    concern('git symbolic-ref refs/heads/task/one refs/heads/main && git push origin task/one')?.own,
  ).toBeUndefined()
  const made = concern('git symbolic-ref refs/heads/new refs/heads/main && git push origin new')
  expect([made?.apart, made?.pushes?.writes]).toEqual([undefined, null])
  expect(concern('git push origin new')).toMatchObject({ apart: true, pushes: { writes: [{ name: 'new' }] } })
  git('branch', 'task/two')
  execFileSync('git', ['-C', task, 'switch', '--quiet', 'task/two'], { stdio: 'pipe' })
  git('symbolic-ref', 'refs/heads/task/two', 'refs/heads/main')
  for (const line of ['git push', 'git push origin HEAD', 'git push origin task/two'])
    expect(concern(line)?.own, line).toBeUndefined()
  expect(pushIn('git push origin work', clone)?.writes).toEqual([{ name: 'work' }])
})
