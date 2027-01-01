import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type BotCheck, PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { AccessMerges } from '../src/access-merges.ts'
import type { PullLook } from '../src/their-merges.ts'
import { logOf } from './full-permission-setup.ts'
import { temporaryFolder } from './helpers.ts'
import { git, MERGE, opening, type Plan, REPO, shop } from './merges-setup.ts'
import { afterTurns, decide, leftRows, RAN, rowOf, SET_ASIDE, says, together, tool } from './vecdo-bot-setup.ts'

// The user gave a project Full access, with which agents merge there by themselves (packages/protocol/src/full-access.ts),
// and handed over everything. What the engine does not merge itself goes on as its line stands then, like a push to the
// main branch and a deploy do, but for what no permission for a whole project can mean (access-merges.ts).

const SHOP = 'me/shop'
const HEAD = 'a'.repeat(40)
const PARTED = 'b'.repeat(40)
const TURN = { id: 'turn-1', chatId: 'shop' } as never
const LINE = `gh pr merge 12 --repo ${SHOP} --merge --match-head-commit ${HEAD}`
const YES: BotCheck = { says: 'yes', why: 'Nothing that they wrote is against it.' }
const LIVE = { why: 'Something may go live with it: a webhook tells another server of what happens in it.' }

/** A folder with git of its own, which knows this address as its server. */
function knows(folder: string, address: string): string {
  mkdirSync(join(folder, '.git'), { recursive: true })
  writeFileSync(join(folder, '.git', 'config'), `[remote "origin"]\n\turl = ${address}\n`)
  return folder
}

/** A merge that a task of the project “Shop” asks for, where GitHub, the store and the check are pretended. */
function asks({
  now = {} as object,
  look = {} as Partial<PullLook>,
  project = {} as object,
  /** The files of the main branch where the pull request parted from it, and those that it brings. */
  files = [{}, { 'login.ts': 'export const login = 1' }] as [Record<string, string>, Record<string, string>],
  keeps = {} as object,
  /** Another task of the project, on the branch of the pull request. */
  other = null as { leads?: 'you' | 'bot'; stop?: object } | null,
  said = YES as BotCheck,
} = {}) {
  const pull: PullLook = {
    ...{ repo: SHOP, isOwn: true, isOurs: true, live: LIVE, facts: ['It is pull request #12.'] },
    now: {
      ...{ number: 12, title: 'Shop', state: 'OPEN', isDraft: false, author: 'me', isCrossRepository: false },
      ...{ baseRefName: 'main', headRefName: 'vecdo/shop', headRefOid: HEAD, mergeable: 'MERGEABLE' },
      ...{ checks: [{ name: 'test', state: 'pass' }], rollup: 'SUCCESS', changesAskedBy: [], more: false },
      ...now,
    } as never,
    ...look,
  }
  const sides = new Map([
    [PARTED, files[0]],
    [HEAD, files[1]],
  ])
  const told = new Set<string>()
  const path = knows(temporaryFolder(), `git@github.com:${SHOP}.git`)
  const parts = {
    bars: vi.fn((): string | null => null),
    still: vi.fn(async (): Promise<string | null> => null),
    widens: vi.fn(async (): Promise<string | null> => null),
    check: vi.fn(async (..._: unknown[]) => said),
    look: vi.fn(async (): Promise<object> => ({ pull, still: () => parts.still() })),
  }
  const merges = new AccessMerges({
    store: {
      projectOf: () => 'p',
      getProject: () => ({ id: 'p', name: 'Shop', path, access: 'full', computer: false, ...project }),
      getChat: (id: string) => ({ id, workspaceId: id }),
      getWorkspace: () => ({ leadChatId: 'main' }),
      ownBranches: () => [],
      listWorkspaces: () => (other ? [{ id: 'cart', name: 'Cart', branch: 'vecdo/shop', archivedAt: null }] : []),
      listChats: (id: string) => [{ id }],
      stopOf: (id: string) => (id === 'cart' ? (other?.stop ?? null) : null),
      unaskedChats: () => new Set(['shop', ...(other?.leads === 'you' ? [] : ['cart'])]),
      fullAccess: () => ({ merge: 'nowhere', deploy: 'nowhere', publish: 'nowhere', ...keeps }),
      getChecks: () => null,
      getBot: () => ({ chatId: 'bot' }),
      findChat: () => ({ lastTurn: { id: 'bot-turn', chatId: 'bot' } }),
    } as never,
    github: {
      parted: async () => ({ commit: PARTED, tree: PARTED }),
      look: async (_repo: string, path: string) => {
        const side = sides.get(path.split('/')[2]?.split('?')[0] ?? '') ?? {}
        return { truncated: false, files: Object.entries(side).map(([name, text]) => [name, `${text.length}${text}`]) }
      },
      textAt: async (_repo: string, path: string, commit: string) => sides.get(commit)?.[path] ?? '',
    } as never,
    merges: { bars: parts.bars },
    theirs: {
      look: parts.look as never,
      first: (_turn, work, why) => {
        if (told.has(work)) return { why }
        told.add(work)
        return { told: work }
      },
    },
    widens: { ofLine: parts.widens },
    checker: { check: parts.check as never },
  })
  const asked = (line = LINE, folder: string | null = null) =>
    merges.look(TURN, line, { folder, dialect: 'sh', isHeld: false })
  return { ...parts, asked }
}

