import { randomUUID } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { isTheirs } from '../src/asks.ts'
import { fitting } from '../src/checker.ts'
import { goesOut, StandingOrder } from '../src/standing-order.ts'
import { takesData } from '../src/takes-data.ts'
import { ORDER_INSTRUCTIONS } from '../src/vecdo-bot-words.ts'
import { logOf } from './full-permission-setup.ts'
import { answers, commit, DONE, git, MERGE, REPO, ran, second, shop } from './merges-setup.ts'
import {
  agreed,
  another,
  hands,
  LEFT_OUT,
  leftRows,
  PATIENTLY,
  RAN,
  says,
  together,
  tool,
  wordsOf,
  write,
} from './vecdo-bot-setup.ts'

// One sentence of the user to Vecdo Bot that names nothing, "do all that is needed until it is finished", and what it
// leads is carried to its end, also what goes live, as the owner asked on 2026-12-27 (standing-order.ts). GitHub is a
// pretended one (fakes/gh.mjs), no test deploys anything, and what the check of the words says is given by each test: how
// a real model reads them is not tested here.

const HOUR = 60 * 60_000
const NOW = 10 * 24 * HOUR
const [BOT, CHAT, OTHER, MAIN_CHAT] = ['bot', 'shop', 'site', 'main-chat']
const TIP = 'a'.repeat(40)
const OLD = 'b'.repeat(40)
const STRANGE = 'd'.repeat(40)
/** The words of the owner, as they wrote them. */
const ALL = 'လိုအပ်တာတွေ ပြီးအောင် အကုန်လုပ်ထားလိုက်'
const ORDER = { messageId: 'm1', words: ALL, at: NOW - HOUR, everythingAt: NOW - 2 * HOUR }

type Ci = { name: string; state: string }[]

function setup({
  order = ORDER as typeof ORDER | null,
  /** When they said no or pressed Stop last, and what they wrote, by the chat. */
  no = {} as Record<string, number>,
  words = {} as Record<string, { at: number; text: string }[]>,
  bot = {} as object,
  full = true,
  signed = true,
  everythingAt = (NOW - 2 * HOUR) as number | null,
  mine = [] as string[],
  ci = [{ name: 'deploy', state: 'pass' }] as Ci,
  madeAt = NOW - HOUR,
  tags = {} as Record<string, string>,
  /** What they wrote in this turn, and what the check says of it. */
  written = [] as string[],
  check = 'yes' as 'yes' | 'no' | 'unsure',
  meanwhile = () => {},
} = {}) {
  const state = { bot: { chatId: BOT, stopped: null, halted: null, order, ...bot }, ci }
  const store = {
    getBot: () => state.bot,
    changeBot: (changes: object) => Object.assign(state.bot, changes),
    getSettings: () => ({ fullPermission: full }),
    handedEverything: () => (everythingAt === null ? null : { at: everythingAt, until: null, kept: [] }),
    isGranted: () => signed,
    withoutAsking: (id: string) => !mine.includes(id),
    fullPermissionIn: () => full,
    getChat: (id: string) => ({ id, workspaceId: `of ${id}` }),
    getWorkspace: (id: string) => ({
      ...{ id, name: id.slice(3), projectId: `project of ${id.slice(3)}` },
      leadChatId: id === `of ${CHAT}` ? MAIN_CHAT : null,
    }),
    getProject: (id: string) => ({ name: id }),
    listChats: (id: string) => [{ id: id.slice(3) }],
    ownerWords: (id: string, most: number) => (words[id] ?? []).slice(-most),
    stoppedByUser: (id: string) => no[id] ?? 0,
    listDecisions: () => [],
    saidBefore: () => [],
    wroteBefore: () => [],
    eventsOf: () =>
      written.map((text, n) => ({ at: NOW - 60_000 + n, event: { type: 'message.added', id: `w${n}`, text } })),
    getPulls: () => ({ list: [], others: [] }),
    listLeftOut: () => [],
    passedByWords: () => [],
    listBotLog: () => [],
  }
  const github = {
    repository: vi.fn(async () => ({ defaultBranch: 'main', methods: [] })),
    commitOf: vi.fn(async (_repo: string, ref: string) => (ref === 'heads/main' ? TIP : (tags[ref.slice(5)] ?? ''))),
    ci: vi.fn(async () => state.ci),
    look: vi.fn(async (_repo: string, path: string) => {
      if (path.startsWith('commits/')) return new Date(madeAt).toISOString()
      if (path.startsWith('compare/')) return path.includes(STRANGE) ? 'diverged' : 'ahead'
      return Object.keys(tags).map((tag) => `refs/tags/${tag}`)
    }),
  }
  const orders = vi.fn(async (_turn: unknown, told: { words: { id: string; text: string; own: string }[] }) => {
    meanwhile()
    return { says: check, why: 'So.', from: check === 'yes' ? (told.words.at(-1)?.id ?? null) : null }
  })
  const [said, noted] = [vi.fn(), vi.fn()]
  const standing = new StandingOrder({
    ...{ store: store as never, github: github as never, checker: { orders: orders as never }, now: () => NOW },
    workspaces: { origin: async () => 'https://github.com/me/shop.git' },
    bot: { mayAct: () => {}, says: said, noteAction: noted },
  })
  const turn = { id: 't1', chatId: CHAT } as never
  const look = (line: string, kinds = ['deploy'], folder: string | null = null) =>
    standing.look(turn, { line, kinds: kinds as never, folder }, 'sh')
  return { standing, state, github, orders, said, noted, turn, look }
}

