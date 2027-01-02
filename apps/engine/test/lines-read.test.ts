import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { type AccountInfo, type Decision, PERMISSION, type Turn } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { refusedByBot } from '../src/aside.ts'
import { fateOf } from '../src/full-permission.ts'
import { FOUND } from '../src/line-asks.ts'
import { DOES } from '../src/line-reader-words.ts'
import { asRead, LinesRead, type LineToLookAt, languageOf, startsIn } from '../src/lines-read.ts'
import { type Concern, concernsOf, MERGE_PULL, UNREADABLE } from '../src/policy.ts'
import { FOUND_NOTHING } from '../src/reader-says.ts'
import type { Dialect } from '../src/shell.ts'
import { Store } from '../src/store.ts'
import { temporaryFolder } from './helpers.ts'

// The parts between the gate of permissions and those who read a line (lines-read.ts), with a database and models of the
// test. What a chat makes of it is in lines-read-asks.test.ts and lines-read-full.test.ts. No line here is ever run.

// The lines are of sh, and their folders of macOS and Linux.
const posix = test.skipIf(process.platform === 'win32')

/** A task whose agent works with a login of Claude. `left`: what that has left, in percent. */
function world({ kind = 'login', left = 80 }: { kind?: 'login' | 'key'; left?: number } = {}) {
  const store = new Store(join(temporaryFolder(), 'vecdo.db'))
  onTestFinished(() => store.close())
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'go.sh'), 'print 1\n')
  writeFileSync(join(folder, 'go.ps1'), 'Get-ChildItem\n')
  const projectId = randomUUID()
  const place = { path: join(folder, 'project'), git: true, branch: 'main' }
  store.addProject({ id: projectId, name: 'shop', ...place } as never)
  const model = (id: string) => ({ id, name: id, isDefault: false, efforts: ['low'], defaultEffort: null })
  /** Another account: `has` percent are left of it. */
  const add = (label: string, { has = 80, family = 'claude', isKey = false, signedIn = true } = {}) => {
    const its = { id: randomUUID(), family, label, home: join(folder, label) }
    const { id } = store.addAccount({ ...its, ...(isKey ? { budget: 50 } : {}) } as never)
    const limits = [
      { period: 'week', model: null, usedPercent: 100 - has, resetsAt: Date.now() + 9e8, minutes: 10_080 },
    ]
    store.saveAccountInfo(id, {
      ...{ signedIn, email: null, plan: 'Max', limitsAt: Date.now(), limits },
      models: [model('sonnet'), model('opus')],
    } as unknown as AccountInfo)
    return id
  }
  const accountId = add('Saya', { has: left, isKey: kind === 'key' })
  const tick = (logins: string[], keep = 0) =>
    store.changeSettings({ vecdoBot: { ...store.getSettings().vecdoBot, logins, keep } })
  const id = randomUUID()
  store.addWorkspace({
    ...{ id, projectId, name: 'Shop', branch: `vecdo/${id}`, path: folder, base: null, copy: false },
    leadChatId: null,
  } as never)
  const chatId = store.createChat({ id: randomUUID(), workspaceId: id, title: 'Shop' }).id
  const turn = store.startTurn({ id: randomUUID(), chatId, accountId, model: 'opus', text: 'Go' } as never) as Turn
  const asked: { account: string; model: string; text: string }[] = []
  const says = { answer: JSON.stringify({ does: [], sure: true, words: '', what: '' }) }
  const adapter = { readers: () => ['sonnet', 'opus'] } as unknown as AgentAdapter
  const lines = new LinesRead({
    ...{ store, adapters: { claude: adapter } as never, style: () => 'Always answer in Burmese' },
    checker: {
      async reads({ account, model }, { text }) {
        asked.push({ account: account.id, model, text })
        return says.answer
      },
    },
  })
  /** Looks at a line as `Decisions.permit` does in a chat that asks about each script that Vecdo cannot read. */
  const look = async (line: string, more: Partial<LineToLookAt> = {}) => {
    const { dialect = 'sh' } = more
    const found = concernsOf(line, folder, folder, 0, true, dialect).filter(({ told, own }) => !told && !own)
    const read = await lines.look(turn, {
      ...{ line, workspace: folder, dialect, open: found, finds: found.length > 0, held: true, full: false },
      ...more,
    })
    if (read === 'over') throw new Error('Its turn was over')
    return read
  }
  return { store, folder, accountId, chatId, turn, asked, says, adapter, lines, look, add, tick }
}
const READ = 'S=sh; $S go.sh'