test('a merge with which something may go live goes on as its line stands, once the check read what they wrote', async () => {
  const { asked, check } = asks()
  expect(await asked()).toEqual({ goes: true })
  expect(check).toHaveBeenCalledTimes(1)
  const [turn, command, , rule] = check.mock.calls[0] ?? []
  expect(turn).toMatchObject({ chatId: 'bot' })
  // What they wrote in the main chat of the task may hold it up too.
  expect(command).toMatchObject({ chatId: 'shop', detail: LINE, alsoIn: [{ chatId: 'main', as: null }] })
  expect(rule).toMatchObject({ by: 'user', why: expect.stringContaining('You gave this project Full access') })
  expect(rule).toMatchObject({ why: expect.stringContaining('It is pull request #12.') })
})

test('only Full access of the project itself lets one go, and never in a chat of This computer', async () => {
  for (const project of [{ access: 'guarded' }, { computer: true }]) {
    const { asked, look, check } = asks({ project })
    expect(await asked()).toBeNull()
    expect([look, check].map(({ mock }) => mock.calls)).toEqual([[], []])
  }
})

test('a line that is more than one plain merge, or that runs elsewhere without its repository, is none of it', async () => {
  const { asked, look, check } = asks()
  const why = 'Its line is more than one plain merge.'
  expect(await asked(`${LINE} && vercel --prod`)).toEqual({ why })
  expect(await asked(`gh api -X PUT repos/${SHOP}/pulls/12/merge`)).toEqual({ why })
  expect(await asked(`gh pr merge 12 --merge --match-head-commit ${HEAD}`, '/elsewhere')).toEqual({ why })
  expect(look).not.toHaveBeenCalled()
  // What GitHub says first, like that the line has to name the newest commit, its agent hears, and else it is theirs.
  for (const first of [{ told: 'Ask for it with the newest commit.' }, { why: 'Pull request #12 is closed.' }]) {
    look.mockResolvedValueOnce(first)
    expect(await asked()).toEqual(first)
  }
  expect(check).not.toHaveBeenCalled()
  look.mockRejectedValueOnce(new Error('no answer'))
  expect(await asked()).toEqual({ why: 'Vecdo could not check it: no answer' })
})