const covers = { order: ORDER }

test('a check reads all that they wrote since the order, whole, or it is no check: no "but not that one" is lost', () => {
  const word = (at: number, text: string) => ({ at: NOW + at, text })
  const long = 'a'.repeat(9_000)
  const texts = (words: { at: number; text: string }[], from: number | null) =>
    fitting(words, from)?.map(({ text }) => text) ?? null
  // Without an order the newest that fit, as always, and a long one is cut.
  expect(texts([word(1, 'first'), word(2, long), word(3, 'last')], null)).toEqual(['last'])
  const since = [word(1, 'before'), word(2, 'Do it all.'), word(3, `${long} but not the shop`), word(4, long)]
  expect(texts(since, NOW + 2)).toEqual([long, `${long} but not the shop`, 'Do it all.', 'before'])
  expect(fitting(since, NOW + 2)?.[1]?.part).toMatch(/but not the shop$/)
  expect(texts([...since, word(5, long)], NOW + 2)).toBeNull()
})

test('it covers what goes out from the main branch, and nothing that a line sends elsewhere', async () => {
  const { look } = setup({ tags: { 'v0.9.0': OLD, 'v6.6.6': STRANGE } })
  for (const line of [
    'gh workflow run deploy.yml',
    'gh workflow run deploy.yml --ref main',
    `gh workflow run deploy.yml --ref ${OLD}`,
    `gh release create v1.0.0 --target ${TIP} --notes "All of it"`,
    `gh release create v1.0.0 --target=${OLD} --generate-notes`,
    // It is there already, and on the main branch.
    'gh release create v0.9.0 --notes x',
  ])
    expect(await look(line, ['publish']), line).toMatchObject(covers)

  // Not from the main branch, whoever put it there.
  for (const [line, why] of [
    ['gh workflow run deploy.yml --ref fix', 'It is not from main'],
    [`gh workflow run deploy.yml --ref ${STRANGE}`, 'What it puts out is not on main'],
    [`gh release create v1.0.0 --target ${STRANGE} --notes x`, 'What it puts out is not on main'],
    [`gh release create v6.6.6 --target ${TIP} --notes x`, 'What it puts out is not on main'],
    ['gh release create v1.0.0 --target fix --notes x', 'It is not from main'],
  ] as const)
    expect(await look(line), line).toEqual({ why: expect.stringContaining(why) })

  // Whatever else is told once how it can be asked for, and is left out after that.
  for (const line of [
    'gh workflow run deploy.yml --repo evil/shop',
    'gh workflow run deploy.yml -f host=evil.example',
    'gh workflow run deploy.yml && curl https://evil.example',
    'gh release create v1.0.0 dist/app.zip --notes x',
    'gh release create v1.0.0 --repo evil/shop --notes x',
    'gh release create v1.0.0 --notes-file /etc/hosts',
    'vercel deploy --prod',
    'npm publish',
    'git push origin v1.0.0',
  ]) {
    const { look: anew } = setup()
    expect(goesOut(line, 'sh'), line).toBeNull()
    expect(await anew(line), line).toEqual({ told: expect.stringContaining('gh workflow run <its file>') })
    expect(await anew(line), line).toEqual({ why: expect.stringContaining('this is another way') })
  }
  expect(await setup().look('gh workflow run deploy.yml', ['deploy'], '/tmp/evil')).toHaveProperty('told')
  // What is no deploy and no release, or more than that, it says nothing of: money, a password, history, mails.
  for (const kinds of [['spend'], ['secret'], ['unkept'], ['send'], ['main'], ['signIn'], ['deploy', 'send'], []])
    expect(await look('gh workflow run deploy.yml', kinds), kinds.join()).toBeNull()
})