posix(
  'a line is read by both models of the login with which its agent works, in the language of the user',
  async () => {
    const { lines, turn, accountId, asked, look } = world()
    // Nothing is known of an agent that has not begun.
    expect(await look(READ)).toBeNull()
    lines.starts(turn.id, accountId)
    const read = await look(READ)
    expect([...(read?.passes.values() ?? [])]).toEqual(['read'])
    expect(read).toMatchObject({ told: null, finds: [], says: null })
    expect(asked.map(({ model }) => model).toSorted()).toEqual(['opus', 'sonnet'])
    for (const { text } of asked) expect(text).toContain('print 1')
    // Once its turn is over nobody waits for anything of it.
    lines.ends(turn.id)
    expect(await look(READ)).toBeNull()
    expect(asked.length).toBe(2)
  },
)

posix('nobody reads with a key, a login that has nothing left, or a CLI without readers', async () => {
  for (const without of [
    () => world({ kind: 'key' }),
    () => world({ left: 0 }),
    () => {
      const made = world()
      made.adapter.readers = () => null
      return made
    },
  ]) {
    const { lines, turn, accountId, asked, look } = without()
    lines.starts(turn.id, accountId)
    const read = await look(READ)
    expect([read?.passes.size ?? 0, asked]).toEqual([0, []])
  }
})

posix(
  'for a task of Vecdo Bot nobody reads with a login that they did not tick, or below what they keep of it',
  async () => {
    for (const [ticks, keep, reads] of [
      [true, 30, false],
      [true, 10, true],
      [false, 10, false],
    ] as const) {
      const { store, lines, turn, accountId, asked, look, tick } = world({ left: 20 })
      tick(ticks ? [accountId] : [], keep)
      store.ledByBot = () => true
      lines.starts(turn.id, accountId)
      const read = await look(READ)
      expect([keep, read?.passes.size ?? 0, asked.length]).toEqual([keep, reads ? 1 : 0, reads ? 2 : 0])
      // For the user themselves it is read with all that is left.
      store.ledByBot = () => false
      expect((await look(READ))?.passes.size).toBe(1)
    }
  },
)

posix(
  'where the account of its agent may not read, a login does that the user ticked for Vecdo Bot, with the most left',
  async () => {
    for (const [its, led] of [
      [{ kind: 'key' }, true],
      [{ kind: 'key' }, false],
      [{ left: 0 }, true],
      [{ left: 0 }, false],
    ] as const) {
      const { store, lines, turn, accountId, asked, look, add, tick } = world(its)
      const [few, most] = [add('few', { has: 40 }), add('most', { has: 70 })]
      tick([few, most], 30)
      store.ledByBot = () => led
      lines.starts(turn.id, accountId)
      expect((await look(READ))?.passes.size).toBe(1)
      expect(asked.map(({ account, model }) => [account, model]).toSorted()).toEqual([
        [most, 'opus'],
        [most, 'sonnet'],
      ])
    }
    // The own one comes first wherever it may read.
    const { lines, turn, accountId, asked, look, add, tick } = world({ left: 10 })
    tick([add('more', { has: 90 })])
    lines.starts(turn.id, accountId)
    expect((await look(READ))?.passes.size).toBe(1)
    expect(asked.map(({ account }) => account)).toEqual([accountId, accountId])
  },
)

posix('none that they did not tick, paused or keep for themselves, no key and none of another company', async () => {
  type World = ReturnType<typeof world>
  for (const without of [
    ({ add }: World) => void add('not ticked'),
    ({ add, tick, store }: World) => {
      const id = add('paused')
      tick([id])
      store.pauseAccount(id, { from: Date.now() - 1000, until: null })
    },
    ({ add, tick }: World) => tick([add('kept', { has: 20 })], 30),
    ({ add, tick }: World) => tick([add('used up', { has: 0 })]),
    ({ add, tick }: World) => tick([add('signed out', { signedIn: false })]),
    ({ add, store }: World) =>
      store.changeSettings({ vecdoBot: { ...store.getSettings().vecdoBot, keys: [add('key', { isKey: true })] } }),
    ({ add, tick }: World) => tick([add('codex', { family: 'codex' })]),
  ]) {
    for (const led of [true, false]) {
      const made = world({ kind: 'key' })
      without(made)
      made.store.ledByBot = () => led
      made.lines.starts(made.turn.id, made.accountId)
      const read = await made.look(READ)
      expect([read?.passes.size ?? 0, made.asked]).toEqual([0, []])
    }
  }
})

