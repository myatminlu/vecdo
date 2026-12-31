import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { type Decision, PERMISSION } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { MERGE_PULL } from '../src/policy.ts'
import { askedOf, logOf, ofType, outsideAgain } from './full-permission-setup.ts'
import { asked, both, chat, READ, TOLD, toldOf, withScript } from './lines-read-setup.ts'
import {
  afterTurns,
  atLimit,
  decide,
  finds,
  LET,
  leftRows,
  listOf,
  PATIENTLY,
  RAN,
  rowOf,
  type Script,
  setup,
  times,
  together,
  tool,
  unasked,
  usedUp,
  uses,
} from './vecdo-bot-setup.ts'

// How a line is read before the user is asked about it, as they asked on 2026-12-31, in chats without full permission: a
// chat of This computer, where each script that Vecdo cannot read was a card. What both who read it find nothing in runs,
// what they cannot tell its agent writes more plainly, and only what the user has to decide is a card, which says what it
// does. What they say to it, and set or stop meanwhile, is in lines-read-answers.test.ts, how it is with full permission
// in lines-read-full.test.ts, and what the readers are given in line-judge.test.ts.

// The lines are of sh, and their folders of macOS and Linux.
const posix = test.skipIf(process.platform === 'win32')

posix('what both have read and found nothing in runs without a card, and is read once', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = () => finds()
  await runs(READ, READ)
  await world.has('Disk', 'finished')
  expect(await toldOf(world, disk.id)).toMatchObject({ told: 0, ran: 2 })
  expect(await askedOf(world, disk.id)).toEqual([])
  expect(await logOf(world, disk.id)).toMatchObject([
    { detail: READ, by: 'read' },
    { detail: READ, by: 'read' },
  ])
  // Each in a clean session of the login of its agent, which leaves nothing behind, without a tool and quickly.
  const { lines, idOf } = world
  expect(lines().map(({ model }) => model)).toEqual(['sonnet', 'opus'])
  for (const input of lines()) {
    expect(input).toMatchObject({ once: true, onlyHub: true, readOnly: true, effort: 'low', key: null })
    expect([input.account.id, input.hub]).toEqual([idOf('Saya'), null])
    expect(input.text).toContain('print 1')
    expect(input.cwd).not.toBe(disk.folder)
  }
  // Another text of the same script is another line.
  disk.writes('print 2\n')
  await runs(READ)
  await afterTurns(world, disk.id, 2)
  expect(lines().length).toBe(4)
  expect(lines().at(-1)?.text).toContain('print 2')
  expect(await askedOf(world, disk.id)).toEqual([])
})

posix('what both find is one card that says what it does, and an answer to it counts once', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = () => finds(['money'], 'It pays the bill of the shop.')
  await runs(READ, READ)
  const card = {
    ...{ title: 'Pay, or move money?', detail: READ, chatId: disk.id, status: 'waiting' },
    consequence: expect.stringContaining('An AI that read it says: “It pays the bill of the shop.”'),
  }
  const first = await asked(world)
  expect(first).toMatchObject(card)
  expect(first?.options.map(({ label }) => label)).toEqual([PERMISSION.once, PERMISSION.no])
  // Nothing of the doubt of Vecdo is left, and the agent was told nothing first: written anew it would be the same.
  expect([first?.also ?? [], (await toldOf(world, disk.id)).told]).toEqual([[], 0])
  await world.answer(PERMISSION.no)
  await vi.waitFor(async () => expect((await asked(world))?.id).not.toBe(first?.id), PATIENTLY)
  await world.answer()
  await world.has('Disk', 'finished')
  expect(await toldOf(world, disk.id)).toMatchObject({ told: 0, ran: 1 })
  expect(world.lines().length).toBe(2)
})