const OURS = 'With Full access agents merge only what your own GitHub account opened in the repository itself.'
const failed = (name: string) => ({ name, state: 'failed' })
test.each<[string, Parameters<typeof asks>[0], string]>([
  ['somebody else opened', { look: { isOurs: false, isOwn: false } }, OURS],
  ['is of another repository after all', { look: { repo: 'me/bank' } }, 'only in the repositories of this project.'],
  ['is a draft', { now: { isDraft: true } }, 'It is a draft.'],
  ['conflicts', { now: { mergeable: 'CONFLICTING' } }, 'It conflicts with the branch'],
  ['failed a check', { now: { checks: [failed('test')] } }, 'These of its checks failed on GitHub: test.'],
  ['failed as a whole', { now: { rollup: 'FAILURE' } }, 'GitHub says that its checks did not pass.'],
  ['has a review that wants changes', { now: { changesAskedBy: ['ann'] } }, 'ann asked for changes in a review'],
  ['they keep', { keeps: { deploy: 'all' } }, `${LIVE.why} You keep`],
  ['goes where nobody knows what goes live', { look: { live: null }, keeps: { deploy: 'all' } }, 'Vecdo does not know'],
  [
    'takes data away',
    { files: [{}, { 'migrations/2.sql': 'DROP TABLE users;\n' }] },
    'migrations/2.sql changes a database, and Vecdo cannot tell that it only adds something',
  ],
  ['is of a task that they lead', { look: { isOwn: false }, other: { leads: 'you' } }, 'of “Cart”, which you lead'],
  [
    'is of a task that they ended',
    { look: { isOwn: false }, other: { stop: { at: 1 } } },
    'You ended the work in “Cart”',
  ],
])('one that %s stays theirs, before anybody is asked about it', async (_, how, why) => {
  const { asked, check } = asks(how)
  expect(await asked()).toEqual({ why: expect.stringContaining(why) })
  expect(check).not.toHaveBeenCalled()
})

test('one whose checks still run is asked for again later', async () => {
  const { asked, check } = asks({ now: { checks: [{ name: 'e2e', state: 'waiting' }] } })
  expect(await asked()).toEqual({ told: expect.stringContaining('e2e') })
  expect(await asked()).toEqual({ why: 'These have not ended yet: e2e.' })
  expect(check).not.toHaveBeenCalled()
})

test('with nothing that goes live, and with a database that only grows, what they keep of a deploy holds nothing', async () => {
  expect(await asks({ look: { live: { why: null } }, keeps: { deploy: 'all' } }).asked()).toEqual({ goes: true })
  const grows = { 'migrations/2.sql': 'CREATE TABLE carts (id int);\n' }
  expect(await asks({ files: [{}, grows] }).asked()).toEqual({ goes: true })
})

test('one that changes what its checks run goes too, and the check hears that its green says less then', async () => {
  const workspaces = (apps: string) => ({ 'pnpm-workspace.yaml': `packages:\n  - ${apps}\n` })
  const why = async (how: Parameters<typeof asks>[0]) => {
    const { asked, check } = asks(how)
    expect(await asked()).toEqual({ goes: true })
    return JSON.stringify(check.mock.calls[0]?.[3])
  }
  const said = 'It changes pnpm-workspace.yaml, which decides how it is checked or goes live'
  // Into the main branch and into another one, and also where nothing goes live with it.
  for (const live of [LIVE, null, { why: null }])
    expect(await why({ look: { live }, files: [workspaces('apps/*'), workspaces('sites/*')] })).toContain(said)
  expect(await why({ files: [workspaces('apps/*'), workspaces('apps/*')] })).not.toContain('decides how it is checked')
  expect(await why({ files: [{}, { '.github/workflows/ci.yml': 'on: push' }] })).toContain('.github/workflows/ci.yml')
})

test('that of another task goes when Vecdo Bot leads that, and what they wrote there is read too', async () => {
  const { asked, check } = asks({ look: { isOwn: false }, other: { leads: 'bot' } })
  expect(await asked()).toEqual({ goes: true })
  expect(check.mock.calls[0]?.[1]).toMatchObject({
    alsoIn: [
      { chatId: 'main', as: null },
      { chatId: 'cart', as: 'Cart' },
    ],
  })
})