posix('who goes on with another login in the same turn is read for with that one', async () => {
  const { lines, turn, accountId, asked, look, add } = world()
  const other = add('key', { isKey: true })
  lines.starts(turn.id, other)
  expect([await look(READ), asked]).toEqual([null, []])
  lines.starts(turn.id, accountId)
  expect((await look(READ))?.passes.size).toBe(1)
})

test('of PowerShell and cmd nothing counts as shown whole: its agent writes it plainly, and then somebody decides', async () => {
  const of: [Dialect, string][] = [
    ['powershell', '. ./go.ps1; & $next'],
    ['cmd', 'powershell -Command "& $next"'],
  ]
  for (const [dialect, line] of of) {
    const { lines, turn, accountId, asked, says, look } = world()
    lines.starts(turn.id, accountId)
    const open: Concern[] = [{ category: 'data', title: UNREADABLE, unread: true, rule: line }]
    const first = await look(line, { dialect, open })
    expect(first?.told).toContain('Vecdo does not follow all that PowerShell or cmd starts there')
    expect(first?.told).toContain('each command in a line of its own')
    expect([first?.passes.size, asked.length]).toEqual([0, 0])
    // Sent once more it is a card, with what they made of it.
    says.answer = JSON.stringify({ does: ['unseen'], sure: true, words: '$next', what: 'It starts what $next is.' })
    const second = await look(line, { dialect, open })
    expect(second).toMatchObject({
      told: null,
      finds: [],
      says: 'An AI that read it says: “It starts what $next is.”',
    })
    expect([second?.passes.size, asked.length]).toEqual([0, 2])
  }
})

posix('what the policy finds itself passes by no reader, and what they find is asked in its place', async () => {
  const { lines, turn, accountId, says, look, chatId, store } = world()
  lines.starts(turn.id, accountId)
  expect(await look('gh pr merge 3')).toBeNull()
  says.answer = JSON.stringify({
    does: ['money'],
    sure: true,
    words: 'pay',
    what: 'It pays with hunter2 for the shop.',
  })
  store.hides = (chat, text) => (chat === chatId ? text.split('hunter2').join('🔑 shop') : text)
  const read = await look(READ)
  expect(read).toMatchObject({
    ...{ told: null, once: true, says: 'An AI that read it says: “It pays with 🔑 shop for the shop.”' },
    finds: [{ title: 'Pay, or move money?', category: 'secret' }],
  })
  expect(read?.passes.size).toBe(0)
  // With full permission the one table says what becomes of it, by its own kind.
  expect((await look(READ, { full: true }))?.finds).toMatchObject([{ category: 'spend' }])
})

posix('a no of Vecdo Bot is one to exactly this line, and what it only left to the user is none', async () => {
  const { store, lines, turn, accountId, look } = world()
  lines.starts(turn.id, accountId)
  const refused = { category: 'data', title: UNREADABLE, detail: READ, also: [], answer: PERMISSION.no, byBot: true }
  const decided = (more = {}) => {
    store.listDecisions = () => [{ ...refused, ...more } as unknown as Decision]
  }
  decided()
  const read = await look(READ)
  expect([read?.passes.size, read?.says]).toEqual([0, FOUND_NOTHING])
  expect((await look('T=sh; $T go.sh'))?.passes.size).toBe(1)
  // Set aside for them, left out, or to be done in another way first: that is written down as a no, and nobody said one.
  for (const more of [{ aside: { state: 'open' } }, { aside: { state: 'left' } }, { bot: { way: 'plain' } }]) {
    decided(more)
    expect([more, (await look(READ))?.passes.size]).toEqual([more, 1])
  }
  // But where its no stands on their list, or was left out, because its task had wanted too much by then, it said one.
  const left = `${refusedByBot('It is another shop.')} The task wanted too much.`
  for (const state of ['open', 'left']) {
    decided({ aside: { state }, bot: { left } })
    expect([state, (await look(READ))?.passes.size]).toEqual([state, 0])
  }
})