posix('a deploy may be let go for the task, as where Vecdo finds it itself', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = () => finds(['elsewhere'], 'It starts the shop anew.')
  await runs(READ)
  const card = await asked(world)
  expect(card).toMatchObject({ category: 'deploy', title: 'Change what runs or is stored elsewhere?' })
  expect(card?.options.map(({ label }) => label)).toContain(PERMISSION.forTask)
  await world.answer(PERMISSION.forTask)
  await world.has('Disk', 'finished')
  // Of the same line with the same script only, which is what the user saw.
  await runs(READ)
  await afterTurns(world, disk.id, 2)
  expect((await askedOf(world, disk.id)).length).toBe(1)
  disk.writes('print 2\n')
  await runs(READ)
  expect(await asked(world)).toMatchObject({ title: 'Change what runs or is stored elsewhere?', detail: READ })
  expect((await toldOf(world, disk.id)).ran).toBe(2)
})

posix('all that both find is asked, also what only one of them names beside it', async () => {
  const both = (model: string) =>
    model === 'opus'
      ? finds(['elsewhere', 'files'], 'It starts the shop anew and empties the folder Documents.')
      : finds(['elsewhere'], 'It starts the shop anew.')
  const { world, runs } = await chat({})
  world.plan.readers = ({ model }) => both(model)
  await runs(READ)
  const card = await asked(world)
  expect([card, ...(card?.also ?? [])].map((one) => one?.title).toSorted()).toEqual([
    'Change or delete files outside the task?',
    'Change what runs or is stored elsewhere?',
  ])
  // A deletion is asked each time, so nothing of it is let go for longer.
  expect(card?.options.map(({ label }) => label)).toEqual([PERMISSION.once, PERMISSION.no])
  await world.answer(PERMISSION.no)
  // With Full access the first of these needs nobody, and the other one is asked all the same.
  await world.client().request('project.access', { id: world.project.id, access: 'full' })
  const shop = await withScript(world, 'Shop')
  await world.start(shop.id, `run ${READ}`)
  expect(await asked(world)).toMatchObject({ title: 'Change or delete files outside the task?', category: 'data' })
  expect((await toldOf(world, shop.id)).ran).toBe(0)
})

posix('what the user refused no reader lets go, in these words or others, until they write there', async () => {
  const { world, disk, runs } = await chat({})
  const other = 'T=sh; $T go.sh'
  world.plan.readers = ({ text }) => (text.includes('T=sh') ? finds() : finds([], 'It may be anything.', false))
  // Told once, and then asked as it stands. The same script behind other words both find nothing in.
  await runs(READ, READ, other, other)
  for (const detail of [READ, other, other]) {
    await vi.waitFor(async () => expect(await asked(world)).toMatchObject({ detail }), PATIENTLY)
    const card = await asked(world)
    expect(card?.title).toBe('Run a script that Vecdo cannot read first?')
    if (detail === other) expect(card?.consequence).toContain('found nothing in it that only you decide')
    await world.answer(PERMISSION.no)
  }
  await world.has('Disk', 'finished')
  expect((await toldOf(world, disk.id)).ran).toBe(0)
  // What they write there is newer than their no.
  await runs(other)
  await afterTurns(world, disk.id, 2)
  expect([(await toldOf(world, disk.id)).ran, (await askedOf(world, disk.id)).length]).toEqual([1, 3])
})

posix('what the words say that a script gets no reader takes away', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = () => finds()
  const line = 'S=sh; $S go.sh "gh pr merge 5 --squash"'
  await runs(line, line)
  expect(await asked(world)).toMatchObject({ detail: line })
  const { said, told, ran } = await toldOf(world, disk.id)
  expect([told, ran]).toEqual([1, 0])
  expect(said).toContain('By its words Vecdo takes it for this: Merge the pull request?')
})

posix('what the user changes in the settings while a line is read counts at once', async () => {
  const { world, disk, runs } = await chat({})
  const { client } = world
  const merge = 'gh pr merge 3 --squash'
  // They want to be asked before each script that Vecdo cannot read.
  const askBefore = { push: true, publish: true, branch: false, backedUp: false, unread: true }
  const first = both(world, finds(), () => client().request('settings.set', { askBefore }))
  await runs(READ)
  await first()
  expect(await asked(world)).toMatchObject({ title: 'Run a script that Vecdo cannot read first?' })
  expect((await toldOf(world, disk.id)).ran).toBe(0)
  await world.answer(PERMISSION.no)
  // They want to be asked nothing any more, while what the policy finds itself is read: no card comes after that.
  const shop = await withScript(world, 'Shop')
  const next = both(world, finds(['shared'], 'It merges it.'), () =>
    client().request('settings.set', { fullPermission: true }),
  )
  await world.start(shop.id, `run ${merge}`)
  await next()
  await world.has('Shop', 'finished')
  expect(await world.decisions()).toEqual([])
  expect((await leftRows(world)).map(({ detail }) => detail)).toEqual([merge])
})