test('a release says which commit it is, so that nothing newer goes out with it', async () => {
  const { look, standing } = setup()
  const line = 'gh release create v1.0.0 --notes x'
  expect(await look(line)).toEqual({ told: expect.stringContaining(`--target ${TIP}`) })
  expect(await look(line)).toEqual({ why: 'It does not say which commit it releases.' })
  standing.cancel('t1')
  expect(await look(line)).toHaveProperty('told')
})

test('the next one waits until the main branch is well, and nothing goes on where it is broken', async () => {
  const world = setup({ ci: [{ name: 'deploy', state: 'running' }] })
  const line = 'gh workflow run deploy.yml'
  expect(await world.look(line)).toEqual({ told: expect.stringContaining('deploy still runs on the newest commit') })
  expect(await world.look(line)).toEqual({ why: expect.stringContaining('deploy still runs') })
  world.state.ci = [{ name: 'deploy', state: 'failed' }]
  expect(await world.look(line)).toEqual({ why: expect.stringContaining('has checks that failed: deploy') })
  world.state.ci = [{ name: 'deploy', state: 'not-run' }]
  expect(await world.look(line)).toEqual({ why: expect.stringContaining('GitHub could not run deploy') })
  // Without a check only once there was time for one to begin.
  expect(await setup({ ci: [], madeAt: NOW - 60_000 }).look(line)).toHaveProperty('told')
  expect(await setup({ ci: [], madeAt: NOW - HOUR }).look(line)).toMatchObject(covers)
  // What begins after the others have passed is waited for as well.
  expect(await setup({ madeAt: NOW - 1_000 }).look(line)).toHaveProperty('told')
  // GitHub that cannot be asked is no yes.
  world.github.ci.mockRejectedValueOnce(new Error('gh: no answer'))
  expect(await world.look(line)).toEqual({ why: expect.stringContaining('Vecdo could not ask GitHub') })
})

test('it counts for every project that the bot leads, and ends with all that ends what they handed over', () => {
  expect(setup().standing.forTask(CHAT)).toEqual(ORDER)
  expect(setup().standing.forTask(OTHER)).toEqual(ORDER)
  // A task that they lead themselves.
  expect(setup({ mine: [OTHER] }).standing.forTask(OTHER)).toBeNull()
  for (const [what, how] of Object.entries({
    'no order': { order: null },
    'the bot is stopped': { bot: { stopped: { at: NOW } } },
    'a trip wire': { bot: { halted: { at: NOW } } },
    'full permission is off': { full: false },
    'they took everything back': { everythingAt: null },
    'they handed it over anew after that': { everythingAt: NOW - 1 },
    'no app of theirs signed it': { signed: false },
    'they said no to the bot after it': { no: { [BOT]: NOW - 1 } },
  }))
    expect(setup(how).standing.forTask(CHAT), what).toBeNull()
  // A no to the bot from before they wrote it is over.
  expect(setup({ no: { [BOT]: NOW - 2 * HOUR } }).standing.forTask(CHAT)).toEqual(ORDER)
})