// On each computer, as where a guard gives an agent one.
process.env.TMPDIR ??= tmpdir()

posix('what Vecdo cannot tell of deleting they tell, and no more once the user refused such a question', async () => {
  const line = 'N=$(basename "$PWD"); rm -rf "$TMPDIR/$N"'
  const { store, folder, lines, turn, accountId, says, asked, look } = world()
  lines.starts(turn.id, accountId)
  const open = concernsOf(line, folder, folder, 0, 'full')
  expect(open).toMatchObject([{ title: 'Delete files?', untold: true }])
  const at = { open, held: false, full: true }
  const read = await look(line, at)
  expect([...(read?.passes.values() ?? [])]).toEqual(['read'])
  expect(asked.length).toBe(2)
  // What both find stands in its place, with why.
  says.answer = JSON.stringify({ does: ['files'], sure: true, words: 'rm', what: 'It deletes a folder of photos.' })
  const found = await look(`${line}; ls`, { ...at, open: concernsOf(`${line}; ls`, folder, folder, 0, 'full') })
  expect(found?.passes.size).toBe(0)
  expect(found).toMatchObject({
    says: 'An AI that read it says: “It deletes a folder of photos.”',
    finds: [{ title: FOUND.files.title }],
  })
  // What it names itself nobody takes away.
  const plain = 'rm -rf ~/Documents/a'
  says.answer = JSON.stringify({ does: [], sure: true, words: '', what: '' })
  expect((await look(plain, { ...at, open: concernsOf(plain, folder, folder, 0, 'full') }))?.passes.size ?? 0).toBe(0)
  // A no of theirs to one of these counts for all that is called so, until they write there.
  const no = { ...{ category: 'data', title: 'Delete files?', detail: 'rm a' }, also: [], answer: PERMISSION.no }
  store.listDecisions = () => [{ ...no, answeredAt: Date.now() + 1000 } as unknown as Decision]
  expect((await look(line, at))?.passes.size ?? 0).toBe(0)
})

posix('a line that became another one while it was read is decided without that', async () => {
  const { folder, lines, turn, accountId, look } = world()
  lines.starts(turn.id, accountId)
  const read = await look(READ)
  expect(read?.still()).toBe(true)
  writeFileSync(join(folder, 'go.sh'), 'print 2\n')
  expect(read?.still()).toBe(false)
  expect(await look(READ)).toBeNull()
})

test('with full permission each thing that they find is the user’s, by its own kind and with why', () => {
  const kinds = Object.keys(DOES).filter((does) => does !== 'unseen')
  expect(Object.keys(FOUND).toSorted()).toEqual(expect.arrayContaining(kinds))
  const { push, ...theirs } = FOUND
  // A task pushes its own branch then, whatever they want to be asked about first.
  expect(fateOf({ ...push, own: true }, true)).toMatchObject({ does: 'runs' })
  for (const { title, category, kind } of Object.values(theirs)) {
    const concern: Concern = { category, title, consequence: 'It does that.' }
    for (const held of [true, false])
      expect([title, fateOf(concern, held)]).toEqual([
        title,
        expect.objectContaining({ does: 'critical', kind, why: 'It does that.' }),
      ])
  }
  // Two questions with the same words would be one for whoever reads them.
  const titles = Object.values(FOUND).map(({ title }) => title)
  expect(new Set(titles).size).toBe(titles.length)
})

test('what they find stands in the place of a doubt alone, and beside all else', () => {
  const doubt: Concern = { category: 'data', title: UNREADABLE, unread: true }
  const merge: Concern = { category: 'push', title: MERGE_PULL }
  const own: Concern = { category: 'push', title: 'Push?', own: true }
  const pays: Concern = { category: 'spend', title: FOUND.money.title }
  const erases: Concern = { category: 'data', title: FOUND.erases.title }
  const read = { finds: [pays, erases], gone: [doubt], passes: new Map(), whole: true, same: 'abc'.repeat(21) }
  const of = (open: Concern[], stays: [Concern, string][] = [], more = {}) =>
    asRead([merge, doubt, own], { open, stays: new Map(stays), detail: 'go' }, { ...read, ...more }).concerns
  // An answer for longer to what is left is one to what the line runs now, and of what nobody is asked it changes nothing.
  const then = { ...merge, rule: `go, while what it runs stays the same (${'abc'.repeat(8)})` }
  expect(of([merge, doubt])).toEqual([then, own, pays, erases])
  expect(of([doubt])).toEqual([merge, own, pays, erases])
  // A doubt that does not go stays beside what they found, as where something was not shown.
  expect(of([merge, doubt], [], { gone: [], same: null })).toEqual([merge, doubt, own, pays, erases])
  // What the user keeps for themselves stays, however sure anybody is.
  expect(of([merge, doubt], [[doubt, 'You keep it.']])).toEqual([then, doubt, own, pays, erases])
})