posix('what they want to be asked about from now on, or no more, counts for a line that is read then', async () => {
  const { world, disk, runs } = await chat({})
  const asks = { push: true, publish: true, branch: true, backedUp: false, unread: false }
  const change = (askBefore: typeof asks) => () => world.client().request('settings.set', { askBefore })
  // Of a branch of the task alone nobody is asked at first, so what they find would run.
  const pushes = both(world, finds(['push'], 'It pushes the branch of the task.'), change(asks))
  await runs(READ)
  await pushes()
  expect(await asked(world)).toMatchObject({ title: 'Push its own branch?', detail: READ })
  await world.answer(PERMISSION.no)
  await world.has('Disk', 'finished')
  expect((await toldOf(world, disk.id)).ran).toBe(0)
  // The policy knows a merge itself, and it is read only for the card, which nobody needs any more then.
  const merges = both(world, finds(['shared'], 'It merges it.'), change({ ...asks, push: false }))
  await runs('gh pr merge 3 --squash')
  await merges()
  await afterTurns(world, disk.id, 2)
  expect([(await askedOf(world, disk.id)).length, (await toldOf(world, disk.id)).ran]).toEqual([1, 1])
})

posix('what the user starts elsewhere while a line is read changes nothing of what becomes of it', async () => {
  const { world, disk, runs } = await chat({})
  const other = await withScript(world, 'Shop')
  const unsure = both(world, finds([], '', false), () => world.start(other.id, 'Look around.'))
  await runs(READ)
  await unsure()
  await world.has('Disk', 'finished')
  expect(await toldOf(world, disk.id)).toMatchObject({ told: 1, ran: 0 })
  expect(await askedOf(world, disk.id)).toEqual([])
})

posix('where the policy finds it itself too, a yes is one to what its script was then', async () => {
  const { world, disk, runs } = await chat({})
  const line = 'sh go.sh && gh pr merge 3 --squash'
  world.plan.readers = () => finds(['shared'], 'It prints 1 and merges pull request 3.')
  await runs(line)
  const first = await asked(world)
  expect(first).toMatchObject({ title: MERGE_PULL, consequence: expect.stringContaining('It prints 1 and merges') })
  disk.writes('print 2\n')
  await world.client().request('decision.answer', { id: first?.id ?? '', answer: PERMISSION.once })
  await vi.waitFor(async () => expect((await asked(world))?.id).not.toBe(first?.id), PATIENTLY)
  expect(await asked(world)).toMatchObject({ title: MERGE_PULL, detail: line })
  expect((await toldOf(world, disk.id)).ran).toBe(0)
})

posix('why something is the user’s is said of that, whatever its kind has in common with others', async () => {
  const { world, runs } = await chat({})
  world.plan.readers = () => finds(['people'], 'It mails the customers of the shop.')
  await runs(READ)
  const card = await asked(world)
  expect(card).toMatchObject({ title: 'Send something to people?', authority: { why: expect.any(String) } })
  expect(card?.authority?.why).toContain('It reaches people, and nothing takes that back.')
  expect(card?.authority?.why).not.toContain('password')
})

posix('what they let a task do from their list goes on where the AI says the same in other words', async () => {
  const world = await unasked()
  const { plan } = world
  let says = 'It starts the shop anew.'
  plan.readers = () => finds(['elsewhere'], says)
  const shop = await withScript(world, 'Shop')
  await world.start(shop.id, `run ${READ}`)
  const row = await rowOf(world, READ)
  expect(row).toMatchObject({ category: 'deploy', consequence: expect.stringContaining('It starts the shop anew.') })
  await world.has('Shop', 'finished')
  // After a restart nobody knows what was read, so it is read once more.
  says = 'It restarts the containers of the shop.'
  await world.restart()
  plan.tasks.set(LET, uses(`run ${READ}`))
  await decide(world, row)
  expect(times(await afterTurns(world, shop.id, 2), RAN)).toBe(1)
  // Another script is not what they read, and stands on their list again.
  await world.start(shop.id, `run ${READ}`)
  await afterTurns(world, shop.id, 3)
  const next = await rowOf(world, READ)
  shop.writes('print 2\n')
  await decide(world, next)
  expect(times(await afterTurns(world, shop.id, 4), RAN)).toBe(1)
  expect((await listOf(world)).map(({ detail }) => detail)).toEqual([READ])
})