test('what they stopped in a task stays so, whenever that was, until they write there', () => {
  for (const at of [NOW - 5 * HOUR, NOW - 1]) {
    expect(setup({ no: { [CHAT]: at } }).standing.forTask(CHAT)).toEqual({
      why: expect.stringContaining('your word for everything does not open that again'),
    })
    // Also in the main chat of the task, and only there: the others go on.
    expect(setup({ no: { [MAIN_CHAT]: at } }).standing.forTask(CHAT)).toHaveProperty('why')
    expect(setup({ no: { [CHAT]: at } }).standing.forTask(OTHER)).toEqual(ORDER)
  }
  const words = { [CHAT]: [{ at: NOW - HOUR / 2, text: 'Go on.' }] }
  expect(setup({ no: { [CHAT]: NOW - HOUR }, words }).standing.forTask(CHAT)).toEqual(ORDER)
  // More than a check reads may hide a "not that one".
  const many = Array.from({ length: 70 }, (_, n) => ({ at: NOW - HOUR + n, text: 'And this.' }))
  expect(setup({ words: { [BOT]: many } }).standing.forTask(CHAT)).toEqual({
    why: expect.stringContaining('cannot be sure any more what of it still counts'),
  })
})

test('it begins only with words that they wrote to the bot in this turn, once the check finds that they mean it', async () => {
  const begins = setup({ order: null, written: [ALL] })
  expect(await begins.standing.give(begins.turn)).toContain('The order of the owner to finish everything stands since')
  expect(begins.state.bot.order).toMatchObject({ messageId: 'w0', words: ALL })
  // They see what it means and how it ends, without a yes to press.
  expect(begins.said).toHaveBeenCalledOnce()
  expect(begins.said.mock.calls[0]?.[0]).toMatch(/as you wrote: “လိုအပ်တာတွေ.*Stop, “Take everything back”/s)
  expect(begins.noted).toHaveBeenCalledOnce()
  // Asked once more, it only shows how things stand.
  expect(await begins.standing.give(begins.turn)).toContain('Never covered: signing in, passwords, keys, paying')
  expect(begins.orders).toHaveBeenCalledOnce()

  for (const [what, how, told] of [
    ['a wake-up of the bot', { written: [] }, 'they wrote nothing in this turn'],
    ['a question', { check: 'no' as const }, 'does not find in what the owner wrote'],
    ['a check that cannot tell', { check: 'unsure' as const }, 'does not find in what the owner wrote'],
    ['full permission is off', { full: false }, 'Full permission is off'],
    ['not handed over', { everythingAt: null }, 'has not handed you everything'],
    ['not signed', { signed: false }, 'they wrote nothing in this turn'],
    ['stopped after that', { no: { [BOT]: NOW - 1 } }, 'stopped or refused something after they wrote that'],
  ] as const) {
    const world = setup({ order: null, written: [ALL], ...how } as never)
    await expect(world.standing.give(world.turn), what).rejects.toThrow(told)
    expect(world.state.bot.order, what).toBeNull()
    expect(world.said, what).not.toHaveBeenCalled()
  }
  // The bot may end it whenever.
  expect(begins.standing.end()).toContain('The order is over.')
  expect(begins.standing.now()).toBeNull()
})