test('of a repository that is none of the project GitHub is asked nothing, however the line names it', async () => {
  const { asked, look } = asks()
  for (const line of [
    `gh pr merge 12 --repo me/bank --merge --match-head-commit ${HEAD}`,
    `gh pr merge https://github.com/me/bank/pull/12 --merge --match-head-commit ${HEAD}`,
    // The address counts, and not what stands beside it.
    `gh pr merge https://github.com/me/bank/pull/12 --repo ${SHOP} --merge --match-head-commit ${HEAD}`,
  ])
    expect(await asked(line), line).toEqual({
      why: 'With Full access agents merge only in the repositories of this project.',
    })
  expect(look).not.toHaveBeenCalled()
  expect(await asked(`gh pr merge https://github.com/Me/Shop/pull/12 --merge --match-head-commit ${HEAD}`)).toEqual({
    goes: true,
  })
})

test('a repository that lies right in the folder of the project is one of it, and another one there is not', async () => {
  const folder = temporaryFolder()
  mkdirSync(join(folder, 'deep'))
  knows(join(folder, 'backend'), 'https://github.com/me/shop_backend.git')
  knows(join(folder, 'deep', 'bank'), 'https://github.com/me/bank.git')
  const of = (repo: string) =>
    asks({ project: { path: folder }, look: { repo } }).asked(LINE.replace(`--repo ${SHOP}`, `--repo ${repo}`))
  expect(await of('me/shop_backend')).toEqual({ goes: true })
  for (const repo of ['me/bank', SHOP])
    expect(await of(repo)).toEqual({ why: 'With Full access agents merge only in the repositories of this project.' })
})

test('their no counts more, whoever reads it, and so does what comes while it is checked', async () => {
  for (const says of ['no', 'unsure'] as const) {
    const { asked } = asks({ said: { says, why: 'You want to look at it first.' } })
    expect(await asked()).toEqual({ why: expect.stringContaining('You want to look at it first.') })
  }
  const no = 'You said no to this merge before, and wrote nothing in its chat since.'
  const before = asks()
  before.bars.mockReturnValue(no)
  expect(await before.asked()).toEqual({ why: no })
  expect(before.check).not.toHaveBeenCalled()
  const meanwhile = asks()
  meanwhile.bars.mockReturnValueOnce(null).mockReturnValueOnce(no)
  expect(await meanwhile.asked()).toEqual({ why: no })
  const changed = asks()
  changed.still.mockResolvedValueOnce('test failed on GitHub meanwhile.')
  expect(await changed.asked()).toEqual({ why: 'test failed on GitHub meanwhile.' })
  // What lets agents do more is no matter of one project.
  const wider = asks()
  wider.widens.mockResolvedValueOnce('It changes what agents may do (.husky/pre-push).')
  expect(await wider.asked()).toEqual({ why: 'It changes what agents may do (.husky/pre-push).' })
  expect(wider.check).not.toHaveBeenCalled()
})

// The same in a whole engine, with a pretended GitHub (fakes/gh.mjs).

/** A task of a project with Full access, whose user is not asked and gave full permission. */
async function open(options: Parameters<typeof shop>[0] = {}) {
  const world = await shop({ settings: { review: true, fullPermission: true }, ...options })
  await world.client().request('project.access', { id: world.project.id, access: 'full' })
  return {
    ...world,
    went: async () =>
      (await logOf(world, world.own.id)).flatMap(({ detail, by }) =>
        detail?.includes(' merge ') ? [[by, detail]] : [],
      ),
    yes: (times = 1) => world.plan.checks.push(...Array.from({ length: times }, () => says('yes'))),
  }
}

test('where they gave Full access, the engine lets a merge go on that its own rule leaves to the user', async () => {
  const world = await open()
  const { github, does, whole, merged, checks, went, yes } = world
  // Who hears of a push there, Vecdo cannot tell.
  github({ hooks: 1 })
  // Its agent is told first to say all of it, so that what goes is exactly what was looked at.
  expect(await does(`run ${MERGE}`)).toContain(whole())
  yes()
  expect(await does(`run ${whole()}`)).toContain(`${RAN}: ${whole()}`)
  expect(await went()).toEqual([['fullAccess', whole()]])
  expect(await leftRows(world)).toEqual([])
  // The line does it, and the engine merged nothing itself.
  expect(merged()).toEqual([])
  // The check hears what lets it go and what goes live with it, and sees what the user wrote.
  const [check, ...others] = checks()
  expect(others).toEqual([])
  expect(check?.text).toContain(
    'The owner handed this kind of command over in this project: They gave this project Full',
  )
  expect(check?.text).toContain('It is the pull request of this task itself.')
  expect(check?.text).toContain('a webhook tells another server')
  expect(check?.text).toContain('Build the shop and push it while I sleep.')
  expect(check?.text).not.toMatch(/only words that/i)
})