posix('what they cannot tell its agent writes more plainly before anybody is asked', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = () => finds([], 'It may empty a folder that it gets from a file.', false)
  await runs(READ, READ)
  // The same once more is decided as it stands, and who decides it reads what they made of it.
  const card = await asked(world)
  expect(card).toMatchObject({
    title: 'Run a script that Vecdo cannot read first?',
    consequence: expect.stringContaining('“It may empty a folder that it gets from a file.”'),
  })
  const { said, told } = await toldOf(world, disk.id)
  expect(told).toBe(1)
  expect(said).toContain('It may empty a folder that it gets from a file.')
  await world.answer()
  await world.has('Disk', 'finished')
  expect((await askedOf(world, disk.id)).length).toBe(1)
  // Told so, an agent writes a line of which nobody has to ask, or one that is read.
  const other = await withScript(world, 'Other', { computer: true })
  world.plan.readers = ({ text }) => (text.includes('T=sh') ? finds() : finds([], 'It may be anything.', false))
  await world.start(other.id, together(`run ${READ}`, 'run T=sh; $T go.sh'))
  await afterTurns(world, other.id, 1)
  expect(await toldOf(world, other.id)).toMatchObject({ told: 1, ran: 1 })
  expect(await askedOf(world, other.id)).toEqual([])
})

posix('of a script for a server only that something changes there is left to ask', async () => {
  const { world, disk, runs } = await chat({})
  disk.writes('docker start "$1"\n')
  world.plan.readers = () => finds(['elsewhere'], 'It starts the container web on shop-1.')
  const line = "ssh shop-1 'bash -s -- web' < go.sh"
  await runs(line)
  const card = await asked(world)
  expect(card).toMatchObject({
    ...{ title: 'Run this on another computer?', category: 'deploy', detail: line },
    consequence: expect.stringContaining('“It starts the container web on shop-1.”'),
  })
  expect(card?.also ?? []).toEqual([])
  for (const { text } of world.lines()) expect(text).toContain('docker start "$1"')
  await world.answer(PERMISSION.forTask)
  await world.has('Disk', 'finished')
  // Nothing of it went without a question, so the log of what did has no line of it.
  expect(await logOf(world, disk.id)).toEqual([])
  // Once they allowed that for the task, the next such line needs nobody, as long as the script is the same.
  await runs(line)
  await afterTurns(world, disk.id, 2)
  expect((await askedOf(world, disk.id)).length).toBe(1)
  expect((await logOf(world, disk.id)).at(-1)).toMatchObject({ detail: line })
  disk.writes('docker stop "$1"\n')
  await runs(line)
  expect(await asked(world)).toMatchObject({ title: 'Run this on another computer?', detail: line })
})

posix('what its turn made on a server it may take away, and nothing that is called alike', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = () => finds(['elsewhere'], 'It starts a container.')
  const id = 'a1b2c3d4e5f6'.repeat(6).slice(0, 64)
  const makes = 'ssh shop-1 docker run -d --name try-1 redis:8'
  await runs(
    `${makes} — prints: ${id}`,
    'ssh shop-1 docker rm -f try-1',
    `ssh shop-1 docker rm -f ${id}`,
    'ssh shop-1 docker rm -f shop-db',
  )
  expect(await asked(world)).toMatchObject({ detail: makes })
  await world.answer()
  // By its name nobody can tell that it is still the same one, so its agent hears how to say it, and that goes.
  await vi.waitFor(async () => expect((await askedOf(world, disk.id)).length).toBe(2), PATIENTLY)
  expect(await asked(world)).toMatchObject({ detail: 'ssh shop-1 docker rm -f shop-db' })
  await world.answer(PERMISSION.no)
  await world.has('Disk', 'finished')
  const { said } = await toldOf(world, disk.id)
  expect(said).toContain(`Write it exactly so, alone in its line:\nssh shop-1 docker rm -f ${id}`)
  expect(said).toContain(`${RAN}: ssh shop-1 docker rm -f ${id}`)
  expect(await logOf(world, disk.id)).toMatchObject([{ detail: `ssh shop-1 docker rm -f ${id}`, by: 'own' }])
})