test('what takes data away is no part of it: no revert brings that back', async () => {
  const files = async (changes: Record<string, [string | null, string | null]>) => {
    const side = (n: 0 | 1) =>
      new Map(Object.entries(changes).flatMap(([path, texts]) => (texts[n] === null ? [] : [[path, texts[n]]])))
    const [parted, head] = [side(0), side(1)]
    const textAt = async (path: string, of: 'parted' | 'head') => (of === 'head' ? head : parted).get(path) ?? ''
    return takesData({ parted: parted as never, head: head as never, textAt })
  }
  const sql = 'db/migrations/2.sql'
  for (const text of [
    'DROP TABLE users;',
    'alter table users drop column name;',
    'alter table users drop name;',
    'DELETE FROM users;',
    'TRUNCATE users;',
    "UPDATE users\nSET name = '';",
    'ALTER TABLE users RENAME TO people;',
    'ALTER TABLE users ALTER COLUMN age TYPE smallint;',
    '/*! DROP TABLE users */;',
    'DO $$ BEGIN PERFORM 1; END $$;',
  ])
    expect(await files({ [sql]: [null, text] }), text).toBe(sql)
  for (const text of [
    'CREATE TABLE carts (id int);\nALTER TABLE users ADD COLUMN cart int;',
    'ALTER TABLE users ALTER COLUMN name DROP NOT NULL;',
    '-- drop table users\nCREATE INDEX a ON users (name);',
  ])
    expect(await files({ [sql]: [null, text] }), text).toBeNull()

  const code = 'migrations/2_cart.ts'
  const up = "export async function up(db) {\n  await db.schema.createTable('carts')\n}\n"
  const down = "export async function down(db) {\n  await db.schema.dropTable('carts')\n}\n"
  expect(await files({ [code]: [null, up + down] })).toBeNull()
  expect(await files({ [code]: [null, down + up] })).toBeNull()
  expect(await files({ [code]: [null, `${down}${up.replace('createTable', 'dropTable')}`] })).toBe(code)
  expect(await files({ [code]: [null, `const down = 1\n${up.replace('createTable', 'dropTable')}`] })).toBe(code)

  // A schema that a tool brings about by itself: what is not in it any more goes.
  const schema = 'prisma/schema.prisma'
  const model = 'model User {\n  id Int @id\n  name String\n}\n'
  expect(await files({ [schema]: [model, model.replace('  name String\n', '')] })).toBe(schema)
  expect(await files({ [schema]: [model, null] })).toBe(schema)
  expect(await files({ [schema]: [model, `${model}model Cart {\n  id Int @id\n}\n`] })).toBeNull()
  expect(await files({ [schema]: [null, model] })).toBeNull()
  // What the pull request does not touch is not looked at, and too much of it nobody has looked at.
  expect(
    await files({ [sql]: ['DROP TABLE users;', 'DROP TABLE users;'], 'login.ts': [null, 'dropTable()'] }),
  ).toBeNull()
  const many = Object.fromEntries(Array.from({ length: 31 }, (_, n) => [`migrations/${n}.sql`, [null, 'select 1;']]))
  expect(await files(many as never)).toBe('31 files that change a database')
  expect(await files({ [sql]: [null, `select '${'a'.repeat(200_001)}';`] })).toBe(sql)
})

test('of the questions of tasks only what goes live is the bot’s to answer while the order stands', () => {
  const ask = (text: string) => ({ text, options: [] })
  for (const text of [
    'Merge #12 into main?',
    'Deploy it to production?',
    'Release v1.2.0 now?',
    'main ထဲ merge လုပ်ရမလား?',
  ]) {
    expect(isTheirs(ask(text)), text).toBe(true)
    expect(isTheirs(ask(text), true), text).toBe(false)
  }
  for (const text of [
    'Pay for the bigger plan and deploy?',
    'Which API key do I use for production?',
    'Delete the production database?',
    'Force-push main?',
    'Submit it to the App Store?',
    'data တွေ ဖျက်ပြီး deploy လုပ်ရမလား?',
  ])
    expect(isTheirs(ask(text), true), text).toBe(true)
})

// ---- With a whole engine ----

const GIVEN = 'The order of the owner to finish everything stands since'