test('so does another pull request of theirs there, whichever task asks for it, also one into another branch', async () => {
  const { github, path, does, went, checks, yes, repository } = await open()
  git(repository, 'branch', 'dev')
  const head = git(path, 'rev-parse', 'HEAD')
  const beside: Plan = {
    ...{ number: 13, title: 'Cart', url: `https://${REPO}/pull/13`, state: 'OPEN', isDraft: false },
    ...{ author: { login: 'me' }, isCrossRepository: false, baseRefName: 'dev', headRefName: 'cart', headRefOid: head },
    ...{ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' },
  }
  github({ more: [beside] })
  yes()
  const line = `gh pr merge 13 --repo ${REPO} --merge --match-head-commit ${head}`
  expect(await does(`run ${line}`)).toContain(`${RAN}: ${line}`)
  expect(checks()[0]?.text).toContain('into dev, which is not the main branch')
  expect(checks()[0]?.text).toContain(
    'It is not the pull request of this task: it comes from the branch "cart", and the GitHub account of the owner opened it.',
  )
  expect(await went()).toEqual([['fullAccess', line]])
})

test('so do all that the task opened from branches of its own, from wherever its folder stands by then', async () => {
  const world = await open()
  const { client, project, does, github, went, checks, yes, path } = world
  // With Full access its own checks would run in the minimum guard, which does not start inside of another one.
  await client().request('checks.set', { projectId: project.id, checks: [] })
  const begins = (name: string) => () => git(path, 'switch', '--quiet', '-c', name, 'main')
  const pushes = (name: string) => () => [`run git push -u origin ${name}`]
  const { heads } = await opening(world).opensAll([
    { name: 'cart', begins: begins('cart'), lines: pushes('cart') },
    { name: 'orders', begins: begins('orders'), lines: pushes('orders'), number: 14 },
    { name: 'sizes', begins: begins('sizes'), lines: pushes('HEAD'), number: 15 },
  ])
  github({ hooks: 1 })
  yes(3)
  const lines = heads.map(
    (head, index) => `gh pr merge ${13 + index} --repo ${REPO} --merge --match-head-commit ${head}`,
  )
  const said = await does(...lines.map((line) => `run ${line}`))
  for (const line of lines) expect(said).toContain(`${RAN}: ${line}`)
  expect(await went()).toEqual(lines.map((line) => ['fullAccess', line]))
  expect(
    checks().map(({ text }) => /It is a pull request of this task itself, from its branch "(\w+)"/.exec(text)?.[1]),
  ).toEqual(['cart', 'orders', 'sizes'])
})

test('one that they said no to stays as it is, also once they gave Full access, until they write there', async () => {
  const world = await open({ settings: { review: true } })
  const { client, project, github, does, whole, own, tell, went, checks, yes } = world
  const access = (to: 'full' | 'guarded') => client().request('project.access', { id: project.id, access: to })
  await access('guarded')
  github({ hooks: 1 })
  expect(await does(`run ${whole()}`)).toContain(SET_ASIDE)
  await decide(world, await rowOf(world, whole()), PERMISSION.no)
  await access('full')
  yes(2)
  // A turn that they did not begin.
  await tell('Go on', tool('message_task', { task: 'Shop', message: together(`run ${whole()}`) }))
  expect(await afterTurns(world, own.id, 2)).not.toContain(RAN)
  expect([await went(), checks()]).toEqual([[], []])
  expect(await does(`run ${whole()}`)).toContain(`${RAN}: ${whole()}`)
})