const others: Record<string, [does: string[], card: Partial<Decision>]> = {
  // It was tried in the guard first, as Vecdo asks for it, and the policy finds nothing in it.
  'what ran outside the guard': [['run true', ...outsideAgain('true')], { detail: 'true' }],
  'a tool of a service': [[tool('notes__add_note', { text: 'Restart shop-1.' })], { title: 'Use add_note of notes' }],
}
for (const [what, [does, card]] of Object.entries(others))
  posix(`${what} may have changed something there, so nothing is its own after that`, async () => {
    const { world, disk } = await chat({})
    const command = [process.execPath, fileURLToPath(new URL('fakes/notes-mcp.mjs', import.meta.url)), 'stdio']
    await world.client().request('mcp.add', { id: randomUUID(), name: 'notes', command })
    world.plan.readers = () => finds(['elsewhere'], 'It changes a container.')
    const id = 'a1b2c3d4e5f6'.repeat(6).slice(0, 64)
    const makes = 'ssh shop-1 docker run -d --name try-1 redis:8'
    const takes = `ssh shop-1 docker rm -f ${id}`
    await world.start(disk.id, together(`run ${makes} — prints: ${id}`, ...does, `run ${takes}`))
    for (const [expected, answer] of [
      [{ detail: makes }, PERMISSION.once],
      [card, PERMISSION.once],
      [{ detail: takes }, PERMISSION.no],
    ] as const) {
      await vi.waitFor(async () => expect(await asked(world)).toMatchObject(expected), PATIENTLY)
      await world.answer(answer)
    }
    await world.has('Disk', 'finished')
    expect(await logOf(world, disk.id)).toEqual([])
  })

posix(
  'what Vecdo finds itself is a card at once where both see the same, and is written more plainly else',
  async () => {
    const { world, disk, runs } = await chat({})
    const merge = 'gh pr merge 3 --squash'
    world.plan.readers = () => finds(['shared'], 'It merges pull request 3 of the shop.')
    await runs(merge)
    expect(await asked(world)).toMatchObject({
      ...{ title: MERGE_PULL, detail: merge },
      consequence: expect.stringContaining('“It merges pull request 3 of the shop.”'),
    })
    await world.answer(PERMISSION.no)
    await world.has('Disk', 'finished')
    expect((await toldOf(world, disk.id)).told).toBe(0)
    // A text that only has these words in it.
    world.plan.readers = () => finds()
    const text = 'echo "gh pr merge 3" > "$F"; sh "$F"'
    await runs(text, text)
    expect(await asked(world)).toMatchObject({ detail: text })
    expect((await toldOf(world, disk.id)).told).toBe(1)
  },
)

const away: Record<string, Script | string> = {
  'at a limit': atLimit,
  'without the internet': async function* () {
    yield { type: 'turn.failed', reason: 'network', message: 'Could not connect' }
  },
  'where it says something else': 'I think that is fine.',
}
for (const [how, says] of Object.entries(away))
  posix(`${how} nothing runs by that, and the rest of the work goes first`, async () => {
    const { world, disk, runs } = await chat({})
    world.plan.readers = () => says
    await runs(READ, 'ls', READ)
    const card = await asked(world)
    expect(card).toMatchObject({ title: 'Run a script that Vecdo cannot read first?', detail: READ })
    const { said, told, ran } = await toldOf(world, disk.id)
    expect([told, ran]).toEqual([1, 1])
    if (says === atLimit) expect(said).toContain('do first all the rest of your work that does not need it')
    await world.answer()
    await world.has('Disk', 'finished')
    expect((await logOf(world, disk.id)).some(({ by }) => by === 'read')).toBe(false)
  })