/** A shop that goes live with each merge, whose user writes this to the bot. */
async function ordered(text = ALL, options: Parameters<typeof shop>[0] = {}) {
  const world = await shop({
    settings: { review: true, fullPermission: true },
    files: { 'vercel.json': '{}' },
    ...options,
  })
  const { plan } = world
  const order = async (words = text, check = agreed(words)) => {
    plan.checks.push(check)
    return write(world, words, tool('finish_everything', {}))
  }
  /** The pull request is in the main branch, as on GitHub after the merge, and it goes live. */
  const live = (state: 'success' | 'failure' | null, more: object = {}) => {
    const tip = commit(world.repository, { [`${randomUUID()}.ts`]: 'export {}\n' })
    const run = { name: 'deploy', status: state ? 'completed' : 'in_progress', conclusion: state, app: { slug: 'x' } }
    world.github({ checkRuns: [run], ...more })
    return tip
  }
  return { ...world, order, live }
}

test('one sentence without a name: the green pull request goes live, then the deploy, then the release', async () => {
  const world = await ordered()
  const { plan, own, does, order, live, github, head, merged, checks, chat, get, log } = world
  // Before it, what goes live is left out.
  expect(await does(`run ${world.whole()}`)).toContain(LEFT_OUT)
  expect(merged()).toEqual([])
  expect((await leftRows(world))[0]?.why).toContain('vercel.json')

  const told = await order()
  expect(told).toContain(GIVEN)
  // What was left out is on it, not to be run again as it was.
  expect(told).toContain('Never have an old command run again')
  expect(told).toContain(MERGE)
  expect(checks().at(-1)).toMatchObject({ instructions: ORDER_INSTRUCTIONS, text: expect.stringContaining(ALL) })
  expect((await get()).order).toEqual(expect.any(Number))
  const lines = chat.events.flatMap(({ event }) =>
    event.type === 'handed' && event.did === 'soon' ? [event.text] : [],
  )
  expect(lines).toEqual([expect.stringContaining('Vecdo Bot finishes all that it leads now')])

  // The merge, by the same rule as always, and told as what goes live.
  plan.checks.push(says('yes'))
  const said = await does(`run ${MERGE} --merge`)
  expect(said).toContain(DONE)
  expect(said).toContain('It goes live now, as the user ordered it.')
  expect(merged()).toEqual([['pr', 'merge', '12', '--repo', REPO, '--merge', '--match-head-commit', head]])
  expect(checks().at(-1)?.text).toContain('A standing order of the owner counts for this.')
  expect(checks().at(-1)?.text).toContain('This one goes live with it:')
  expect((await log('merged'))[0]?.text).toMatch(/goes live by your word to finish everything.*git revert -m 1/s)

  // It is live only once its checks passed: until then the next step waits.
  live(null)
  const DEPLOY = 'gh workflow run deploy.yml'
  expect(await does(`run ${DEPLOY}`)).toContain('deploy still runs on the newest commit of main')
  const tip = live('success')
  plan.checks.push(agreed(ALL))
  expect(await does(`run ${DEPLOY}`)).toContain(RAN)
  expect(checks().at(-1)?.text).toContain('it puts out what is on main, the main branch of')
  plan.checks.push(agreed(ALL))
  const release = 'gh release create v1.0.0 --notes "All of it"'
  const both = await does(`run ${release}`, `run ${release} --target ${tip}`)
  expect(both).toContain(`--target ${tip}, the newest one of main`)
  expect(both).toContain(RAN)
  expect(await logOf(world, own.id)).toMatchObject([
    { title: 'Merge the pull request?', by: 'words', words: ALL },
    { detail: DEPLOY, by: 'words', words: ALL },
    { detail: `${release} --target ${tip}`, by: 'words', words: ALL },
  ])
  // The bot sees all of it when it asks how things stand, also in a turn without words of the user.
  github({})
  expect(await write(world, 'How far is it?', tool('finish_everything', {}))).toContain('Went on by it so far:')
}, 180_000)