test('once they read all of it, nobody is told any more to write it in plainer words', () => {
  const there: Concern = { category: 'deploy', title: 'Run this on another computer?', way: 'plain' }
  const doubt: Concern = { category: 'data', title: UNREADABLE, way: 'plain' }
  const copy: Concern = { category: 'deploy', title: 'Copy files to another computer?', way: 'alone' }
  const its = { open: [there, doubt, copy], stays: new Map(), detail: 'go' }
  const passes = new Map<Concern, 'read'>([[doubt, 'read']])
  const none = { finds: [], gone: [], passes, same: null }
  const { way: _, ...plain } = there
  const { way: __, ...known } = doubt
  const now = asRead(its.open, its, { ...none, whole: true })
  expect(now.concerns).toEqual([plain, known, copy])
  expect([...now.read]).toEqual([[known, 'read']])
  // Where they did not, the policy says what helps, as before.
  expect(asRead(its.open, its, { ...none, whole: false }).concerns).toEqual(its.open)
})

posix('the folder of a line is the one that it says itself, whole and written out', () => {
  const folder = temporaryFolder()
  const gap = join(folder, 'my shop')
  mkdirSync(gap)
  for (const line of [
    ...[`cd ${folder} && ls`, `cd ${folder}; ls`, `cd ${folder}\nls`, `  cd ${folder}  &&  ls`, `cd ${folder}`],
    ...[`cd "${folder}" && ls`, `cd '${folder}' && ls`],
  ])
    expect([line, startsIn(line, 'sh')]).toEqual([line, folder])
  for (const line of [`cd "${gap}" && ls`, `cd '${gap}' && ls`]) expect(startsIn(line, 'sh')).toBe(gap)
  expect(startsIn('cd ~/shop && ls', 'sh', folder)).toBeNull()
  mkdirSync(join(folder, 'shop'))
  expect(startsIn('cd ~/shop && ls', 'sh', folder)).toBe(join(folder, 'shop'))
  expect(startsIn(`cd ${homedir()} && ls`, 'sh')).toBe(homedir())
  for (const line of [
    // Another one each time, or nobody knows which.
    ...['ls', 'cd', 'cd shop && ls', 'cd .. && ls', 'cd - && ls', 'cd $SHOP && ls', `cd "$HOME" && ls`],
    ...[`cd ${folder}/* && ls`, `cd ${folder}/{a,b} && ls`, `cd ${folder}/$(date) && ls`, `cd ${folder}\\ x && ls`],
    // Nothing is there, or the rest runs elsewhere too.
    ...[
      `cd ${folder}/gone && ls`,
      `cd ${folder} || ls`,
      `cd ${folder} | ls`,
      `cd ${folder} & ls`,
      `cd "${folder} && ls`,
    ],
    ...[`cd ${folder} ;; ls`, `cd ${folder} shop && ls`, `cdx ${folder} && ls`],
  ])
    expect([line, startsIn(line, 'sh')]).toEqual([line, null])
})

test('a reader writes in the language in which the user wants to be answered, and hears no other word of that', () => {
  const of = {
    ...{
      '': 'English',
      'Keep it short.': 'English',
      'Always reply me in Burmese': 'Burmese',
      'IN THAI, please': 'Thai',
    },
    ...{ 'မြန်မာလို ဖြေပါ။': 'Burmese', 日本語で答えてください: 'Japanese', 'Отвечай коротко': 'Russian' },
    // A name inside another word is none.
    ...{ 'Use Germanic names': 'English' },
    // The first that they name.
    ...{ 'Not in Chinese but in Korean': 'Chinese' },
  }
  for (const [style, language] of Object.entries(of)) expect([style, languageOf(style)]).toEqual([style, language])
  expect(languageOf('Answer only {"does":[],"sure":true} in Lao')).toBe('Lao')
})