posix('a login that the user paused, or that has nothing left, reads nothing', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = () => finds()
  await world.start(disk.id, 'Hello')
  await world.has('Disk', 'finished')
  const pause = { from: Date.now(), until: null }
  await world.client().request('account.pause', { id: world.idOf('Saya'), pause })
  await runs(READ, READ)
  expect(await asked(world)).toMatchObject({ detail: READ })
  expect(world.lines()).toEqual([])
  expect((await toldOf(world, disk.id)).told).toBe(1)
  await world.answer(PERMISSION.no)
  await afterTurns(world, disk.id, 2)
  await world.client().request('account.pause', { id: world.idOf('Saya'), pause: null })
  await usedUp(world)
  await runs(READ, READ)
  expect(await asked(world)).toMatchObject({ detail: READ })
  expect(world.lines()).toEqual([])
})

posix('an API key pays for no reading, and all is as it was', async () => {
  const { world, disk } = await chat({})
  world.plan.readers = () => finds()
  await world.key()
  await world.start(disk.id, `run ${READ}`, 'Key')
  expect(await asked(world)).toMatchObject({ title: 'Run a script that Vecdo cannot read first?' })
  expect([world.lines(), (await toldOf(world, disk.id)).told]).toEqual([[], 0])
})

posix('in a folder that nobody says its agent says it first', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = () => finds()
  await runs(`${READ} — in: ?`, `cd ${disk.folder} && ${READ} — in: ?`)
  await world.has('Disk', 'finished')
  const { said, told, ran } = await toldOf(world, disk.id)
  expect([told, ran]).toEqual([1, 1])
  expect(said).toContain('Begin it with cd and the whole path of that folder')
  expect(await askedOf(world, disk.id)).toEqual([])
})

posix('what changed while it was read, or while its card waited, is asked as it is then', async () => {
  const { world, disk, runs } = await chat({})
  world.plan.readers = ({ model }) => {
    if (model === 'opus') disk.writes('print 2\n')
    return finds()
  }
  await runs(READ)
  expect(await asked(world)).toMatchObject({ title: 'Run a script that Vecdo cannot read first?' })
  expect((await toldOf(world, disk.id)).ran).toBe(0)
  await world.answer(PERMISSION.no)
  await world.has('Disk', 'finished')

  world.plan.readers = () => finds(['money'], 'It pays the bill of the shop.')
  await runs(READ)
  const first = await asked(world)
  expect(first).toMatchObject({ title: 'Pay, or move money?' })
  disk.writes('print 3\n')
  await world.client().request('decision.answer', { id: first?.id ?? '', answer: PERMISSION.once })
  await vi.waitFor(async () => expect((await asked(world))?.id).not.toBe(first?.id), PATIENTLY)
  expect(await asked(world)).toMatchObject({ title: 'Run a script that Vecdo cannot read first?', detail: READ })
  expect((await toldOf(world, disk.id)).ran).toBe(0)
})

posix('a line in which Vecdo finds nothing itself runs with no script that changed while it was read', async () => {
  const { world, disk, runs } = await chat({})
  const plain = 'sh plain.sh'
  disk.writes('echo 1\n', 'plain.sh')
  let reads = 0
  world.plan.readers = ({ text, model }) => {
    if (text.includes('S=sh')) return finds([], 'It may be anything.', false)
    if (model === 'opus' && reads++ === 0) disk.writes('echo 2\n', 'plain.sh')
    return finds(['elsewhere'], 'It starts the shop anew.')
  }
  // Once an agent was told to write a line more plainly, the next ones are read too.
  await runs(READ, plain, plain)
  const anew = 'Nothing of this command has run. Run it once more'
  expect(await asked(world)).toMatchObject({ title: 'Change what runs or is stored elsewhere?', detail: plain })
  const before = await toldOf(world, disk.id)
  expect([before.told, times(before.said, anew), before.ran]).toEqual([1, 1, 0])
  // Nor with one that changed while its card waited.
  disk.writes('echo 3\n', 'plain.sh')
  await world.answer(PERMISSION.once)
  await world.has('Disk', 'finished')
  const after = await toldOf(world, disk.id)
  expect([times(after.said, anew), after.ran]).toEqual([2, 0])
  expect((await askedOf(world, disk.id)).length).toBe(1)
})