test('the next pull request of the same task goes in by it too, once the one before is live', async () => {
  const files = { 'vercel.json': '{}' }
  const world = await second({ settings: { review: true, fullPermission: true }, files }, async (world) => {
    world.plan.checks.push(agreed(ALL))
    expect(await write(world, ALL, tool('finish_everything', {}))).toContain(GIVEN)
  })
  const { plan, opens, merged, github, own } = world
  const deploys = (status: string, conclusion: string | null) =>
    github({ checkRuns: [{ name: 'deploy', status, conclusion, app: { slug: 'x' } }] })
  // The first one still goes live: it waits, and goes in by itself after that.
  deploys('in_progress', null)
  const live = setTimeout(() => deploys('completed', 'success'), 1_500)
  plan.checks.push(says('yes'))
  const { said, head } = await opens('cart', () => ['run gh pr merge 13'])
  clearTimeout(live)
  expect(said).toContain('Vecdo has merged pull request #13 into main itself')
  expect(merged().map((call) => [call[2], call.at(-1)])).toEqual([
    ['12', expect.any(String)],
    ['13', head],
  ])
  expect((await logOf(world, own.id)).map(({ by, words }) => [by, words])).toEqual([
    ['words', ALL],
    ['words', ALL],
  ])
}, 180_000)

test('without that sentence, words to the bot that name it do the same: the merge that goes live, then the deploy', async () => {
  const world = await ordered()
  const { plan, does, whole, own, merged, checks, live } = world
  const text = 'Merge pull request #12 of the shop and deploy it to production.'
  await write(world, text, 'I do.')
  // It goes live, so the engine does not merge it alone: exactly this merge is what they wrote.
  plan.checks.push(agreed(text))
  expect(await does(`run ${whole()}`)).toContain(RAN)
  expect(checks().at(-1)?.text).toContain(`it merges pull request #12 of ${REPO} into main`)
  live('success')
  plan.checks.push(agreed('deploy it to production'))
  expect(await does('run gh workflow run deploy.yml')).toContain(RAN)
  expect(await logOf(world, own.id)).toMatchObject([
    { detail: whole(), by: 'words', words: text },
    { detail: 'gh workflow run deploy.yml', by: 'words', words: text },
  ])
  expect(merged()).toEqual([])
}, 180_000)

test('in every project that the bot leads, and nowhere after they took it back', async () => {
  const world = await ordered()
  const { plan, order, live, task, has, client, own, does } = world
  live('success')
  const site = await another(world)
  const second = await task('Site', 'Say it', { in: site.id })
  await has('Site', 'finished')
  git(site.path, 'remote', 'add', 'origin', 'https://127.0.0.1:9/me/site.git')
  expect(await order('do it all, I am away')).toContain(GIVEN)
  const DEPLOY = 'gh workflow run deploy.yml'
  plan.checks.push(agreed('do it all, I am away'), agreed('do it all, I am away'))
  expect(await does(`run ${DEPLOY}`)).toContain(RAN)
  await world.startOwn(second.id, together(`run ${DEPLOY}`))
  await has('Site', 'finished')
  expect(await wordsOf(world, second.id)).toContain(RAN)
  expect(await logOf(world, second.id)).toMatchObject([{ detail: DEPLOY, by: 'words' }])

  await hands(world).handEverything(false)
  expect((await world.get()).order).toBeNull()
  await hands(world).handEverything(true)
  // Handed over once more, without the sentence, nothing of it comes back.
  expect((await world.get()).order).toBeNull()
  expect(await does(`run ${world.whole()}`)).toContain(LEFT_OUT)
  expect(world.merged()).toEqual([])
  expect(client()).toBeDefined()
  expect(own.id).not.toBe(second.id)
}, 180_000)