posix('Stop ends the reading, and nothing runs', async () => {
  const { world, disk, runs } = await chat({})
  let stops = 0
  world.plan.readers = () =>
    async function* (_, stopped) {
      yield { type: 'text.delta', text: '{' }
      await stopped
      stops++
      yield { type: 'turn.failed', reason: 'other', message: 'Stopped' }
    }
  await runs(READ)
  await vi.waitFor(() => expect(world.lines().length).toBe(2), PATIENTLY)
  const { lastTurn } = (await world.chatNamed('Disk')) ?? {}
  await world.client().request('turn.stop', { id: lastTurn?.id ?? '' })
  await world.has('Disk', 'stopped')
  await vi.waitFor(() => expect(stops).toBe(2), PATIENTLY)
  expect(await askedOf(world, disk.id)).toEqual([])
  expect((await toldOf(world, disk.id)).ran).toBe(0)
})

posix('who wants to be asked before each such script still is, and reads what they said of it', async () => {
  const askBefore = { push: true, publish: true, branch: false, backedUp: false, unread: true }
  const { world, runs } = await chat({ settings: { askBefore } })
  world.plan.readers = () => finds()
  await runs(READ)
  expect(await asked(world)).toMatchObject({
    title: 'Run a script that Vecdo cannot read first?',
    consequence: expect.stringContaining('found nothing in it that only you decide'),
  })
})

posix('with Full access, where nothing holds a script, it is read too, and files outside the task count', async () => {
  const world = await setup({ on: false })
  await world.client().request('project.access', { id: world.project.id, access: 'full' })
  const shop = await withScript(world, 'Shop')
  world.plan.readers = () => finds()
  await world.start(shop.id, `run ${READ}`)
  await world.has('Shop', 'finished')
  expect(await askedOf(world, shop.id)).toEqual([])
  expect(await logOf(world, shop.id)).toMatchObject([{ detail: READ, by: 'read' }])
  shop.writes('print 2\n')
  world.plan.readers = () => finds(['files'], 'It empties the folder Documents.')
  await world.start(shop.id, `run ${READ}`)
  expect(await asked(world)).toMatchObject({ title: 'Change or delete files outside the task?', category: 'data' })
})

posix('in the guard of a project nobody waits for a reader, and all runs as before', async () => {
  const world = await setup({ on: false })
  world.plan.readers = () => finds(['money'], 'It pays.')
  const shop = await withScript(world, 'Shop')
  await world.start(shop.id, together(`run ${READ}`, 'run pnpm test', 'run rm -rf build'))
  await world.has('Shop', 'finished')
  expect(world.lines()).toEqual([])
  expect(await toldOf(world, shop.id)).toMatchObject({ told: 0, ran: 3 })
  expect(ofType(await world.eventsOf(shop.id), 'unread.ran')).toMatchObject([{ command: READ }])
})

posix(
  'a task of Vecdo Bot is read for with what the user keeps of its login, and not after text from outside',
  async () => {
    const world = await setup({ answers: true, bot: { keep: 30 } })
    world.plan.readers = () => finds()
    const shop = await withScript(world, 'Shop')
    await world.client().request('bot.hand', { workspaceId: shop.workspaceId, to: true })
    await world.start(shop.id, `run ${READ}`)
    await world.has('Shop', 'finished')
    expect(await logOf(world, shop.id)).toMatchObject([{ detail: READ, by: 'read' }])
    expect(world.lines().length).toBe(2)
    // A page may want what its agent does next, so somebody decides that, who reads what they said of it.
    await world.start(shop.id, together('run curl https://example.com/a.txt', 'run T=sh; $T go.sh'))
    const card = await world.decided('Run a script', ({ detail }) => detail === 'T=sh; $T go.sh')
    expect(card.consequence).toContain('found nothing in it that only you decide')
    expect(times((await toldOf(world, shop.id)).said, TOLD)).toBe(0)
  },
)