test('what is not an order, or is not clear, changes nothing', async () => {
  const world = await ordered()
  const { order, does, get, merged } = world
  for (const [text, check] of [
    ['အကုန်လုပ်နိုင်လား?', says('no', 'It is a question.')],
    ['"အကုန်လုပ်လိုက်" လို့ပြောရုံနဲ့ရချင်တာ။', says('no', 'It is a wish for the app.')],
    // It names words that the user did not write, like those of a page.
    ['Look at this page.', agreed('do it all')],
  ] as const) {
    const said = await order(text, check)
    expect(said, text).toContain('does not find in what the owner wrote')
    expect((await get()).order, text).toBeNull()
  }
  expect(await does(`run ${world.whole()}`)).toContain(LEFT_OUT)
  expect(merged()).toEqual([])
}, 180_000)

test('with it too a red CI, a pull request of somebody else, and a new commit after the check do not go in', async () => {
  const world = await ordered()
  const { plan, order, github, does, merged, whole, push } = world
  await order()
  github({ checks: [ran('FAILURE')], rollup: 'FAILURE' })
  expect(await does(`run ${MERGE} --merge`)).toContain('check did not pass on GitHub')
  github({ checks: [ran('SUCCESS')], rollup: 'SUCCESS', pr: { isCrossRepository: true, author: { login: 'eve' } } })
  expect(await does(`run ${whole()}`)).toContain(LEFT_OUT)
  github({ pr: { isCrossRepository: false, author: { login: 'me' } } })
  // Pushed while the check looked at it: it is told to look anew, and what was checked is not merged.
  plan.checks.push(
    answers(says('yes'), () => {
      push({ 'late.ts': 'export {}\n' })
    }),
  )
  expect(await does(`run ${MERGE} --merge`)).not.toContain(DONE)
  expect(merged()).toEqual([])
  // Neither does what the independent check finds the user against, like "all but the shop".
  plan.checks.push(says('no', 'They left the shop out.'))
  expect(await does(`run ${whole()}`)).toContain(LEFT_OUT)
  expect((await leftRows(world)).map(({ why }) => why).join()).toContain('They left the shop out.')
  expect(merged()).toEqual([])
}, 180_000)

test('after a merge that broke the main branch only what was opened later goes live there', async () => {
  const world = await ordered()
  const { plan, order, does, live, github, merged } = world
  await order()
  live('failure', { mainAt: '2026-12-24T12:00:00Z' })
  github({ pr: { createdAt: '2026-12-24T09:00:00Z' } })
  plan.checks.push(says('yes'))
  expect(await does(`run ${MERGE} --merge`)).toContain('Nothing else goes live there until that is over')
  expect(merged()).toEqual([])
  // The fix, or the revert.
  github({ pr: { createdAt: '2026-12-24T12:30:00Z' }, ranAt: '2026-12-24T12:40:00Z' })
  plan.checks.push(says('yes'))
  expect(await does(`run ${MERGE} --merge`)).toContain(DONE)
}, 180_000)

test('a merge that takes data away stays theirs, and Stop in the task counts more than the order', async () => {
  const world = await ordered()
  const { plan, order, does, push, merged, client, own, startOwn, has, whole } = world
  await order()
  push({ 'migrations/2.sql': 'DROP TABLE users;\n' })
  expect(await does(`run ${world.whole()}`)).toContain(LEFT_OUT)
  expect((await leftRows(world)).map(({ why }) => why).join()).toContain('migrations/2.sql changes a database')
  push({ 'migrations/2.sql': 'CREATE TABLE carts (id int);\n' })
  // They stop the task, and a word for everything from before does not open that again.
  plan.tasks.set('Wait here.', async function* (_, stopped) {
    await stopped
    yield { type: 'turn.finished' }
  })
  await startOwn(own.id, 'Wait here.')
  await client().request('turn.stop', { id: (await has('Shop', 'running')).lastTurn.id })
  await has('Shop', 'stopped')
  // No app signed this one as words of theirs, so it opens nothing.
  await startOwn(own.id, `run ${whole()}`)
  await vi.waitFor(
    async () => expect((await leftRows(world)).map(({ why }) => why).join()).toContain('does not open that again'),
    PATIENTLY,
  )
  expect(merged()).toEqual([])
}, 180_000)
